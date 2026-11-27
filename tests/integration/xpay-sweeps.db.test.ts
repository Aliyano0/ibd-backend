/**
 * XPay sweeps against a **real database** (spec 041 §8.3).
 *
 * These jobs are the safety net that makes a lost webhook survivable, and one of
 * them releases stock — the most dangerous operation in the whole feature. So the
 * properties pinned here are the ones where a mistake costs money or inventory:
 *
 *  · an abandoned order is cancelled and its stock released **exactly once**
 *  · an order whose customer may still be paying is **left alone**
 *  · an order whose money already arrived is **never** selected, so it cannot be
 *    cancelled or restocked (A2)
 *  · an attempt already recorded as `succeeded` is **fulfilled, not cancelled** —
 *    the stranded-success repair, which is the case where the sweep itself used to
 *    release the stock of a paid order (§9.2)
 *  · an accepted-but-unapplied ledger event is replayed and marked processed
 *  · a **dead-lettered** event is left for a human — it is the only evidence that a
 *    paid order was never fulfilled, so it must not be quietly discarded
 *
 * No network stubbing is needed, deliberately: the paths exercised here avoid XPay
 * by construction (a terminal attempt needs no retrieve, and an un-correlatable
 * event is accepted-and-stored without a call). If a change makes these paths reach
 * the gateway, the suite fails loudly instead of silently depending on a mock.
 *
 * Requires a reachable Postgres. Fixtures are namespaced by a per-run id and removed
 * afterwards, and the sweep tests **refuse to run** if any non-test XPay order is a
 * candidate — a shared database must never lose real orders to this suite.
 */

import { jest } from "@jest/globals";
import DatabaseClient, { prisma } from "@config/database.js";
import { XPAY_CONFIG } from "@config/xpay.js";
import { XPAY_PI_STATUS } from "@services/xpay.constants.js";
import {
  replayUnprocessedNotifications,
  sweepAbandonedOrders,
} from "@jobs/xpay-reconciliation.job.js";
import { updateOrderStatus } from "@services/order.service.js";
import {
  announceSkippedDbSuite,
  dbTestsAvailable,
  describeDb,
} from "../helpers/db-availability.js";
import { generateDisplayNumber } from "@utils/order-number.js";

// Spec 041 §10 (gaps G-1 + G-2): the abandoned-order transition now also triggers the
// customer notification, detached.
//
// It runs for real here, deliberately — see the same note in `xpay-fulfilment.db`:
// `jest.mock` does not intercept an `@services/*` alias in this Jest ESM setup, so the
// guard against a sweep test emailing a provider is `tests/setup.ts` (the mailer is
// forced onto its credential-less local path), not a module mock.

jest.setTimeout(120_000);
announceSkippedDbSuite("xpay-sweeps.db");

const RUN = `xpaydb${Date.now()}sweep`;
const PRODUCT_SLUG = `${RUN}-widget`;
const ORDER_PREFIX = `${RUN}-`;
const EVENT_PREFIX = `${RUN}:`;

/** Comfortably past `XPAY_ORDER_ABANDON_HOURS` (default 6). */
const abandonedAt = () => new Date(Date.now() - (XPAY_CONFIG.orderAbandonHours + 1) * 3_600_000);

let productId = "";
let counter = 0;

const address = {
  fullName: "DB Sweep Buyer",
  phoneNumber: "+923001119999",
  addressLine1: "2 Test Road",
  city: "Lahore",
  state: "Punjab",
  postalCode: "54000",
  country: "Pakistan",
};

interface SweepFixture {
  orderId: string;
  paymentId: string;
  quantity: number;
}

