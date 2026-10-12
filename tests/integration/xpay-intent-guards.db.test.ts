/**
 * XPay intent guards against a **real database** (spec 041 §5.1 — B1, B2, A6).
 *
 * These guards decide whether a *second* PaymentIntent may be created for an order, which is
 * where a customer gets charged twice. Until now they were verified only by reading the code:
 * `xpay-intent-guards.test.ts` covers the pure helpers and the HTTP suite stops at the
 * validators, so neither could see the thing that actually matters — what the **conditional
 * UPDATE** that *is* the lock does to a real row.
 *
 * What this suite pins, against Postgres:
 *  · **B1** — at `XPAY_MAX_ATTEMPTS_PER_ORDER` the cap refuses with a 429 and writes nothing
 *  · **B1** — `attemptsRemaining` / `canRetry` (the panel's contract) agree with the cap
 *  · **B2** — the lock is a mutex: the second acquire loses with a 409
 *  · **B2** — the lock self-heals: a hold older than the TTL can be re-acquired
 *  · **B2** — release is idempotent, so any failure path may call it
 *  · **A6** — a *terminal* latest attempt is not reconciled over the network at all
 *
 * Plus the branches that only become reachable once the provider can be asked — the transport
 * seam installed below is what makes the network optional:
 *  · **A6/C2** — the provider's answer about the live attempt is what decides
 *  · **A6** — "unknown" (unreachable, or a status we do not recognise) never becomes a second intent
 *  · **C3** — a *stale* live attempt is aged out, and only then is a fresh intent created
 *
 * **No network anywhere.** B1's cap is checked before any provider call, the lock is pure
 * Prisma, and the provider transport is replaced in-process — so every assertion below is about
 * *our* decision, taken against a real Postgres row.
 *
 * Requires a reachable Postgres (`.env` `DATABASE_URL`/`DIRECT_URL`). Fixtures are namespaced
 * by a per-run id and removed afterwards, so it is safe against a shared dev database.
 */

import { jest } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import {
  AlreadyPaidError,
  AttemptLimitReachedError,
  IntentInProgressError,
  PaymentGatewayUnavailableError,
} from "@utils/payment-errors.js";
import { ERROR_CODES } from "@utils/constants.js";
import { generateDisplayNumber } from '@utils/order-number.js';
import {
  announceSkippedDbSuite,
  dbTestsAvailable,
  describeDb,
} from "../helpers/db-availability.js";

jest.setTimeout(90_000);
announceSkippedDbSuite("xpay-intent-guards.db");

// `tests/setup.ts` disables XPay for every suite by design, and `createIntentForOrder` checks
// the kill switch **before** the attempt cap — so at the default the cap is unreachable, which
// is exactly why it went untested. The gateway is re-enabled here, *before* anything imports
// the config, so module evaluation sees `XPAY_ENABLED=true`.
//
// Dynamic imports rather than `jest.resetModules()`: one module registry means the error class
// the service throws is the same object asserted against below. A reset would give the service
// a fresh `payment-errors` module and every `instanceof` check would fail for the wrong reason.
process.env.XPAY_ENABLED = "true";

const { XPAY_CONFIG } = await import("@config/xpay.js");
const { XPAY_PI_STATUS } = await import("@services/xpay.constants.js");
const {
  acquireIntentLock,
  assertNoConflictingAttempt,
  createIntentForOrder,
  getOrderPaymentStatus,
  reconcileAttemptWithXPay,
  releaseIntentLock,
  resetXPayTransportForTests,
  setXPayTransportForTests,
} = await import("@services/xpay.service.js");
const { renderMetrics } = await import("@utils/metrics.js");

// ── The provider transport seam ──────────────────────────────────────────────
//
// A6/C2 and C3 cannot be verified against the real client: one asks "what does the provider say
// about the attempt we already have?" and the other asks "how old is too old?" — and the answer
// to the first only exists on the wire. `jest.mock` cannot intercept a `@services/*` alias in
// this ESM setup (see the note in `xpay-fulfilment.db.test.ts`), so `xpay.service` exposes an
// injectable transport instead, guarded by `NODE_ENV === 'test'`.
//
// The stubs are typed as the *real* functions, so a fake cannot silently drift in shape — and
// every fake records the paths it was asked for, which is how "did we call the provider at all?"
// and "did we refuse to create a second intent?" become observable rather than assumed.

