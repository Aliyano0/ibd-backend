/**
 * XPay endpoints with the gateway **answering** (spec 041 §14.2 — the rows the seam unlocked).
 *
 * `xpay-endpoints.http.test.ts` covers these same routes with the gateway disabled: ownership,
 * the kill switch, the payable guard, D2. It deliberately stops there, because the rows that need
 * XPay to answer — a `200` carrying `clientSecret`, the breaker's `503 + retryAfter`, `?refresh=1`
 * applying a `succeeded` retrieve — cannot be written while the config says `enabled: false`.
 *
 * Two things remove that block, and this suite is the pair of them together:
 *
 *  · `XPAY_ENABLED=true` set **before the config is first imported**. `XPAY_CONFIG` is
 *    `Object.freeze`d, so the flag cannot be flipped afterwards — the ordering *is* the
 *    mechanism, which is why every import below is dynamic (the idiom
 *    `xpay-intent-guards.db.test.ts` established).
 *  · `setXPayTransportForTests`, which replaces `getSigned`/`postSigned` for this process, so the
 *    provider's answer becomes an input to the test instead of a network call.
 *
 * The requests themselves are untouched: real routers, real validators, real controller, real
 * error middleware — the only thing that is not real is the remote end of the wire.
 *
 * The `?refresh=1` case also pins a division of labour that is easy to misread: this endpoint
 * **records** what the provider reports and does **not** fulfil. Fulfilment belongs to the
 * webhook and the reconciliation sweep, and the assertion below is what keeps that honest.
 */

import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { jest } from "@jest/globals";
import { generateDisplayNumber } from '@utils/order-number.js';

import {
  announceSkippedDbSuite,
  dbTestsAvailable,
  describeDb,
} from "../helpers/db-availability.js";

jest.setTimeout(90_000);
announceSkippedDbSuite("xpay-intent-flow.http");

// BEFORE anything imports the config. `tests/setup.ts` disables the gateway for every suite, and
// `XPAY_CONFIG` is frozen at import — so this line is the only way to reach a 200 here.
process.env.XPAY_ENABLED = "true";

const { XPAY_CONFIG } = await import("@config/xpay.js");
const { XPAY_API_PATHS, XPAY_PI_STATUS } =
  await import("@services/xpay.constants.js");
const { xpayBreaker } = await import("@services/xpay.client.js");
const { resetXPayTransportForTests, setXPayTransportForTests } =
  await import("@services/xpay.service.js");
const { ERROR_CODES } = await import("@utils/constants.js");
const { default: DatabaseClient, prisma } = await import("@config/database.js");
const { default: paymentRoutes } = await import("@routes/payment.routes.js");
const { default: csrfRoutes } = await import("@routes/csrf.routes.js");
const { default: webhookRoutes } = await import("@routes/webhook.routes.js");
const { captureRawBody } = await import("@middleware/raw-body.middleware.js");
const { errorHandler, notFoundHandler } =
  await import("@middleware/error.middleware.js");
const { requestIdMiddleware } =
  await import("@middleware/logging.middleware.js");

const RUN = `xpayflow${Date.now()}`;
const ORDER_PREFIX = `${RUN}-`;
const API = "/api/v1";

const address = {
  fullName: "Flow Test Buyer",
  phoneNumber: "+923009998887",
  addressLine1: "4 Flow Street",
  city: "Lahore",
  state: "Punjab",
  postalCode: "54000",
  country: "Pakistan",
};

/** Mirrors `src/app.ts` middleware order for the parts this suite exercises. */
const buildApp = () => {
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json({ limit: "10mb", verify: captureRawBody }));
  app.use(cookieParser());
  // `optionalCsrfProtection` on the intent route is not "CSRF-free": a request without a valid
  // pair is rejected 403, so every intent POST below carries one (as the checkout does).
  app.use(API, csrfRoutes);
  app.use(API, paymentRoutes);
  app.use(`${API}/webhooks`, webhookRoutes);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
};

const app = buildApp();

