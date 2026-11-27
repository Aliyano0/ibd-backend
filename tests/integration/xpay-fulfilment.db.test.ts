/**
 * XPay fulfilment guards against a **real database** (spec 041 §6.3, §6.15, §9.1, §9.3).
 *
 * `applySucceededIntent` and `markIntentFailed` decide whether money has moved and
 * whether an order may be fulfilled or its stock released. Until now they were
 * verified only by reading the code and by unit tests over pure helpers — which
 * cannot see the thing that actually matters: what the *conditional UPDATEs* do to
 * a real row inside a real transaction.
 *
 * What this suite pins, against Postgres:
 *  · the happy path fulfils (payment PAID, order CONFIRMED) and records the txn id
 *  · a **duplicate notification is a no-op** (A1) — `applied: false`, no re-fulfil
 *  · an **amount mismatch holds the order for review and does NOT fulfil** (X2)
 *  · **money for a cancelled order is recorded but never fulfilled** (A7)
 *  · a changed order total still fulfils but is flagged (C4)
 *  · a **failed attempt never restocks** and leaves the order retryable (§9.1)
 *  · an out-of-order failure for a PAID order changes nothing (A1, first guard)
 *  · **a failure the PI status calls live is still a failure** (§6.15) — the live
 *    JazzCash shape (`requires_payment_method` **plus** `transaction_details.status:
 *    FAILED`) fails the payment with an actionable reason, offers the retry, and still
 *    releases no stock
 *
 * Requires a reachable Postgres (`.env` `DIRECT_URL`/`DATABASE_URL`). Fixtures are
 * namespaced by a per-run id and removed afterwards, so it is safe to run against
 * a shared dev database.
 */

import { jest } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import { XPAY_CONFIG } from "@config/xpay.js";
import {
  applySucceededIntent,
  assertNoConflictingAttempt,
  correlateXPayEvent,
  dispatchXPayEvent,
  getOrderPaymentStatus,
  markIntentFailed,
  syntheticPayloadFromRetrieve,
  type XPayWebhookPayload,
} from "@services/xpay.service.js";
import {
  announceSkippedDbSuite,
  dbTestsAvailable,
  describeDb,
} from "../helpers/db-availability.js";
import { generateDisplayNumber } from "@utils/order-number.js";

// Spec 041 §10 (gaps G-1 + G-2): the paid and amount-mismatch transitions now also
// send notifications, detached so they cannot delay the webhook response.
//
// Those sends run for real here, deliberately. `jest.mock` does **not** intercept an
// `@services/*` alias in this Jest ESM setup — a factory changes nothing, and the only
// module mock anywhere in the repo targets a bare package specifier (`cloudinary`), so
// there is no working pattern to copy. What stops this suite emailing a provider is
// `tests/setup.ts`, which forces the mailer onto the credential-less local path.
// Net effect: the detached task runs, logs, and writes an `EmailLog` row with status
// FAILED — no network call, and no detached write racing the fixture teardown.

jest.setTimeout(90_000);
announceSkippedDbSuite("xpay-fulfilment.db");

/** Unique per run, so fixtures never collide with anything already in the DB. */
const RUN = `xpaydb${Date.now()}`;
const PRODUCT_SLUG = `${RUN}-widget`;
const ORDER_PREFIX = `${RUN}-`;

let productId = "";
let attemptCounter = 0;

const address = {
  fullName: "DB Test Buyer",
  phoneNumber: "+923001112223",
  addressLine1: "1 Test Road",
  city: "Lahore",
  state: "Punjab",
  postalCode: "54000",
  country: "Pakistan",
};

interface OrderFixture {
  orderId: string;
  paymentId: string;
  attemptId: string;
  paymentIntentId: string;
  quantity: number;
}

/**
 * Creates a complete XPay order — order + item + payment + attempt — the way the
 * Phase 1–3 paths would, so the guards run against realistic rows.
 */