/** Parameter type of the seam setter, so the stubs below cannot drift from the real signatures. */
type TransportOverride = Parameters<typeof setXPayTransportForTests>[0];
type GetSigned = NonNullable<TransportOverride["getSigned"]>;
type PostSigned = NonNullable<TransportOverride["postSigned"]>;

/** A `getSigned` stand-in that answers with `payload` and records each path it was asked for. */
const getSignedReturning = (payload: unknown, asked: string[]): GetSigned =>
  (async (path: string) => {
    asked.push(path);
    return payload;
  }) as unknown as GetSigned;

/** A `getSigned` stand-in that fails as the client does when the gateway cannot be reached. */
const getSignedThrowing = (error: Error, asked: string[]): GetSigned =>
  (async (path: string) => {
    asked.push(path);
    throw error;
  }) as unknown as GetSigned;

/** A `postSigned` stand-in that answers with `payload` and records each path it was asked for. */
const postSignedReturning = (payload: unknown, created: string[]): PostSigned =>
  (async (path: string) => {
    created.push(path);
    return payload;
  }) as unknown as PostSigned;

/** The envelope the provider returns for a create-intent call we are going to accept. */
const intentResponse = (paymentIntentId: string, piStatus: string) => ({
  _id: paymentIntentId,
  pi_client_secret: `${paymentIntentId}_secret`,
  encryptionKey: `${paymentIntentId}_encryption_key`,
  pi_status: piStatus,
});

/**
 * Current value of an unlabelled counter, from the same registry `/metrics` serves.
 *
 * Read as a **delta** around an action rather than as an absolute: counters accumulate for the
 * life of the process, and this suite is not the only thing that observes them.
 */
const counterValue = async (name: string): Promise<number> => {
  const { body } = await renderMetrics();
  const match = body.match(
    new RegExp(`^${name}\\s+([0-9]+(?:\\.[0-9]+)?)$`, "m"),
  );
  return match?.[1] === undefined ? 0 : Number.parseFloat(match[1]);
};

/** Unique per run, so fixtures never collide with anything already in the DB. */
const RUN = `xpayguard${Date.now()}`;
const PRODUCT_SLUG = `${RUN}-widget`;
const ORDER_PREFIX = `${RUN}-`;
const GUEST_EMAIL = `${RUN}@example.test`;
const LOCK_TTL_MS = XPAY_CONFIG.intentLockTtlSeconds * 1000;

let productId = "";
let counter = 0;

const address = {
  fullName: "Guard Test Buyer",
  phoneNumber: "+923004445556",
  addressLine1: "9 Guard Road",
  city: "Lahore",
  state: "Punjab",
  postalCode: "54000",
  country: "Pakistan",
};

interface Fixture {
  orderId: string;
  orderNumber: string;
  paymentId: string;
  /** Empty when the fixture was built with `piStatus: null` (no attempt row at all). */
  paymentIntentId: string;
}