const agent = request.agent(app);
let csrf: Record<string, string> = {};

const postIntent = (body: Record<string, unknown>) =>
  agent.post(`${API}/payments/xpay/intent`).set(csrf).send(body);

// ── The provider, as an input ────────────────────────────────────────────────

/** Parameter type of the seam setter, so the stubs cannot drift from the real signatures. */
type TransportOverride = Parameters<typeof setXPayTransportForTests>[0];
type GetSigned = NonNullable<TransportOverride["getSigned"]>;
type PostSigned = NonNullable<TransportOverride["postSigned"]>;

const getSignedReturning = (payload: unknown, asked: string[]): GetSigned =>
  (async (path: string) => {
    asked.push(path);
    return payload;
  }) as unknown as GetSigned;

const postSignedReturning = (payload: unknown, created: string[]): PostSigned =>
  (async (path: string) => {
    created.push(path);
    return payload;
  }) as unknown as PostSigned;

/** The create-intent envelope XPay returns for a call we are going to accept. */
const intentResponse = (
  paymentIntentId: string,
  piStatus: string = XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD,
) => ({
  _id: paymentIntentId,
  pi_client_secret: `${paymentIntentId}_secret`,
  encryptionKey: `${paymentIntentId}_encryption_key`,
  pi_status: piStatus,
});

/**
 * Opens the process breaker the way real provider failures do.
 *
 * `status: 503` is exactly what `isGatewayFailure` looks for — the shape axios produces for a 5xx
 * — so this is the same path a genuine gateway outage takes, just without the waiting.
 */
const tripBreaker = async (): Promise<void> => {
  for (let i = 0; i < XPAY_CONFIG.breaker.failureThreshold; i += 1) {
    await xpayBreaker
      .execute(async () => {
        throw Object.assign(new Error("provider returned 503"), {
          status: 503,
        });
      })
      .catch(() => undefined);
  }

  expect(xpayBreaker.snapshot().state).toBe("OPEN");
};

// ── Fixtures ─────────────────────────────────────────────────────────────────

let counter = 0;

/**
 * An order the XPay flow can act on: `XPAY_ONLINE`, PENDING, a guest email to prove ownership
 * with, and a Payment row carrying one prior attempt. No attempt **ledger** row — the happy path
 * therefore has nothing to reconcile, which is what makes `postSigned` the only provider call
 * that test can produce.
 */
const createOrderFixture = async () => {
  counter += 1;
  const guestEmail = `${RUN}-${counter}@example.test`;
  const paymentIntentId = `xpay_pi_${RUN}_${counter}`;

  const order = await prisma.order.create({
    data: {
      displayNumber: generateDisplayNumber(),
      orderNumber: `${ORDER_PREFIX}${counter}`,
      status: "PENDING",
      paymentStatus: "PENDING",
      paymentMethod: "XPAY_ONLINE",
      subtotal: "1649.00",
      shippingCost: "0",
      taxAmount: "0",
      total: "1649.00",
      billingAddress: address,
      shippingAddress: address,
      guestEmail,
      guestPhone: "+923009998887",
    },
  });

  const payment = await prisma.payment.create({
    data: {
      orderId: order.id,
      paymentMethod: "XPAY_ONLINE",
      paymentStatus: "PENDING",
      amount: "1649.00",
      xpayPaymentIntentId: paymentIntentId,
      xpayPiStatus: XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD,
      xpayPaymentMethod: "card",
      xpayAmountSent: 1649,
      xpayAttemptCount: 1,
    },
  });

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    paymentId: payment.id,
    guestEmail,
    paymentIntentId,
  };
};

/** The body the checkout panel sends for a guest order. */
const intentBody = (fixture: {
  orderId: string;
  orderNumber: string;
  guestEmail: string;
}) => ({
  orderId: fixture.orderId,
  orderNumber: fixture.orderNumber,
  guestEmail: fixture.guestEmail,
  paymentMethod: "card",
});