const createAbandonedOrder = async (options: {
  quantity?: number;
  orderCreatedAt?: Date;
  paymentStatus?: "PENDING" | "PAID";
  orderPaymentStatus?: "PENDING" | "PAID";
  attempt?: { piStatus: string; createdAt: Date } | null;
}): Promise<SweepFixture> => {
  const {
    quantity = 1,
    orderCreatedAt = abandonedAt(),
    paymentStatus = "PENDING",
    orderPaymentStatus = "PENDING",
    attempt = { piStatus: "failed", createdAt: abandonedAt() },
  } = options;

  counter += 1;

  const order = await prisma.order.create({
    data: {
      displayNumber: generateDisplayNumber(),
      orderNumber: `${ORDER_PREFIX}${counter}`,
      status: "PENDING",
      paymentStatus: orderPaymentStatus,
      paymentMethod: "XPAY_ONLINE",
      subtotal: "1649.00",
      shippingCost: "0",
      taxAmount: "0",
      total: "1649.00",
      billingAddress: address,
      shippingAddress: address,
      guestEmail: `${RUN}@example.test`,
      guestPhone: "+923001119999",
      createdAt: orderCreatedAt,
      items: {
        create: [
          {
            productId,
            productName: "XPay DB Sweep Widget",
            sku: `${RUN}-SKU`,
            quantity,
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
      xpayPaymentIntentId: `xpay_pi_${RUN}_${counter}`,
      xpayPiStatus: attempt?.piStatus ?? "failed",
      xpayPaymentMethod: "card",
      xpayAmountSent: 1649,
      xpayAttemptCount: 1,
    },
  });

  if (attempt) {
    await prisma.xPayPaymentAttempt.create({
      data: {
        orderId: order.id,
        paymentId: payment.id,
        xpayPaymentIntentId: `xpay_pi_${RUN}_${counter}`,
        paymentMethod: "card",
        amountSent: 1649,
        currency: XPAY_CONFIG.currency,
        piStatus: attempt.piStatus,
        createdAt: attempt.createdAt,
      },
    });
  }

  return { orderId: order.id, paymentId: payment.id, quantity };
};

const readOrder = (orderId: string) => prisma.order.findUniqueOrThrow({ where: { id: orderId } });
const readPayment = (paymentId: string) =>
  prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
const stockOf = async () =>
  (await prisma.product.findUniqueOrThrow({ where: { id: productId } })).stockQuantity;

/**
 * Guards a shared database: the sweep is unconditional by design, so if any real
 * XPay order is a candidate we must not run it at all.
 */
const assertOnlyTestOrdersAreCandidates = async (): Promise<void> => {
  const candidates = await prisma.order.findMany({
    where: {
      paymentMethod: "XPAY_ONLINE",
      paymentStatus: "PENDING",
      status: "PENDING",
      createdAt: { lt: abandonedAt() },
    },
    select: { orderNumber: true },
  });

  const foreign = candidates.filter((order) => !order.orderNumber.startsWith(ORDER_PREFIX));
  if (foreign.length > 0) {
    throw new Error(
      `Refusing to run the abandoned-order sweep: ${foreign.length} non-test candidate(s) present ` +
        `(${foreign.map((order) => order.orderNumber).join(", ")}). A shared database must not lose real orders.`,
    );
  }
};

beforeAll(async () => {
  if (!dbTestsAvailable()) return;
  await DatabaseClient.connect();

  const product = await prisma.product.create({
    data: {
      name: "XPay DB Sweep Widget",
      slug: PRODUCT_SLUG,
      sku: `${RUN}-SKU`,
      price: "1649.00",
      stockQuantity: 100,
      description: "Fixture for the DB-backed XPay sweep suite",
      isActive: true,
    },
  });
  productId = product.id;
}, 120_000);

afterAll(async () => {
  if (!dbTestsAvailable()) return;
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

  await prisma.processedWebhookEvent.deleteMany({
    where: { eventKey: { startsWith: EVENT_PREFIX } },
  });
  await prisma.product.deleteMany({ where: { slug: PRODUCT_SLUG } });

  const leakedOrders = await prisma.order.count({
    where: { orderNumber: { startsWith: ORDER_PREFIX } },
  });
  const leakedEvents = await prisma.processedWebhookEvent.count({
    where: { eventKey: { startsWith: EVENT_PREFIX } },
  });
  if (leakedOrders > 0 || leakedEvents > 0) {
    throw new Error(`Cleanup left ${leakedOrders} order(s) and ${leakedEvents} event(s) behind`);
  }

  // Ends the pg Pool too, so Jest exits without open-handle warnings.
  await DatabaseClient.disconnect();
}, 120_000);

describeDb("sweepAbandonedOrders on real rows (spec 041 §8.3, §9.2)", () => {
  it("cancels an abandoned order, releases its stock exactly once, and fails the payment", async () => {
    const fixture = await createAbandonedOrder({ quantity: 2 });
    await assertOnlyTestOrdersAreCandidates();
    const stockBefore = await stockOf();

    await sweepAbandonedOrders();

    const order = await readOrder(fixture.orderId);
    expect(order.status).toBe("CANCELLED");
    expect(order.paymentStatus).toBe("FAILED");
    expect(order.cancelledAt).not.toBeNull();
    expect(order.cancelReason).toBe("Payment not completed");

    const payment = await readPayment(fixture.paymentId);
    expect(payment.paymentStatus).toBe("FAILED");
    expect(payment.xpayFailureCode).toBe("ABANDONED");
    // The in-flight lock is cleared, so the customer could retry if they came back.
    expect(payment.xpayIntentLockedAt).toBeNull();

    // Stock came back — this is the one place the feature deliberately releases it.
    expect(await stockOf()).toBe(stockBefore + 2);

    // Running the sweep again must not release it a second time. This is the
    // invariant that makes an hourly sweep safe to deploy.
    await sweepAbandonedOrders();
    expect(await stockOf()).toBe(stockBefore + 2);
    expect((await readOrder(fixture.orderId)).status).toBe("CANCELLED");
  });

  it("restores nothing for an order an admin cancelled after the sweep picked it (spec 051 §7.8)", async () => {
    const fixture = await createAbandonedOrder({ quantity: 2 });
    const before = await stockOf();
    // As real orders store them: the status update reads the addresses back as JSON text
    await prisma.order.update({
      where: { id: fixture.orderId },
      data: {
        shippingAddress: JSON.stringify(address),
        billingAddress: JSON.stringify(address),
      },
    });

    // The sweep has read its candidates; the admin cancels just before its transaction starts.
    // Swapped by hand (`jest.spyOn` does not work on the Prisma client), and on the real client:
    // the exported `prisma` is a wrapper that ignores assignments.
    const client = DatabaseClient.getInstance() as unknown as {
      $transaction: (...args: unknown[]) => Promise<unknown>;
    };
    const real = client.$transaction;
    let cancelledMidSweep = false;
    client.$transaction = async (...args) => {
      client.$transaction = real;
      await updateOrderStatus(fixture.orderId, { status: "CANCELLED" });
      cancelledMidSweep = true;
      return real.apply(client, args);
    };

    try {
      await sweepAbandonedOrders();
    } finally {
      client.$transaction = real;
    }

    expect(cancelledMidSweep).toBe(true);
    expect((await readOrder(fixture.orderId)).status).toBe("CANCELLED");
    expect(await stockOf()).toBe(before + fixture.quantity);
  });

  it("leaves an order alone while an attempt is still inside the grace window", async () => {
    const fixture = await createAbandonedOrder({
      attempt: { piStatus: "requires_payment_method", createdAt: new Date() },
    });
    const stockBefore = await stockOf();

    await sweepAbandonedOrders();

    // The customer may still be on the payment page: no cancel, no restock.
    expect((await readOrder(fixture.orderId)).status).toBe("PENDING");
    expect((await readPayment(fixture.paymentId)).paymentStatus).toBe("PENDING");
    expect(await stockOf()).toBe(stockBefore);
  });

  it("never selects an order whose money already arrived (A2)", async () => {
    const fixture = await createAbandonedOrder({
      paymentStatus: "PAID",
      orderPaymentStatus: "PAID",
    });
    const stockBefore = await stockOf();

    await sweepAbandonedOrders();

    // The sweep's candidate query is PENDING-only, so a paid order cannot be reached
    // and its stock can never be released behind a fulfilled order.
    expect((await readOrder(fixture.orderId)).paymentStatus).toBe("PAID");
    expect((await readPayment(fixture.paymentId)).paymentStatus).toBe("PAID");
    expect(await stockOf()).toBe(stockBefore);
  });

  it("fulfils a stranded success instead of cancelling it, and releases no stock (§9.2)", async () => {
    // The shape that used to lose money: the provider says `succeeded` (recorded on the attempt
    // by a webhook or a retrieve) while the Payment is still PENDING because fulfilment never
    // completed — an unreachable webhook URL, a lost notification, a deploy mid-write. That looked
    // *terminal* to the sweep, so a paid order was cancelled and its stock released.
    const fixture = await createAbandonedOrder({
      attempt: { piStatus: XPAY_PI_STATUS.SUCCEEDED, createdAt: abandonedAt() },
    });
    await assertOnlyTestOrdersAreCandidates();
    const stockBefore = await stockOf();

    await sweepAbandonedOrders();

    const order = await readOrder(fixture.orderId);
    expect(order.status).toBe("CONFIRMED");
    expect(order.paymentStatus).toBe("PAID");
    expect(order.cancelledAt).toBeNull();

    const payment = await readPayment(fixture.paymentId);
    expect(payment.paymentStatus).toBe("PAID");
    expect(payment.paidAt).not.toBeNull();
    // No failure was recorded: this order was never abandoned, it was mislaid.
    expect(payment.xpayFailureCode).toBeNull();

    // The invariant that matters: money moved, so nothing came back to the shelf.
    expect(await stockOf()).toBe(stockBefore);

    // Idempotent — a second cycle must not fulfil (or release) anything twice, which is what makes
    // the repair safe to run on every sweep until it applies.
    await sweepAbandonedOrders();
    expect(await stockOf()).toBe(stockBefore);
    const afterSecondCycle = await readOrder(fixture.orderId);
    expect(afterSecondCycle.status).toBe("CONFIRMED");
    expect((await readPayment(fixture.paymentId)).paidAt?.getTime()).toBe(
      payment.paidAt?.getTime(),
    );
  });
});

describeDb("replayUnprocessedNotifications on real rows (spec 041 §8.3, §4.4)", () => {
  const unknownEvent = (eventKey: string) => ({
    eventKey,
    provider: "XPAY",
    eventType: "PAYMENT_INTENT_NOTIFICATION",
    mode: "test",
    xpayPaymentIntentId: `${eventKey}-pi`,
    payload: {
      type: "PAYMENT_INTENT_NOTIFICATION",
      payment_intent_id: `${eventKey}-pi`,
      status: "succeeded",
      amount: 1649,
      currency: XPAY_CONFIG.currency,
      mode: "test",
    },
    receivedAt: new Date(Date.now() - 20 * 60_000),
    processedAt: null,
  });

  it("replays an accepted-but-unapplied event and marks it processed", async () => {
    const row = await prisma.processedWebhookEvent.create({
      data: { ...unknownEvent(`${EVENT_PREFIX}replay`), attempts: 0 },
    });

    await replayUnprocessedNotifications();

    const after = await prisma.processedWebhookEvent.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.processedAt).not.toBeNull();
    expect(after.attempts).toBe(1);
    expect(after.lastError).toBeNull();
    expect(after.lastAttemptAt).not.toBeNull();
  });

  it("does not touch an event that has already been dead-lettered", async () => {
    // attempts is at the cap: this is the record that may represent a paid order we
    // never fulfilled. It stays unprocessed and enumerated for a human.
    const row = await prisma.processedWebhookEvent.create({
      data: {
        ...unknownEvent(`${EVENT_PREFIX}dead`),
        attempts: XPAY_CONFIG.webhookMaxAttempts,
        lastError: "previous failure",
      },
    });

    await replayUnprocessedNotifications();

    const after = await prisma.processedWebhookEvent.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.processedAt).toBeNull();
    expect(after.attempts).toBe(XPAY_CONFIG.webhookMaxAttempts);
    expect(after.lastError).toBe("previous failure");
  });
});