/** An XPay order with a configurable attempt count and latest PI status. */
const createFixture = async (
  options: {
    attemptCount?: number;
    /** `null` creates no attempt row at all (a first-time payer). */
    piStatus?: string | null;
    orderStatus?: "PENDING" | "CANCELLED" | "CONFIRMED";
    paymentStatus?: "PENDING" | "FAILED" | "PAID";
  } = {},
): Promise<Fixture> => {
  const {
    attemptCount = 1,
    piStatus = "requires_payment_method",
    orderStatus = "PENDING",
    paymentStatus = "PENDING",
  } = options;

  counter += 1;
  const orderNumber = `${ORDER_PREFIX}${counter}`;
  const paymentIntentId = `xpay_pi_${RUN}_${counter}`;

  const order = await prisma.order.create({
    data: {
      displayNumber: generateDisplayNumber(),
      orderNumber,
      status: orderStatus,
      paymentStatus,
      paymentMethod: "XPAY_ONLINE",
      subtotal: "1649.00",
      shippingCost: "0",
      taxAmount: "0",
      total: "1649.00",
      billingAddress: address,
      shippingAddress: address,
      guestEmail: GUEST_EMAIL,
      guestPhone: "+923004445556",
      items: {
        create: [
          {
            productId,
            productName: "XPay Guard Test Widget",
            sku: `${RUN}-SKU`,
            quantity: 1,
            unitPrice: "1649.00",
            totalPrice: "1649.00",
          },
        ],
      },
    },
  });

  const payment = await prisma.payment.create({
    data: {
      orderId: order.id,
      paymentMethod: "XPAY_ONLINE",
      paymentStatus,
      amount: "1649.00",
      xpayPaymentIntentId: piStatus === null ? null : paymentIntentId,
      xpayPiStatus: piStatus,
      xpayPaymentMethod: "card",
      xpayAmountSent: 1649,
      xpayAttemptCount: attemptCount,
    },
  });

  if (piStatus !== null) {
    await prisma.xPayPaymentAttempt.create({
      data: {
        orderId: order.id,
        paymentId: payment.id,
        xpayPaymentIntentId: paymentIntentId,
        paymentMethod: "card",
        amountSent: 1649,
        currency: XPAY_CONFIG.currency,
        piStatus,
      },
    });
  }

  return {
    orderId: order.id,
    orderNumber,
    paymentId: payment.id,
    paymentIntentId: piStatus === null ? "" : paymentIntentId,
  };
};

const readPayment = (paymentId: string) =>
  prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
const attemptsOf = (orderId: string) =>
  prisma.xPayPaymentAttempt.count({ where: { orderId } });

/** The attempt the guards reconcile against — newest first, as `findLatestAttempt` reads it. */
const latestAttempt = (orderId: string) =>
  prisma.xPayPaymentAttempt.findFirstOrThrow({
    where: { orderId },
    orderBy: { createdAt: "desc" },
  });

/**
 * Backdates every attempt for an order, which is the only way to reach C3: the stale window is
 * measured from `createdAt`, and a fixture cannot be born 20 minutes old.
 */
const ageAttempts = (orderId: string, minutes: number) =>
  prisma.xPayPaymentAttempt.updateMany({
    where: { orderId },
    data: { createdAt: new Date(Date.now() - minutes * 60_000) },
  });

/** The body the intent endpoint forwards for a guest order. */
const intentInput = (fixture: Fixture) => ({
  orderId: fixture.orderId,
  paymentMethodSdkValue: "card",
  guestEmail: GUEST_EMAIL,
  orderNumber: fixture.orderNumber,
});

/**
 * What the order-scoped status route receives from the panel (§5.2b): the guest pair **and**
 * the proof strength that route demands. Stated rather than defaulted so a test can never
 * reach the view through the weaker §5.2 email-only proof by accident.
 */
const statusViewInput = (fixture: Fixture) => ({
  orderId: fixture.orderId,
  guestEmail: GUEST_EMAIL,
  orderNumber: fixture.orderNumber,
  guestProof: "email_and_order_number" as const,
});

beforeAll(async () => {
  if (!dbTestsAvailable()) return;
  await DatabaseClient.connect();

  const product = await prisma.product.create({
    data: {
      name: "XPay Guard Test Widget",
      slug: PRODUCT_SLUG,
      sku: `${RUN}-SKU`,
      price: "1649.00",
      stockQuantity: 100,
      description: "Fixture for the DB-backed XPay intent-guard suite",
      isActive: true,
    },
  });
  productId = product.id;
}, 90_000);

afterAll(async () => {
  if (!dbTestsAvailable()) return;

  const orders = await prisma.order.findMany({
    where: { orderNumber: { startsWith: ORDER_PREFIX } },
    select: { id: true },
  });
  const orderIds = orders.map((order) => order.id);

  if (orderIds.length > 0) {
    await prisma.xPayPaymentAttempt.deleteMany({
      where: { orderId: { in: orderIds } },
    });
    await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  }

  await prisma.product.deleteMany({ where: { slug: PRODUCT_SLUG } });

  const leaked = await prisma.order.count({
    where: { orderNumber: { startsWith: ORDER_PREFIX } },
  });
  if (leaked > 0)
    throw new Error(`Cleanup left ${leaked} test order(s) behind`);

  await DatabaseClient.disconnect();
}, 90_000);