/**
 * The guest ownership pair the **order-scoped** status route requires (§5.2b/§9.4) — both
 * halves, exactly as at intent creation. The PI-keyed route (§5.2) takes the email alone,
 * because the PI id only ever existed in the tab that created it (A5).
 */
const statusProof = (fixture: { orderNumber: string; guestEmail: string }) => ({
  orderNumber: fixture.orderNumber,
  guestEmail: fixture.guestEmail,
});

beforeAll(async () => {
  if (!dbTestsAvailable()) return;
  await DatabaseClient.connect();

  const issued = await agent.get(`${API}/csrf-token`).expect(200);
  csrf = {
    "X-XSRF-TOKEN": issued.body.csrfToken as string,
    "X-XSRF-SIGNATURE": issued.body.csrfSignature as string,
  };
}, 90_000);

afterEach(() => {
  // The transport is process-wide and the breaker is too — a leak from either would rewrite the
  // next test's world, so both are reset unconditionally.
  resetXPayTransportForTests();
  xpayBreaker.reset();
});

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
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  }

  const leaked = await prisma.order.count({
    where: { orderNumber: { startsWith: ORDER_PREFIX } },
  });
  if (leaked > 0)
    throw new Error(`Cleanup left ${leaked} test order(s) behind`);

  await DatabaseClient.disconnect();
}, 90_000);

// ── The §14.2 rows that need the gateway to answer ───────────────────────────