const createXPayOrder = async (options: {
  orderStatus?: "PENDING" | "CANCELLED" | "CONFIRMED";
  paymentStatus?: "PENDING" | "FAILED" | "PAID";
  orderTotal?: string;
  amountSent?: number;
  piStatus?: string;
  quantity?: number;
}): Promise<OrderFixture> => {
  const {
    orderStatus = "PENDING",
    paymentStatus = "PENDING",
    orderTotal = "1649.00",
    amountSent = 1649,
    piStatus = "requires_payment_method",
    quantity = 1,
  } = options;

  attemptCounter += 1;
  const paymentIntentId = `xpay_pi_${RUN}_${attemptCounter}`;

  const order = await prisma.order.create({
    data: {
      displayNumber: generateDisplayNumber(),
      orderNumber: `${ORDER_PREFIX}${attemptCounter}`,
      status: orderStatus,
      paymentStatus,
      paymentMethod: "XPAY_ONLINE",
      subtotal: orderTotal,
      shippingCost: "0",
      taxAmount: "0",
      total: orderTotal,
      billingAddress: address,
      shippingAddress: address,
      guestEmail: `${RUN}@example.test`,
      guestPhone: "+923001112223",
      items: {
        create: [
          {
            productId,
            productName: "XPay DB Test Widget",
            sku: `${RUN}-SKU`,
            quantity,
            unitPrice: orderTotal,
            totalPrice: orderTotal,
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
      amount: orderTotal,
      xpayPaymentIntentId: paymentIntentId,
      xpayPiStatus: piStatus,
      xpayPaymentMethod: "card",
      xpayAmountSent: amountSent,
      xpayAttemptCount: 1,
    },
  });

  const attempt = await prisma.xPayPaymentAttempt.create({
    data: {
      orderId: order.id,
      paymentId: payment.id,
      xpayPaymentIntentId: paymentIntentId,
      paymentMethod: "card",
      amountSent,
      currency: XPAY_CONFIG.currency,
      piStatus,
    },
  });

  return {
    orderId: order.id,
    paymentId: payment.id,
    attemptId: attempt.id,
    paymentIntentId,
    quantity,
  };
};

/** A success notification as XPay would send it. */
const successPayload = (fixture: OrderFixture, overrides: Partial<XPayWebhookPayload> = {}) =>
  ({
    type: "PAYMENT_INTENT_NOTIFICATION",
    payment_intent_id: fixture.paymentIntentId,
    status: "succeeded",
    amount: 1649,
    currency: XPAY_CONFIG.currency,
    mode: "test",
    transaction_details: { _id: "txn_db_test", status: "CAPTURED" },
    customer: { id: "cust_db_test" },
    ...overrides,
  }) as XPayWebhookPayload;

const failurePayload = (fixture: OrderFixture, overrides: Partial<XPayWebhookPayload> = {}) =>
  ({
    type: "PAYMENT_INTENT_NOTIFICATION",
    payment_intent_id: fixture.paymentIntentId,
    status: "requires_payment_method",
    amount: 1649,
    currency: XPAY_CONFIG.currency,
    mode: "test",
    transaction_details: { _id: "txn_db_test", status: "DECLINED" },
    ...overrides,
  }) as XPayWebhookPayload;

/** Correlates through the real DB lookup — the exact path the webhook uses. */
const correlate = async (fixture: OrderFixture) => {
  const correlation = await correlateXPayEvent({
    payment_intent_id: fixture.paymentIntentId,
  });
  if (!correlation) throw new Error("Fixture did not correlate — the test setup is wrong");
  return correlation;
};

const readPayment = (paymentId: string) =>
  prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
const readOrder = (orderId: string) => prisma.order.findUniqueOrThrow({ where: { id: orderId } });
const readAttempt = (attemptId: string) =>
  prisma.xPayPaymentAttempt.findUniqueOrThrow({ where: { id: attemptId } });
const stockOf = async () =>
  (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity;

beforeAll(async () => {
  if (!dbTestsAvailable()) return;
  await DatabaseClient.connect();

  const product = await prisma.product.create({
    data: {
      name: "XPay DB Test Widget",
      slug: PRODUCT_SLUG,
      sku: `${RUN}-SKU`,
      price: "1649.00",
      stockQuantity: 100,
      description: "Fixture for the DB-backed XPay fulfilment suite",
      isActive: true,
    },
  });
  productId = product.id;
}, 90_000);

afterAll(async () => {
  if (!dbTestsAvailable()) return;
  // Explicit, ordered deletes: depending on FK cascade behaviour here would make a
  // failed cleanup hard to diagnose and could silently leak rows into a shared DB.
  const orders = await prisma.order.findMany({
    where: { orderNumber: { startsWith: ORDER_PREFIX } },
    select: { id: true },
  });
  const orderIds = orders.map((order) => order.id);

  if (orderIds.length > 0) {
    await prisma.xPayPaymentAttempt.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  }

  await prisma.product.deleteMany({ where: { slug: PRODUCT_SLUG } });

  const leaked = await prisma.order.count({ where: { orderNumber: { startsWith: ORDER_PREFIX } } });
  if (leaked > 0) throw new Error(`Cleanup left ${leaked} test order(s) behind`);

  // `DatabaseClient.disconnect()` — not `prisma.$disconnect()` — because the pg Pool
  // is what holds the process open; without this Jest reports open handles and a CI
  // run can hang until it is force-killed.
  await DatabaseClient.disconnect();
}, 90_000);

describeDb("applySucceededIntent on real rows (spec 041 §6.3)", () => {
  it("fulfils a verified success: payment PAID, order CONFIRMED, txn recorded", async () => {
    const fixture = await createXPayOrder({});
    const stockBefore = await stockOf();

    const result = await applySucceededIntent(await correlate(fixture), successPayload(fixture));

    expect(result.applied).toBe(true);
    // No C4 flag: the order total still rounds to the amount we sent.
    expect(result.reason).toBeUndefined();

    const payment = await readPayment(fixture.paymentId);
    expect(payment.paymentStatus).toBe("PAID");
    expect(payment.paidAt).not.toBeNull();
    expect(payment.xpayPiStatus).toBe("succeeded");
    expect(payment.xpayReviewFlag).toBeNull();
    expect(payment.xpayTransactionId).toBe("txn_db_test");
    expect(payment.xpayTransactionStatus).toBe("CAPTURED");
    expect(payment.xpayCustomerId).toBe("cust_db_test");
    // Nothing was wrong, so no failure residue may be left behind.
    expect(payment.xpayFailureCode).toBeNull();
    expect(payment.xpayFailureMessage).toBeNull();

    const order = await readOrder(fixture.orderId);
    expect(order.status).toBe("CONFIRMED");
    expect(order.paymentStatus).toBe("PAID");

    const attempt = await readAttempt(fixture.attemptId);
    expect(attempt.piStatus).toBe("succeeded");
    expect(attempt.transactionId).toBe("txn_db_test");
    expect(attempt.lastWebhookAt).not.toBeNull();

    // Fulfilling must not release stock — that is the abandoned sweep's job (§9.2).
    expect(await stockOf()).toBe(stockBefore);
  });

  it("treats a duplicate notification as a no-op (A1) and does not re-fulfil", async () => {
    const fixture = await createXPayOrder({});
    const payload = successPayload(fixture);

    const first = await applySucceededIntent(await correlate(fixture), payload);
    expect(first.applied).toBe(true);
    const afterFirst = await readPayment(fixture.paymentId);

    // XPay retries notifications, so a replay must change nothing observable.
    const second = await applySucceededIntent(await correlate(fixture), payload);

    expect(second.applied).toBe(false);
    expect(second.reason).toBe("already_paid");

    const afterSecond = await readPayment(fixture.paymentId);
    expect(afterSecond.paymentStatus).toBe("PAID");
    expect(afterSecond.paidAt?.toISOString()).toBe(afterFirst.paidAt?.toISOString());
    expect((await readOrder(fixture.orderId)).status).toBe("CONFIRMED");
  });

  it("holds an amount mismatch for review and does NOT fulfil (X2)", async () => {
    const fixture = await createXPayOrder({});
    const stockBefore = await stockOf();

    // The gateway reports one rupee more than we sent.
    const result = await applySucceededIntent(
      await correlate(fixture),
      successPayload(fixture, { amount: 1650 }),
    );

    expect(result.applied).toBe(false);
    expect(result.reason).toBe("amount_mismatch");

    const payment = await readPayment(fixture.paymentId);
    expect(payment.paymentStatus).toBe("FAILED");
    expect(payment.xpayReviewFlag).toBe("AMOUNT_MISMATCH");
    expect(payment.xpayFailureCode).toBe("AMOUNT_MISMATCH");
    expect(payment.xpayFailureMessage).toContain("1650");

    // Not fulfilled: a human must refund or re-decide.
    const order = await readOrder(fixture.orderId);
    expect(order.status).toBe("PENDING");
    expect(order.paymentStatus).toBe("PENDING");

    // A2 — money moved, so stock must NOT be released: we would oversell a unit we
    // no longer hold *and* still owe the refund.
    expect(await stockOf()).toBe(stockBefore);

    // The raw event is still recorded for support.
    expect((await readAttempt(fixture.attemptId)).failureCode).toBe("AMOUNT_MISMATCH");
  });

  it("records money paid to a cancelled order but never fulfils it (A7)", async () => {
    const fixture = await createXPayOrder({ orderStatus: "CANCELLED", quantity: 2 });
    const stockBefore = await stockOf();

    const result = await applySucceededIntent(await correlate(fixture), successPayload(fixture));

    expect(result.applied).toBe(false);
    expect(result.reason).toBe("paid_after_cancel");

    // The money is real, so it stays visible on the payment…
    const payment = await readPayment(fixture.paymentId);
    expect(payment.paymentStatus).toBe("PAID");
    expect(payment.paidAt).not.toBeNull();
    expect(payment.xpayReviewFlag).toBe("PAID_AFTER_CANCEL");

    // …while the order stays cancelled and unfulfilled, awaiting a human decision.
    const order = await readOrder(fixture.orderId);
    expect(order.status).toBe("CANCELLED");
    expect(order.paymentStatus).toBe("PENDING");

    // The cancellation already released this stock, so it must not be released twice.
    expect(await stockOf()).toBe(stockBefore);
  });

  it("still fulfils when the order total changed, but flags it for review (C4)", async () => {
    // We sent 1649; the order now totals 2000.
    const fixture = await createXPayOrder({ orderTotal: "2000.00", amountSent: 1649 });

    const result = await applySucceededIntent(await correlate(fixture), successPayload(fixture));

    expect(result.applied).toBe(true);
    expect(result.reason).toBe("flagged_total_changed");

    const payment = await readPayment(fixture.paymentId);
    expect(payment.paymentStatus).toBe("PAID");
    expect(payment.xpayReviewFlag).toBe("ORDER_TOTAL_CHANGED");

    // Still fulfilled: the customer paid what they agreed to at the time, but nobody
    // should ship it before a human looks at the difference.
    expect((await readOrder(fixture.orderId)).status).toBe("CONFIRMED");
  });

  it("recovers a success that arrives for an attempt we recorded as failed (FAILED → PAID)", async () => {
    // XPay guarantees no ordering, so `failed` then `succeeded` for the same
    // PaymentIntent is expected. The state machine permits FAILED → PAID precisely so
    // this money is not left unaccounted for — a predicate hardcoded to PENDING meant
    // the update matched no rows and the payment stayed failed.
    const fixture = await createXPayOrder({ paymentStatus: "FAILED", piStatus: "failed" });

    const result = await applySucceededIntent(await correlate(fixture), successPayload(fixture));

    expect(result.applied).toBe(true);
    expect(result.reason).toBe("recovered_after_failure");
    expect(result.recoveredFromFailure).toBe(true);

    const payment = await readPayment(fixture.paymentId);
    expect(payment.paymentStatus).toBe("PAID");
    expect(payment.paidAt).not.toBeNull();
    expect(payment.xpayPiStatus).toBe("succeeded");
    // A stale failure must not linger on a paid payment.
    expect(payment.xpayFailureCode).toBeNull();
    expect(payment.xpayFailureMessage).toBeNull();

    expect((await readOrder(fixture.orderId)).status).toBe("CONFIRMED");
  });
});

describeDb("the retry path that used to charge without fulfilling (spec 041 §9.1)", () => {
  it("fulfils when a retry succeeds after an earlier decline", async () => {
    // The real-world sequence, and the highest-value regression test here:
    //   1. attempt 1 is declined  → payment FAILED, order stays PENDING (§9.1)
    //   2. the customer retries   → new attempt and PaymentIntent, and note that
    //                               NOTHING resets paymentStatus back to PENDING
    //   3. attempt 2 succeeds     → must fulfil
    // Step 3 previously matched no rows, so the customer was charged and the order was
    // never fulfilled until a human noticed.
    const fixture = await createXPayOrder({});

    const declined = await markIntentFailed(await correlate(fixture), failurePayload(fixture));
    expect(declined.applied).toBe(true);
    expect((await readPayment(fixture.paymentId)).paymentStatus).toBe("FAILED");

    const retried = await applySucceededIntent(await correlate(fixture), successPayload(fixture));

    expect(retried.applied).toBe(true);
    expect(retried.recoveredFromFailure).toBe(true);
    expect((await readPayment(fixture.paymentId)).paymentStatus).toBe("PAID");
    expect((await readOrder(fixture.orderId)).status).toBe("CONFIRMED");
  });

  it("still fulfils only once when the recovered success is delivered twice", async () => {
    const fixture = await createXPayOrder({ paymentStatus: "FAILED", piStatus: "failed" });
    const payload = successPayload(fixture);

    const first = await applySucceededIntent(await correlate(fixture), payload);
    expect(first.applied).toBe(true);

    // The payment is PAID now, so the second delivery is caught by the A1 guard.
    const second = await applySucceededIntent(await correlate(fixture), payload);
    expect(second.applied).toBe(false);
    expect(second.reason).toBe("already_paid");
    expect((await readOrder(fixture.orderId)).status).toBe("CONFIRMED");
  });

  it("keeps a recovered order paid when a late failure follows (A1)", async () => {
    const fixture = await createXPayOrder({ paymentStatus: "FAILED", piStatus: "failed" });
    await applySucceededIntent(await correlate(fixture), successPayload(fixture));

    const late = await markIntentFailed(await correlate(fixture), failurePayload(fixture));

    expect(late.applied).toBe(false);
    expect(late.reason).toBe("already_paid");
    expect((await readPayment(fixture.paymentId)).paymentStatus).toBe("PAID");
    expect((await readOrder(fixture.orderId)).status).toBe("CONFIRMED");
  });
});

describeDb("review flags survive a previously-failed payment (the flag-drop fix)", () => {
  it("records AMOUNT_MISMATCH for a failed attempt too, so the refund stays owed", async () => {
    // Money moved and nothing was fulfilled, so the flag IS the record that we owe a
    // refund. Gated on 'PENDING', it was silently dropped for an already-FAILED row.
    const fixture = await createXPayOrder({ paymentStatus: "FAILED", piStatus: "failed" });

    const result = await applySucceededIntent(
      await correlate(fixture),
      successPayload(fixture, { amount: 1650 }),
    );

    expect(result.applied).toBe(false);
    expect(result.reason).toBe("amount_mismatch");

    const payment = await readPayment(fixture.paymentId);
    expect(payment.xpayReviewFlag).toBe("AMOUNT_MISMATCH");
    expect(payment.xpayFailureCode).toBe("AMOUNT_MISMATCH");
  });

  it("records PAID_AFTER_CANCEL for a failed attempt too, so the money stays visible", async () => {
    const fixture = await createXPayOrder({
      orderStatus: "CANCELLED",
      paymentStatus: "FAILED",
      piStatus: "failed",
    });

    const result = await applySucceededIntent(await correlate(fixture), successPayload(fixture));

    expect(result.applied).toBe(false);
    expect(result.reason).toBe("paid_after_cancel");

    const payment = await readPayment(fixture.paymentId);
    expect(payment.paymentStatus).toBe("PAID");
    expect(payment.xpayReviewFlag).toBe("PAID_AFTER_CANCEL");
    expect((await readOrder(fixture.orderId)).status).toBe("CANCELLED");
  });
});

describeDb("markIntentFailed on real rows (spec 041 §9.1, §9.3)", () => {
  it("fails the attempt, leaves the order PENDING for retry, and never restocks", async () => {
    const fixture = await createXPayOrder({ piStatus: "requires_action", quantity: 2 });
    const stockBefore = await stockOf();

    const result = await markIntentFailed(await correlate(fixture), failurePayload(fixture));

    expect(result.applied).toBe(true);

    const payment = await readPayment(fixture.paymentId);
    expect(payment.paymentStatus).toBe("FAILED");
    expect(payment.xpayPiStatus).toBe("requires_payment_method");
    // §6.15 — the reason is classified now, not mirrored. `requires_payment_method` is
    // the PI status XPay leaves behind after any failed attempt; it names nothing a
    // customer can act on, so the code the panel is handed is the decline behind it.
    expect(payment.xpayFailureCode).toBe("DECLINED");
    // The failure ends the in-flight window, so the customer's retry is not blocked
    // by a stale B2 lock.
    expect(payment.xpayIntentLockedAt).toBeNull();

    // A failed *attempt* is not a failed order (§9.1): the customer can retry, often
    // with a different card or method, so the order stays resumable.
    const order = await readOrder(fixture.orderId);
    expect(order.status).toBe("PENDING");
    expect(order.paymentStatus).toBe("PENDING");

    const attempt = await readAttempt(fixture.attemptId);
    expect(attempt.piStatus).toBe("requires_payment_method");
    expect(attempt.failureCode).toBe("DECLINED");
    expect(attempt.transactionId).toBe("txn_db_test");
    expect(attempt.lastWebhookAt).not.toBeNull();

    // §9.2/§9.3 — restocking here would release stock while the customer is still on
    // the page trying again. Only the abandoned sweep may release it.
    expect(await stockOf()).toBe(stockBefore);
  });

  it("refuses to un-pay a fulfilled order (A1 terminal guard runs first)", async () => {
    const fixture = await createXPayOrder({});
    // Fulfil it properly first…
    const fulfilled = await applySucceededIntent(await correlate(fixture), successPayload(fixture));
    expect(fulfilled.applied).toBe(true);
    const paidAt = (await readPayment(fixture.paymentId)).paidAt;

    // …then deliver a failure for the same PaymentIntent, as XPay may do because it
    // guarantees no ordering.
    const result = await markIntentFailed(await correlate(fixture), failurePayload(fixture));

    expect(result.applied).toBe(false);
    expect(result.reason).toBe("already_paid");

    const payment = await readPayment(fixture.paymentId);
    expect(payment.paymentStatus).toBe("PAID");
    expect(payment.paidAt?.toISOString()).toBe(paidAt?.toISOString());
    expect(payment.xpayFailureCode).toBeNull();
    expect((await readOrder(fixture.orderId)).status).toBe("CONFIRMED");

    // The raw event is still recorded on the attempt for audit — so the attempt's own
    // status now reads "failed" while the payment is PAID. The payment is the
    // authority; the attempt is the log.
    const attempt = await readAttempt(fixture.attemptId);
    expect(attempt.piStatus).toBe("requires_payment_method");
    expect(attempt.lastWebhookAt).not.toBeNull();
  });
});

// ── §6.15 — a failure the PI status does not admit to ────────────────────────

/**
 * The live JazzCash failure of 2026-09-29, as the notification delivered it.
 *
 * `status: requires_payment_method` — which is also exactly what a genuinely live
 * attempt reads — beside `transaction_details.status: FAILED`. Reading only the PI
 * status filed this dead payment as still live: the panel had nothing to settle on and
 * sat on "still confirming" while the customer's money had not moved.
 */
const liveJazzCashFailurePayload = (fixture: OrderFixture): XPayWebhookPayload =>
  ({
    type: "PAYMENT_INTENT_NOTIFICATION",
    payment_intent_id: fixture.paymentIntentId,
    status: "requires_payment_method",
    amount: 1649,
    currency: XPAY_CONFIG.currency,
    mode: "test",
    payment_method_types: "wallet",
    transaction_details: {
      _id: "txn_jazzcash_live",
      status: "FAILED",
      status_message_from_bank: "FAILED",
      gateway: "jazzcash-wallet",
      status_code_from_bank: "156",
      response_from_bank:
        "Transaction failed. The CNIC and mobile number you provided do not match or the provided mobile number does not have a JazzCash Wallet. Please verify your details and try again.",
    },
  }) as XPayWebhookPayload;

/** The order-scoped status read the panel makes, through the guest pair (§5.2b). */
const statusViewOf = async (fixture: OrderFixture) => {
  const order = await readOrder(fixture.orderId);

  return getOrderPaymentStatus({
    orderId: fixture.orderId,
    guestEmail: `${RUN}@example.test`,
    orderNumber: order.orderNumber,
    guestProof: "email_and_order_number",
  });
};

describeDb("the transaction verdict on real rows (spec 041 §6.15)", () => {
  it("fails a payment the PI status calls live, with a reason the customer can act on", async () => {
    const fixture = await createXPayOrder({});
    const stockBefore = await stockOf();

    // Through the dispatcher, so the routing decision is covered too — this is the
    // call the webhook controller makes for an already-correlated event.
    const result = await dispatchXPayEvent(
      liveJazzCashFailurePayload(fixture),
      await correlate(fixture),
    );

    expect(result.applied).toBe(true);

    const payment = await readPayment(fixture.paymentId);
    expect(payment.paymentStatus).toBe("FAILED");
    // The provider's string is still mirrored verbatim — it is what we diagnose on…
    expect(payment.xpayPiStatus).toBe("requires_payment_method");
    // …while the reason the panel shows is ours, and names the thing that went wrong.
    expect(payment.xpayFailureCode).toBe("JAZZCASH_DETAILS_MISMATCH");
    expect(payment.xpayFailureMessage).toBe(
      "pi=requires_payment_method txn=FAILED gateway=jazzcash-wallet bank=156",
    );
    // §8.3b rule 1: the acquirer's own sentence is never stored on a row an endpoint
    // serves — it names internal causes and is not written for customers. (`gateway=`
    // stays: it is our own enum, and it is what makes the reason actionable.)
    expect(payment.xpayFailureMessage).not.toMatch(/CNIC/i);
    expect(payment.xpayFailureMessage).not.toMatch(/do not match|try again|verify/i);

    const attempt = await readAttempt(fixture.attemptId);
    expect(attempt.piStatus).toBe("requires_payment_method");
    expect(attempt.failureCode).toBe("JAZZCASH_DETAILS_MISMATCH");
    expect(attempt.transactionStatus).toBe("FAILED");
    expect(attempt.transactionId).toBe("txn_jazzcash_live");

    // §9.1 — a failed *attempt* is not a failed order, and no stock moves.
    const order = await readOrder(fixture.orderId);
    expect(order.status).toBe("PENDING");
    expect(order.paymentStatus).toBe("PENDING");
    expect(await stockOf()).toBe(stockBefore);
  });

  it('reports the retry instead of the attempt as still live — the "still confirming" fix', async () => {
    const fixture = await createXPayOrder({});
    await dispatchXPayEvent(liveJazzCashFailurePayload(fixture), await correlate(fixture));

    const view = await statusViewOf(fixture);

    // The provider's status still reads live; our own terminal row is the tie-breaker,
    // so the panel gets a failure to settle on rather than an endless spinner.
    expect(view.piStatus).toBe("requires_payment_method");
    expect(view.failureCode).toBe("JAZZCASH_DETAILS_MISMATCH");
    expect(view.hasLiveAttempt).toBe(false);
    expect(view.canRetry).toBe(true);
    expect(view.attemptsRemaining).toBeGreaterThan(0);
  });

  it("lets the customer retry without re-asking the gateway about the failed attempt", async () => {
    const fixture = await createXPayOrder({});
    await dispatchXPayEvent(liveJazzCashFailurePayload(fixture), await correlate(fixture));

    // A recorded failure is not a live attempt (§6.15), so the A6/C2 guard returns
    // without a retrieve. That is *why* this assertion needs no transport stub: the
    // attempt's PI status is non-terminal, yet nothing here may reach the network.
    await expect(
      assertNoConflictingAttempt(fixture.orderId, fixture.paymentId),
    ).resolves.toBeUndefined();
  });

  it("still reports a live attempt as live when the notification carries no verdict", async () => {
    const fixture = await createXPayOrder({});

    // Same rail, same PI status, no `transaction_details` verdict — a genuine "waiting
    // on the customer" attempt. This is the guard against over-correcting into failing
    // live payments, and it is the shape a retry with a second method arrives in.
    const result = await dispatchXPayEvent(
      {
        ...liveJazzCashFailurePayload(fixture),
        transaction_details: { _id: "txn_jazzcash_live" },
      } as XPayWebhookPayload,
      await correlate(fixture),
    );

    expect(result.applied).toBe(false);
    expect((await readPayment(fixture.paymentId)).paymentStatus).toBe("PENDING");

    const view = await statusViewOf(fixture);
    expect(view.hasLiveAttempt).toBe(true);
    expect(view.canRetry).toBe(false);
    expect(view.failureCode).toBeNull();
  });

  it("records a failure the retrieve path discovered with the same reason", async () => {
    const fixture = await createXPayOrder({});

    // The `?refresh=1` branch and the sweeps build their payload with
    // `syntheticPayloadFromRetrieve` and hand it to the same handler, so a failure
    // noticed there must be classified identically to the webhook's. (The retrieve call
    // itself is covered in `xpay-intent-guards.db.test.ts` through the injectable
    // transport; what matters for the row is this write.)
    const payload = syntheticPayloadFromRetrieve(
      fixture.paymentIntentId,
      "requires_payment_method",
      1649,
      XPAY_CONFIG.currency,
      {
        _id: "txn_retrieve_live",
        status: "FAILED",
        gateway: "jazzcash-wallet",
        status_code_from_bank: "156",
        response_from_bank:
          "The CNIC and mobile number you provided do not match or the provided mobile number does not have a JazzCash Wallet.",
      },
    );

    const result = await markIntentFailed(await correlate(fixture), payload);

    expect(result.applied).toBe(true);

    const payment = await readPayment(fixture.paymentId);
    expect(payment.paymentStatus).toBe("FAILED");
    expect(payment.xpayFailureCode).toBe("JAZZCASH_DETAILS_MISMATCH");
    expect(payment.xpayFailureMessage).toBe(
      "pi=requires_payment_method txn=FAILED gateway=jazzcash-wallet bank=156",
    );

    const attempt = await readAttempt(fixture.attemptId);
    expect(attempt.transactionId).toBe("txn_retrieve_live");
    expect(attempt.transactionStatus).toBe("FAILED");
  });
});