describeDb(
  "B1 — the per-order attempt cap (spec 041 §5.1, carding defence)",
  () => {
    it("refuses a new intent at the cap with a 429, and writes nothing", async () => {
      const fixture = await createFixture({
        attemptCount: XPAY_CONFIG.maxAttemptsPerOrder,
      });
      const attemptsBefore = await attemptsOf(fixture.orderId);
      const paymentBefore = await readPayment(fixture.paymentId);

      const refusal = await createIntentForOrder(intentInput(fixture)).catch(
        (error: unknown) => error,
      );

      expect(refusal).toBeInstanceOf(AttemptLimitReachedError);
      expect((refusal as AttemptLimitReachedError).statusCode).toBe(429);
      expect((refusal as AttemptLimitReachedError).code).toBe(
        ERROR_CODES.ATTEMPT_LIMIT_REACHED,
      );
      // The retry hint is what the UI uses to pace the customer rather than letting them
      // hammer the endpoint.
      expect((refusal as AttemptLimitReachedError).details).toEqual({
        retryAfter: 3600,
      });

      // The refusal is a *pre-flight* decision: no attempt row, no counter change, no PI.
      expect(await attemptsOf(fixture.orderId)).toBe(attemptsBefore);
      const paymentAfter = await readPayment(fixture.paymentId);
      expect(paymentAfter.xpayAttemptCount).toBe(
        paymentBefore.xpayAttemptCount,
      );
      expect(paymentAfter.xpayPaymentIntentId).toBe(
        paymentBefore.xpayPaymentIntentId,
      );
    });

    it("answers with a way out instead of a dead end", async () => {
      const fixture = await createFixture({
        attemptCount: XPAY_CONFIG.maxAttemptsPerOrder,
      });

      const refusal = await createIntentForOrder(intentInput(fixture)).catch(
        (error: unknown) => error,
      );

      // This is the copy the checkout shows, so it must name the alternatives: a cap that
      // simply says "no" would lose the sale as well as the card.
      expect((refusal as Error).message).toMatch(
        /Cash on Delivery or Bank Transfer/,
      );
    });

    it('reports the cap through the status view, so the panel can hide "Try again"', async () => {
      const fixture = await createFixture({
        attemptCount: XPAY_CONFIG.maxAttemptsPerOrder,
        piStatus: "failed",
      });

      const view = await getOrderPaymentStatus(statusViewInput(fixture));

      expect(view.attempts).toBe(XPAY_CONFIG.maxAttemptsPerOrder);
      expect(view.attemptsRemaining).toBe(0);
      expect(view.canRetry).toBe(false);
      expect(view.hasLiveAttempt).toBe(false);
    });

    it("counts down and still offers a retry while attempts remain", async () => {
      const fixture = await createFixture({
        attemptCount: 2,
        piStatus: "failed",
      });

      const view = await getOrderPaymentStatus(statusViewInput(fixture));

      expect(view.attemptsRemaining).toBe(XPAY_CONFIG.maxAttemptsPerOrder - 2);
      expect(view.canRetry).toBe(true);
    });
  },
);

describeDb(
  "B2 — the in-flight lock (spec 041 §5.1, the double-charge window)",
  () => {
    it("lets one holder in and refuses the second with a 409", async () => {
      const fixture = await createFixture();

      await expect(
        acquireIntentLock(fixture.paymentId),
      ).resolves.toBeUndefined();
      expect(
        (await readPayment(fixture.paymentId)).xpayIntentLockedAt,
      ).toBeInstanceOf(Date);

      const loser = await acquireIntentLock(fixture.paymentId).catch(
        (error: unknown) => error,
      );

      expect(loser).toBeInstanceOf(IntentInProgressError);
      expect((loser as IntentInProgressError).statusCode).toBe(409);
      expect((loser as IntentInProgressError).code).toBe(
        ERROR_CODES.INTENT_IN_PROGRESS,
      );
    });

    it("self-heals a hold older than the TTL", async () => {
      // The lock must expire on its own: a crashed request that never reaches its
      // `finally` would otherwise block the customer for good.
      const fixture = await createFixture();
      await prisma.payment.update({
        where: { id: fixture.paymentId },
        data: {
          xpayIntentLockedAt: new Date(Date.now() - LOCK_TTL_MS - 5_000),
        },
      });

      await expect(
        acquireIntentLock(fixture.paymentId),
      ).resolves.toBeUndefined();
    });

    it("releases the lock so the customer can retry immediately", async () => {
      const fixture = await createFixture();

      await acquireIntentLock(fixture.paymentId);
      await releaseIntentLock(fixture.paymentId);

      expect(
        (await readPayment(fixture.paymentId)).xpayIntentLockedAt,
      ).toBeNull();
      await expect(
        acquireIntentLock(fixture.paymentId),
      ).resolves.toBeUndefined();
    });

    it("releasing an unlocked row is a no-op, never an error", async () => {
      // Called on every failure path, including ones that never took the lock.
      const fixture = await createFixture();

      await expect(
        releaseIntentLock(fixture.paymentId),
      ).resolves.toBeUndefined();
      await expect(
        releaseIntentLock(`${RUN}-does-not-exist`),
      ).resolves.toBeUndefined();
    });
  },
);