describeDb("XPay endpoints with the provider answering (§14.2)", () => {
  it("returns 200 with the client credentials, and records the attempt it created", async () => {
    const fixture = await createOrderFixture();
    const created: string[] = [];
    setXPayTransportForTests({
      postSigned: postSignedReturning(
        intentResponse("xpay_pi_flow_new"),
        created,
      ),
    });

    const response = await postIntent(intentBody(fixture)).expect(200);

    expect(response.body.success).toBe(true);
    const data = response.body.data;
    // The two credentials that are allowed to cross to the browser, plus the publishable values
    // the element needs to mount. This is the row §14.2 asks for: a real 200, not a kill switch.
    expect(data.paymentIntentId).toBe("xpay_pi_flow_new");
    expect(data.clientSecret).toBe("xpay_pi_flow_new_secret");
    expect(data.encryptionKey).toBe("xpay_pi_flow_new_encryption_key");
    expect(data.amount).toBe(1649);
    expect(data.currency).toBe(XPAY_CONFIG.currency);
    expect(data.paymentMethod).toBe("card");
    // Attempt 2: the fixture's Payment row already carries one.
    expect(data.attempt).toBe(2);

    // It went to the documented create path, once, and asked nothing else.
    expect(created).toEqual([XPAY_API_PATHS.CREATE_INTENT]);

    // Nothing server-side may cross this boundary.
    const serialised = JSON.stringify(response.body);
    expect(serialised).not.toContain(XPAY_CONFIG.apiSignatureSecret);
    expect(serialised).not.toContain(XPAY_CONFIG.apiKey);
    expect(serialised).not.toContain(XPAY_CONFIG.accountId);

    // The rows the webhook, the reconciler and the panel all read.
    const payment = await prisma.payment.findUniqueOrThrow({
      where: { id: fixture.paymentId },
    });
    expect(payment.xpayPaymentIntentId).toBe("xpay_pi_flow_new");
    expect(payment.xpayAttemptCount).toBe(2);
    expect(payment.xpayIntentLockedAt).toBeNull();

    const attempts = await prisma.xPayPaymentAttempt.findMany({
      where: { orderId: fixture.orderId },
    });
    expect(attempts).toHaveLength(1);
    expect(attempts[0]?.xpayPaymentIntentId).toBe("xpay_pi_flow_new");
  });

  it("fails fast with 503 + retryAfter while the breaker is open, calling nothing", async () => {
    const fixture = await createOrderFixture();
    const asked: string[] = [];
    const created: string[] = [];
    setXPayTransportForTests({
      getSigned: getSignedReturning(
        { pi_status: XPAY_PI_STATUS.REQUIRES_ACTION },
        asked,
      ),
      postSigned: postSignedReturning(
        intentResponse("xpay_pi_never_used"),
        created,
      ),
    });
    await tripBreaker();

    const response = await postIntent(intentBody(fixture)).expect(503);

    expect(response.body.error.code).toBe(
      ERROR_CODES.PAYMENT_GATEWAY_UNAVAILABLE,
    );
    // §14.2's "retryAfter": the customer is told when to come back rather than left to guess.
    expect(response.body.error.details).toEqual({
      retryAfter: expect.any(Number),
    });
    expect(
      (response.body.error.details as { retryAfter: number }).retryAfter,
    ).toBeGreaterThan(0);
    // D2 holds on a 503 too — this is the response a frustrated customer quotes to support.
    expect(response.body.error.reference).toBeTruthy();

    // "Fail fast" is the point of the breaker: the provider is not called at all, and no attempt
    // row is written for a payment that never started.
    expect(created).toHaveLength(0);
    expect(asked).toHaveLength(0);
    expect(
      await prisma.xPayPaymentAttempt.count({
        where: { orderId: fixture.orderId },
      }),
    ).toBe(0);

    // The hold that `Payment` carries is untouched as well, so the retry is not blocked.
    const payment = await prisma.payment.findUniqueOrThrow({
      where: { id: fixture.paymentId },
    });
    expect(payment.xpayIntentLockedAt).toBeNull();

    // §14.2's second half of this row: **reading** status is unaffected by an outage. The panel
    // must still be able to show the customer where their order stands, so a plain status call
    // (no `refresh`, therefore no provider call) keeps answering 200 while the breaker is open.
    const status = await request(app)
      .get(`${API}/payments/xpay/order/${fixture.orderId}/status`)
      .query(statusProof(fixture))
      .expect(200);
    expect(status.body.data.orderId).toBe(fixture.orderId);
    expect(status.body.data.piStatus).toBe(
      XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD,
    );
  });

  it("applies a `succeeded` retrieve on ?refresh=1 — and fulfils the order", async () => {
    const fixture = await createOrderFixture();
    // The refresh path reconciles the **latest attempt**, which is the state a customer reaches
    // after the element has created a PaymentIntent.
    await prisma.xPayPaymentAttempt.create({
      data: {
        orderId: fixture.orderId,
        paymentId: fixture.paymentId,
        xpayPaymentIntentId: fixture.paymentIntentId,
        paymentMethod: "card",
        amountSent: 1649,
        currency: XPAY_CONFIG.currency,
        piStatus: XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD,
      },
    });

    const asked: string[] = [];
    setXPayTransportForTests({
      getSigned: getSignedReturning(
        {
          pi_status: XPAY_PI_STATUS.SUCCEEDED,
          // The provider's own figures. X2 compares these against what we sent, so the stub has
          // to carry an amount: a retrieve response without one is (correctly) held for review
          // rather than fulfilled.
          amount: 1649,
          currency: XPAY_CONFIG.currency,
        },
        asked,
      ),
    });

    const statusUrl = `${API}/payments/xpay/order/${fixture.orderId}/status`;
    const response = await request(app)
      .get(statusUrl)
      .query({ ...statusProof(fixture), refresh: "1" })
      .expect(200);

    // It asked the provider about *our* PaymentIntent, by the documented retrieve path.
    expect(asked).toEqual([
      XPAY_API_PATHS.RETRIEVE_INTENT(fixture.paymentIntentId),
    ]);
    expect(response.body.data.piStatus).toBe(XPAY_PI_STATUS.SUCCEEDED);

    // Applied to both records the next reader consults: the attempt ledger and the Payment pointer.
    const attempt = await prisma.xPayPaymentAttempt.findFirstOrThrow({
      where: { orderId: fixture.orderId },
    });
    expect(attempt.piStatus).toBe(XPAY_PI_STATUS.SUCCEEDED);

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { id: fixture.paymentId },
    });
    expect(payment.xpayPiStatus).toBe(XPAY_PI_STATUS.SUCCEEDED);

    // ✅ §5.2: `?refresh=1` applies "the **same handler** used by webhooks". A verified success
    // must therefore *fulfil*, which is the whole point of the path — a customer whose
    // notification never arrived (unreachable webhook URL, lost delivery, deploy mid-write) is
    // polling this endpoint, and the panel only settles on `PAID`.
    expect(payment.paymentStatus).toBe("PAID");
    expect(payment.paidAt).not.toBeNull();

    const order = await prisma.order.findUniqueOrThrow({
      where: { id: fixture.orderId },
    });
    expect(order.status).toBe("CONFIRMED");
    expect(order.paymentStatus).toBe("PAID");

    // …and the answer the customer receives says so, rather than reporting the pre-refresh
    // snapshot back at them ("still confirming" for the payment they just made).
    expect(response.body.data.paymentStatus).toBe("PAID");
    expect(response.body.data.orderStatus).toBe("CONFIRMED");
    expect(response.body.data.canRetry).toBe(false);

    // A second refresh is a pure database read: the attempt is terminal now, so there is nothing
    // left to ask about — this is what keeps a polling panel from hammering XPay. It must also be
    // idempotent: fulfilment is not applied twice.
    await request(app)
      .get(statusUrl)
      .query({ ...statusProof(fixture), refresh: "1" })
      .expect(200);
    expect(asked).toHaveLength(1);

    const afterSecondPoll = await prisma.payment.findUniqueOrThrow({
      where: { id: fixture.paymentId },
    });
    expect(afterSecondPoll.paymentStatus).toBe("PAID");
    expect(afterSecondPoll.paidAt?.getTime()).toBe(payment.paidAt?.getTime());
  });

  it("serves the stored state when the refresh retrieve fails, instead of failing the read", async () => {
    const fixture = await createOrderFixture();
    await prisma.xPayPaymentAttempt.create({
      data: {
        orderId: fixture.orderId,
        paymentId: fixture.paymentId,
        xpayPaymentIntentId: fixture.paymentIntentId,
        paymentMethod: "card",
        amountSent: 1649,
        currency: XPAY_CONFIG.currency,
        piStatus: XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD,
      },
    });

    // A 503 is what `isGatewayFailure` counts, i.e. the real outage shape.
    setXPayTransportForTests({
      getSigned: (async () => {
        throw Object.assign(new Error("gateway down"), {
          isAxiosError: true,
          response: { status: 503, data: {} },
        });
      }) as unknown as GetSigned,
    });

    // §8.2: an outage must not lock a customer out of their own order state — the panel is
    // polling, and a 5xx here would be rendered as "payment not completed" plus a support
    // reference for a payment that may well have succeeded.
    const status = await request(app)
      .get(`${API}/payments/xpay/order/${fixture.orderId}/status`)
      .query({ ...statusProof(fixture), refresh: "1" })
      .expect(200);

    expect(status.body.data.orderId).toBe(fixture.orderId);
    // The stored state, unchanged by the failed retrieve.
    expect(status.body.data.piStatus).toBe(XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD);
    expect(status.body.data.paymentStatus).toBe("PENDING");

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { id: fixture.paymentId },
    });
    expect(payment.paymentStatus).toBe("PENDING");
  });
});

/**
 * The shape a lost notification leaves behind: our own ledger says the provider succeeded, the
 * order was never fulfilled. It is the live-sandbox failure mode — a webhook URL the gateway
 * cannot reach — reproduced without the gateway having to answer anything at all, which is
 * exactly what makes it assertable.
 *
 * Left alone, that shape is not merely stale: `buildStatusView` reports `canRetry: true` for it
 * (a terminal status is not a *live* attempt, and attempts remain), so the panel offers "try
 * again" for money that has already been captured. See §5.2 and §9.2.
 */
describeDb("XPay status reads repair a success we recorded but never applied (§5.2)", () => {
  /** The ledger + pointer state the verified webhook and the retrieve both leave behind. */
  const recordAttemptStatus = async (
    fixture: Awaited<ReturnType<typeof createOrderFixture>>,
    piStatus: string = XPAY_PI_STATUS.SUCCEEDED,
  ) => {
    await prisma.xPayPaymentAttempt.create({
      data: {
        orderId: fixture.orderId,
        paymentId: fixture.paymentId,
        xpayPaymentIntentId: fixture.paymentIntentId,
        paymentMethod: "card",
        amountSent: 1649,
        currency: XPAY_CONFIG.currency,
        piStatus,
      },
    });

    await prisma.payment.update({
      where: { id: fixture.paymentId },
      data: { xpayPiStatus: piStatus },
    });
  };

  it("fulfils the order on a plain read, without calling XPay, and stops offering a retry", async () => {
    const fixture = await createOrderFixture();
    await recordAttemptStatus(fixture);

    // No retrieve is expected, and one would be a regression: the repair re-applies a status we
    // already verified, so it must not depend on the gateway being reachable — a lost
    // notification is most likely *because* of an outage. A stub that throws makes any such call
    // fail loudly here rather than quietly reaching the sandbox with real credentials.
    const asked: string[] = [];
    const refuse = async (path: string): Promise<never> => {
      asked.push(path);
      throw new Error(
        "the status read must not call XPay to repair a recorded success",
      );
    };
    setXPayTransportForTests({
      getSigned: refuse as unknown as GetSigned,
      postSigned: refuse as unknown as PostSigned,
    });

    const statusUrl = `${API}/payments/xpay/order/${fixture.orderId}/status`;
    const response = await request(app)
      .get(statusUrl)
      .query(statusProof(fixture))
      .expect(200);

    expect(asked).toEqual([]);

    // ✅ §5.2/§9.2: a verified success fulfils, whichever door the customer comes through.
    expect(response.body.data.paymentStatus).toBe("PAID");
    expect(response.body.data.orderStatus).toBe("CONFIRMED");
    // The double-charge guard: without the repair this very view said `canRetry: true`.
    expect(response.body.data.canRetry).toBe(false);

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { id: fixture.paymentId },
    });
    expect(payment.paymentStatus).toBe("PAID");
    expect(payment.paidAt).not.toBeNull();

    const order = await prisma.order.findUniqueOrThrow({
      where: { id: fixture.orderId },
    });
    expect(order.status).toBe("CONFIRMED");
    expect(order.paymentStatus).toBe("PAID");

    // Idempotent by construction (A1): the next poll finds a paid payment, so there is nothing
    // left to repair — and `?refresh=1` cannot add anything, because the attempt is terminal and
    // is therefore never reconciled with the provider.
    const second = await request(app)
      .get(statusUrl)
      .query({ ...statusProof(fixture), refresh: "1" })
      .expect(200);

    expect(second.body.data.paymentStatus).toBe("PAID");
    expect(asked).toEqual([]);

    const settledAgain = await prisma.payment.findUniqueOrThrow({
      where: { id: fixture.paymentId },
    });
    expect(settledAgain.paidAt?.getTime()).toBe(payment.paidAt?.getTime());
  });

  it("leaves a non-terminal attempt alone until a refresh asks the provider", async () => {
    const fixture = await createOrderFixture();
    await recordAttemptStatus(fixture, XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD);

    // The repair is gated on a status *we recorded as succeeded*. A live attempt is still the
    // customer's business — only `?refresh=1` may ask the provider about it — so this read must
    // stay a read.
    const status = await request(app)
      .get(`${API}/payments/xpay/order/${fixture.orderId}/status`)
      .query(statusProof(fixture))
      .expect(200);

    expect(status.body.data.paymentStatus).toBe("PENDING");
    expect(status.body.data.piStatus).toBe(
      XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD,
    );

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { id: fixture.paymentId },
    });
    expect(payment.paymentStatus).toBe("PENDING");
    expect(payment.paidAt).toBeNull();
  });
});