describeDb(
  "A6 — pre-intent reconciliation short-circuits when nothing is live (§5.1)",
  () => {
    it("does not ask the provider when the latest attempt is terminal", async () => {
      // A failed attempt is not "in flight", so no retrieve call is needed to know that a
      // new intent is safe — checked here without any network access at all.
      const fixture = await createFixture({ piStatus: "failed" });

      await expect(
        assertNoConflictingAttempt(fixture.orderId, fixture.paymentId),
      ).resolves.toBeUndefined();
    });

    it("resolves when the order has no attempt yet", async () => {
      const fixture = await createFixture({ attemptCount: 0, piStatus: null });

      await expect(
        assertNoConflictingAttempt(fixture.orderId, fixture.paymentId),
      ).resolves.toBeUndefined();
    });
  },
);

// ── A6/C2 — reconciliation, once the provider can answer ─────────────────────

describeDb("A6/C2 — the provider answer decides, not our guess (§5.1)", () => {
  // The transport is process-wide, so a stub left behind would silently rewrite the next test's
  // world. Reset unconditionally.
  afterEach(() => {
    resetXPayTransportForTests();
  });

  it("refuses a second intent while the provider reports the live attempt as unresolved", async () => {
    const fixture = await createFixture({
      piStatus: XPAY_PI_STATUS.REQUIRES_ACTION,
    });
    const asked: string[] = [];
    const created: string[] = [];
    setXPayTransportForTests({
      getSigned: getSignedReturning(
        { pi_status: XPAY_PI_STATUS.REQUIRES_ACTION },
        asked,
      ),
      postSigned: postSignedReturning(
        intentResponse("xpay_pi_never_used", XPAY_PI_STATUS.REQUIRES_ACTION),
        created,
      ),
    });

    const failure = await createIntentForOrder(intentInput(fixture)).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(IntentInProgressError);
    expect((failure as IntentInProgressError).statusCode).toBe(409);
    expect((failure as IntentInProgressError).code).toBe(
      ERROR_CODES.INTENT_IN_PROGRESS,
    );

    // It asked about the attempt we already had…
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain(fixture.paymentIntentId);
    // …and created no competitor. This is the double charge, refused.
    expect(created).toHaveLength(0);
    expect(await attemptsOf(fixture.orderId)).toBe(1);

    const payment = await readPayment(fixture.paymentId);
    expect(payment.xpayAttemptCount).toBe(1);
    // The refusal happens before the lock is taken, so nothing may be left holding it.
    expect(payment.xpayIntentLockedAt).toBeNull();
  });

  it("refuses when the provider reports the attempt as already paid", async () => {
    // The `ALREADY_PAID` check only trips once a webhook has landed. In that gap the provider is
    // the only source of truth, and it is exactly the gap a second Pay Now click lands in.
    const fixture = await createFixture({
      piStatus: XPAY_PI_STATUS.REQUIRES_ACTION,
    });
    const created: string[] = [];
    setXPayTransportForTests({
      getSigned: getSignedReturning(
        { pi_status: XPAY_PI_STATUS.SUCCEEDED },
        [],
      ),
      postSigned: postSignedReturning(
        intentResponse("xpay_pi_never_used", XPAY_PI_STATUS.REQUIRES_ACTION),
        created,
      ),
    });

    const failure = await createIntentForOrder(intentInput(fixture)).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(AlreadyPaidError);
    expect((failure as AlreadyPaidError).statusCode).toBe(409);
    expect((failure as AlreadyPaidError).code).toBe(ERROR_CODES.ALREADY_PAID);
    expect(created).toHaveLength(0);
    expect(await attemptsOf(fixture.orderId)).toBe(1);
  });
  it("treats an unreachable provider as unknown and refuses, rather than minting a second intent", async () => {
    // `PaymentGatewayUnavailableError` is what the real client throws for a transport failure or
    // an open breaker (`mapProviderFailure`), so the stub fails exactly the way production fails.
    const fixture = await createFixture({
      piStatus: XPAY_PI_STATUS.REQUIRES_ACTION,
    });
    const created: string[] = [];
    setXPayTransportForTests({
      getSigned: getSignedThrowing(new PaymentGatewayUnavailableError(), []),
      postSigned: postSignedReturning(
        intentResponse("xpay_pi_never_used", XPAY_PI_STATUS.REQUIRES_ACTION),
        created,
      ),
    });

    const failure = await createIntentForOrder(intentInput(fixture)).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(PaymentGatewayUnavailableError);
    expect((failure as PaymentGatewayUnavailableError).statusCode).toBe(503);
    expect((failure as PaymentGatewayUnavailableError).code).toBe(
      ERROR_CODES.PAYMENT_GATEWAY_UNAVAILABLE,
    );

    // The whole point: "unknown" must never be read as "safe to create". A blind retry here is
    // how one customer ends up with two live PaymentIntents.
    expect(created).toHaveLength(0);
    expect(await attemptsOf(fixture.orderId)).toBe(1);

    const payment = await readPayment(fixture.paymentId);
    expect(payment.xpayAttemptCount).toBe(1);
    expect(payment.xpayIntentLockedAt).toBeNull();
  });

  it("treats a status it does not recognise as unknown too, and counts it", async () => {
    const fixture = await createFixture({
      piStatus: XPAY_PI_STATUS.REQUIRES_ACTION,
    });
    const created: string[] = [];
    const before = await counterValue("xpay_indeterminate_total");
    setXPayTransportForTests({
      getSigned: getSignedReturning({ pi_status: "quantum_settled" }, []),
      postSigned: postSignedReturning(
        intentResponse("xpay_pi_never_used", XPAY_PI_STATUS.REQUIRES_ACTION),
        created,
      ),
    });

    const failure = await createIntentForOrder(intentInput(fixture)).catch(
      (error: unknown) => error,
    );

    // Guessing is the dangerous move, so nothing is guessed: unrecognised reads as still-pending.
    expect(failure).toBeInstanceOf(IntentInProgressError);
    expect(created).toHaveLength(0);

    // §13 (D1) — the sweeps re-observe the same unresolved attempt every cycle, so this counts
    // observations, not distinct payments. Asserted as a delta for exactly that reason.
    expect(await counterValue("xpay_indeterminate_total")).toBe(before + 1);
  });

  it("creates the intent when the provider says the previous attempt simply failed", async () => {
    // The complementary half: refusing forever would be as wrong as creating twice.
    const fixture = await createFixture({
      piStatus: XPAY_PI_STATUS.REQUIRES_ACTION,
    });
    const asked: string[] = [];
    const created: string[] = [];
    setXPayTransportForTests({
      getSigned: getSignedReturning({ pi_status: "failed" }, asked),
      postSigned: postSignedReturning(
        intentResponse(
          "xpay_pi_fresh_after_failure",
          XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD,
        ),
        created,
      ),
    });

    const result = await createIntentForOrder(intentInput(fixture));

    expect(result.paymentIntentId).toBe("xpay_pi_fresh_after_failure");
    expect(result.attempt).toBe(2);
    expect(asked).toHaveLength(1);
    expect(created).toHaveLength(1);

    const payment = await readPayment(fixture.paymentId);
    expect(payment.xpayPaymentIntentId).toBe("xpay_pi_fresh_after_failure");
    expect(payment.xpayAttemptCount).toBe(2);
    // The lock must be handed back, or the customer's retry waits out the TTL.
    expect(payment.xpayIntentLockedAt).toBeNull();
    expect(await attemptsOf(fixture.orderId)).toBe(2);
  });
});

// ── C3 — the stale window, measured in minutes ───────────────────────────────

describeDb("C3 — a stale attempt stops blocking a fresh one (§5.1)", () => {
  afterEach(() => {
    resetXPayTransportForTests();
  });

  it("still refuses one minute inside the stale window", async () => {
    // The provider answer below is identical to the next test's — only the attempt's *age*
    // differs, so this pair is the boundary. Nothing but waiting longer changes the outcome.
    const fixture = await createFixture({
      piStatus: XPAY_PI_STATUS.REQUIRES_CAPTURE,
    });
    const created: string[] = [];
    await ageAttempts(fixture.orderId, XPAY_CONFIG.intentStaleMinutes - 1);
    setXPayTransportForTests({
      getSigned: getSignedReturning(
        { pi_status: XPAY_PI_STATUS.REQUIRES_CAPTURE },
        [],
      ),
      postSigned: postSignedReturning(
        intentResponse("xpay_pi_never_used", XPAY_PI_STATUS.REQUIRES_CAPTURE),
        created,
      ),
    });

    const failure = await createIntentForOrder(intentInput(fixture)).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(IntentInProgressError);
    expect(created).toHaveLength(0);
    expect(await attemptsOf(fixture.orderId)).toBe(1);
  });

  it("ages the attempt out and creates a fresh intent once the window has passed", async () => {
    const fixture = await createFixture({
      piStatus: XPAY_PI_STATUS.REQUIRES_CAPTURE,
    });
    const asked: string[] = [];
    const created: string[] = [];
    await ageAttempts(fixture.orderId, XPAY_CONFIG.intentStaleMinutes + 1);
    setXPayTransportForTests({
      getSigned: getSignedReturning(
        { pi_status: XPAY_PI_STATUS.REQUIRES_CAPTURE },
        asked,
      ),
      postSigned: postSignedReturning(
        intentResponse(
          "xpay_pi_after_stale",
          XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD,
        ),
        created,
      ),
    });

    const result = await createIntentForOrder(intentInput(fixture));

    expect(result.paymentIntentId).toBe("xpay_pi_after_stale");
    expect(asked).toHaveLength(1);
    expect(created).toHaveLength(1);

    const payment = await readPayment(fixture.paymentId);
    expect(payment.xpayPaymentIntentId).toBe("xpay_pi_after_stale");
    expect(payment.xpayAttemptCount).toBe(2);
    expect(payment.xpayIntentLockedAt).toBeNull();

    // Two attempt rows: the stale one and the replacement, which is the audit trail the
    // reconciliation job reads.
    expect(await attemptsOf(fixture.orderId)).toBe(2);
  });

  it("never lets staleness override a paid attempt", async () => {
    // The window exists to stop an open-ended wait, not to make a paid order payable a second
    // time — so a succeeded answer must still refuse, however old the attempt is.
    const fixture = await createFixture({
      piStatus: XPAY_PI_STATUS.REQUIRES_ACTION,
    });
    const created: string[] = [];
    await ageAttempts(fixture.orderId, XPAY_CONFIG.intentStaleMinutes + 60);
    setXPayTransportForTests({
      getSigned: getSignedReturning(
        { pi_status: XPAY_PI_STATUS.SUCCEEDED },
        [],
      ),
      postSigned: postSignedReturning(
        intentResponse("xpay_pi_never_used", XPAY_PI_STATUS.REQUIRES_ACTION),
        created,
      ),
    });

    const failure = await createIntentForOrder(intentInput(fixture)).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(AlreadyPaidError);
    expect(created).toHaveLength(0);
    expect(await attemptsOf(fixture.orderId)).toBe(1);
  });
});

// ── §6.15 — the retrieve path settles a failed wallet payment ────────────────

/**
 * The live JazzCash failure as the **retrieve API** reports it.
 *
 * The same shape the notification of 2026-09-29 carried: `pi_status` says "you may try
 * again" while `transaction_details.status` says the money did not move. Reading only
 * the PI status left the Payment `PENDING`, so `?refresh=1` — the path a panel takes
 * when no notification ever arrives — answered "still confirming" about a dead payment.
 * Driven through the injectable transport, so no network is involved.
 */
const liveJazzCashRetrieve = () => ({
  pi_status: XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD,
  amount: 1649,
  currency: XPAY_CONFIG.currency,
  transaction_details: {
    _id: "txn_retrieve_live",
    status: "FAILED",
    gateway: "jazzcash-wallet",
    status_code_from_bank: "156",
    response_from_bank:
      "The CNIC and mobile number you provided do not match or the provided mobile number does not have a JazzCash Wallet.",
  },
});

describeDb("§6.15 — the retrieve path settles a failed wallet payment", () => {
  afterEach(() => {
    resetXPayTransportForTests();
  });

  it("classifies the retrieve's verdict with the reason the webhook would record", async () => {
    const fixture = await createFixture();
    const asked: string[] = [];
    setXPayTransportForTests({
      getSigned: getSignedReturning(liveJazzCashRetrieve(), asked),
    });

    const report = await reconcileAttemptWithXPay({
      xpayPaymentIntentId: fixture.paymentIntentId,
      orderId: fixture.orderId,
    });

    expect(asked).toHaveLength(1);
    expect(report.outcome).toBe("failed");
    expect(report.failureCode).toBe("JAZZCASH_DETAILS_MISMATCH");
    expect(report.failureMessage).toBe(
      "pi=requires_payment_method txn=FAILED gateway=jazzcash-wallet bank=156",
    );
    // §8.3b: the acquirer's prose is classified against, never carried out of the mapper.
    expect(report.failureMessage).not.toMatch(/CNIC/i);
    // The retrieve's transaction_details travel with the report — they are what the
    // refresh path and the sweeps hand to the fulfilment handler.
    expect(report.transactionDetails?.status).toBe("FAILED");
  });

  it("settles the payment on ?refresh=1 instead of leaving the panel confirming forever", async () => {
    const fixture = await createFixture();
    setXPayTransportForTests({
      getSigned: getSignedReturning(liveJazzCashRetrieve(), []),
    });

    const view = await getOrderPaymentStatus({
      ...statusViewInput(fixture),
      refresh: "1",
    });

    expect(view.piStatus).toBe(XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD);
    expect(view.failureCode).toBe("JAZZCASH_DETAILS_MISMATCH");
    expect(view.hasLiveAttempt).toBe(false);
    expect(view.canRetry).toBe(true);

    const payment = await readPayment(fixture.paymentId);
    expect(payment.paymentStatus).toBe("FAILED");
    expect(payment.xpayFailureCode).toBe("JAZZCASH_DETAILS_MISMATCH");
    expect(payment.xpayFailureMessage).toBe(
      "pi=requires_payment_method txn=FAILED gateway=jazzcash-wallet bank=156",
    );
    // An endpoint serves this column, so no provider prose may reach it.
    expect(payment.xpayFailureMessage).not.toMatch(/CNIC/i);

    // The attempt keeps the raw answer for support — that, and the ops log line, is
    // where the acquirer's own sentence belongs.
    const attempt = await latestAttempt(fixture.orderId);
    expect(attempt.piStatus).toBe(XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD);
    expect(attempt.failureCode).toBe("JAZZCASH_DETAILS_MISMATCH");
    expect(attempt.transactionStatus).toBe("FAILED");
  });

  it("leaves a retrieve with no transaction verdict live, even on refresh", async () => {
    const fixture = await createFixture();
    setXPayTransportForTests({
      getSigned: getSignedReturning(
        {
          pi_status: XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD,
          amount: 1649,
          currency: XPAY_CONFIG.currency,
        },
        [],
      ),
    });

    const view = await getOrderPaymentStatus({
      ...statusViewInput(fixture),
      refresh: "1",
    });

    // No verdict, no failure: the customer may still complete this attempt, so the
    // refresh must not invent one.
    expect(view.hasLiveAttempt).toBe(true);
    expect(view.canRetry).toBe(false);
    expect(view.failureCode).toBeNull();
    expect((await readPayment(fixture.paymentId)).paymentStatus).toBe("PENDING");
  });
});
