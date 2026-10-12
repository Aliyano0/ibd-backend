/**
 * Order placement, by payment method (spec 041 §14.2 — *"Order creation … + COD + Bank Transfer
 * regression"*).
 *
 * §14.2 asks for exactly one thing here, and it is the precondition for the whole XPay feature: an
 * `XPAY_ONLINE` order must arrive with the `Payment` row the intent endpoint depends on (that
 * endpoint refuses with a 500 when it is missing), **no** receipt token, and stock decremented
 * once. The COD and Bank Transfer cases are the regression half of the same row — the methods that
 * have to keep working while online payment is added, and each of which places a subtly different
 * order.
 *
 * Asserted at the **service level** (`createOrder`), deliberately: no test in the repo creates an
 * order over HTTP at all, so an HTTP harness would mean building guest authentication, CSRF, cart
 * and shipping fixtures to reach the same claims. The route above this one is thin.
 *
 * Most of the value here is in what is *absent*, because absence is what a careless change breaks:
 *
 *  · **XPAY_ONLINE leaves `receiptPublicId` null.** That column belongs to the bank-transfer upload
 *    flow; an online order that grew one would send the customer down "upload your receipt" for a
 *    payment that is meant to be automatic.
 *  · **XPAY_ONLINE also creates no PaymentIntent** — creating one is a deliberate, user-triggered
 *    action (§5.1), never a side effect of placing an order.
 *  · **The email matrix** (§10 / G-2) is visible end to end: the local mailer writes an `EmailLog`
 *    row for every send it *attempts*, so COD (confirmation), Bank Transfer (pending verification,
 *    and never a confirmation) and XPAY_ONLINE (nothing at placement) can each be asserted rather
 *    than assumed.
 *  · **A forged receipt token is refused with nothing written** — no order, no stock movement.
 *
 * **Cloudinary is mocked at the package, not at our config module.** A bank-transfer order requires
 * a pre-uploaded receipt, and `createOrder` confirms that asset exists with
 * `cloudinary.api.resource(publicId, { type: "authenticated" })` — a live API call whose failure is
 * turned into "re-upload your receipt". The happy path is therefore unreachable without a stub.
 * Mocking the bare specifier works in this Jest ESM setup (verified directly); it is an
 * `@services/*`-style alias that `jest.mock` cannot intercept. Every module that must observe the
 * mock is imported **dynamically, after it**.
 *
 * The receipt gate for a *missing* token lives in the request schema rather than in the service —
 * `verifyReceiptToken(undefined)` would throw a `TypeError`, not a 400 (see the final describe).
 * That is precisely why the schema rule is load-bearing.
 */

import { jest } from "@jest/globals";

import type { CreateOrderData } from "@validators/order.validator.js";
import {
  announceSkippedDbSuite,
  dbTestsAvailable,
  describeDb,
} from "../helpers/db-availability.js";

jest.setTimeout(90_000);
announceSkippedDbSuite("order-placement.db");

/** The asset stub — also asserted on, to show the existence check actually ran. */
const mockCloudinaryResource = jest.fn(async (publicId: string) => ({
  public_id: publicId,
}));

/**
 * A real rename would move the asset out of `tmp/` in the live account, so it is stubbed too.
 * Succeeding by default is what the production path expects; the tests below drive its failure
 * branches (and assert on the retry).
 */
const mockCloudinaryRename = jest.fn(async (from: string, to: string) => ({
  public_id: to,
  from_public_id: from,
}));

jest.mock("cloudinary", () => ({
  v2: {
    config: jest.fn(() => ({
      cloud_name: "test",
      api_key: "test",
      api_secret: "test",
    })),
    api: { resource: mockCloudinaryResource },
    url: jest.fn(
      (publicId: string) => `https://res.cloudinary.test/${publicId}`,
    ),
    uploader: {
      upload: jest.fn(),
      destroy: jest.fn(),
      rename: mockCloudinaryRename,
    },
  },
}));

const { default: DatabaseClient, prisma } = await import("@config/database.js");
const { createOrder } = await import("@services/order.service.js");
const { signReceiptToken } = await import("@services/receipt-token.service.js");
const { createOrderSchema } = await import("@validators/order.validator.js");

const RUN = `ordplace${Date.now()}`;
const PRODUCT_SLUG = `${RUN}-widget`;
/** Every fixture email starts with this, which is what cleanup keys on. */
const EMAIL_PREFIX = `${RUN}-`;
const STARTING_STOCK = 10;

const address = {
  fullName: "Placement Test Buyer",
  phoneNumber: "+923005556667",
  addressLine1: "7 Placement Lane",
  city: "Lahore",
  state: "Punjab",
  postalCode: "54000",
  country: "Pakistan",
};

let productId = "";
let counter = 0;

/** A fresh guest email per case, so each test's row counts stand on their own. */
const nextEmail = (): string => `${EMAIL_PREFIX}${(counter += 1)}@example.test`;

/**
 * The payload checkout posts, with only the payment method (and any method-specific extras)
 * varying between tests.
 */
const orderPayload = (
  paymentMethod: "XPAY_ONLINE" | "COD" | "BANK_TRANSFER",
  guestEmail: string,
  extra: Partial<CreateOrderData> = {},
): CreateOrderData => ({
  shippingAddress: { ...address },
  billingAddress: { ...address },
  paymentMethod,
  sameAsShipping: true,
  createAccount: false,
  guestEmail,
  guestPhone: "+923005556667",
  guestFullName: "Placement Test Buyer",
  items: [{ productId, quantity: 1 }],
  ...extra,
});

const readStock = async (): Promise<number> =>
  (await prisma.product.findUniqueOrThrow({ where: { id: productId } }))
    .stockQuantity;

const ordersFor = (guestEmail: string): Promise<number> =>
  prisma.order.count({ where: { guestEmail } });

const emailTypesFor = async (guestEmail: string): Promise<string[]> => {
  const rows = await prisma.emailLog.findMany({
    where: { email: guestEmail },
    select: { emailType: true },
  });
  return rows.map((row) => row.emailType);
};

beforeAll(async () => {
  if (!dbTestsAvailable()) return;
  await DatabaseClient.connect();

  const product = await prisma.product.create({
    data: {
      name: "Order Placement Test Widget",
      slug: PRODUCT_SLUG,
      sku: `${RUN}-SKU`,
      price: "1649.00",
      stockQuantity: STARTING_STOCK,
      description: "Fixture for the order-placement-by-method suite",
      isActive: true,
    },
  });
  productId = product.id;
}, 90_000);

afterAll(async () => {
  if (!dbTestsAvailable()) return;

  const orders = await prisma.order.findMany({
    where: { guestEmail: { startsWith: EMAIL_PREFIX } },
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

  // Customer-side rows key on the fixture email; admin-side rows (receipt notification, order
  // notification) go to ADMIN_EMAIL and are identified by the order number in the subject —
  // which contains RUN. Nothing outside this run is matched.
  await prisma.emailLog.deleteMany({
    where: {
      OR: [
        { email: { startsWith: EMAIL_PREFIX } },
        { subject: { contains: RUN } },
      ],
    },
  });
  await prisma.product.deleteMany({ where: { slug: PRODUCT_SLUG } });

  const leaked = await prisma.order.count({
    where: { guestEmail: { startsWith: EMAIL_PREFIX } },
  });
  if (leaked > 0)
    throw new Error(`Cleanup left ${leaked} test order(s) behind`);

  await DatabaseClient.disconnect();
}, 90_000);

describeDb("XPAY_ONLINE and COD order placement (spec 041 §14.2)", () => {
  it("creates the Payment row the intent endpoint depends on — and nothing else", async () => {
    const guestEmail = nextEmail();
    const stockBefore = await readStock();

    const order = await createOrder(orderPayload("XPAY_ONLINE", guestEmail));

    // Placed, unpaid, waiting for the customer to press Pay Now.
    expect(order.paymentMethod).toBe("XPAY_ONLINE");
    expect(order.status).toBe("PENDING");
    expect(order.paymentStatus).toBe("PENDING");

    // Exactly one Payment row, in the shape the XPay flow reads and writes.
    const payments = await prisma.payment.findMany({
      where: { orderId: order.id },
    });
    expect(payments).toHaveLength(1);
    const payment = payments[0]!;
    expect(payment.paymentMethod).toBe("XPAY_ONLINE");
    expect(payment.paymentStatus).toBe("PENDING");
    expect(Number(payment.amount)).toBe(Number(order.total));

    // **No receipt token.** That column belongs to the bank-transfer upload flow
    // (`receipt-token.service.ts`); an online order that grew one would send the customer down
    // "upload your receipt" for a payment that is supposed to happen automatically.
    expect(payment.receiptPublicId).toBeNull();
    expect(payment.accountUsed).toBeNull();

    // **No PaymentIntent yet.** Creating one is a deliberate, user-triggered action (§5.1), never a
    // side effect of placing the order — so every xpay* pointer is still empty and the ledger has
    // no row to reconcile.
    expect(payment.xpayPaymentIntentId).toBeNull();
    expect(payment.xpayPiStatus).toBeNull();
    expect(payment.xpayAttemptCount).toBe(0);
    expect(
      await prisma.xPayPaymentAttempt.count({ where: { orderId: order.id } }),
    ).toBe(0);

    // **Stock decremented exactly once**, in the same transaction as the order.
    expect(await readStock()).toBe(stockBefore - 1);
    const items = await prisma.orderItem.findMany({
      where: { orderId: order.id },
    });
    expect(items).toHaveLength(1);
    expect(items[0]?.quantity).toBe(1);

    // **No checkout-time confirmation** (§10 / G-2). Nothing has been paid, so no receipt may have
    // been sent: the local mailer writes an `EmailLog` row for every send it attempts, so zero rows
    // is evidence rather than an assumption. `applySucceededIntent` sends it after a verified
    // success instead.
    expect(await emailTypesFor(guestEmail)).toEqual([]);
  });

  it("creates no Payment row for a COD order, and confirms it at placement", async () => {
    const guestEmail = nextEmail();
    const stockBefore = await readStock();

    const order = await createOrder(orderPayload("COD", guestEmail));

    // Every order gets a short customer-facing number "IBD-QK418" (spec 046), distinct from the long secret reference.
    expect(order.displayNumber).toMatch(/^IBD-[A-HJ-NP-Z]{2}\d{3}$/);
    expect(order.displayNumber).not.toBe(order.orderNumber);

    // COD is confirmed at placement — the contrast that makes the assertions above meaningful.
    expect(order.status).toBe("CONFIRMED");
    expect(await prisma.payment.count({ where: { orderId: order.id } })).toBe(
      0,
    );
    expect(await readStock()).toBe(stockBefore - 1);

    // …and it is the method that *does* get a checkout-time confirmation (§10 / G-2), which is the
    // other half of the "XPAY_ONLINE sends nothing" claim.
    expect(await emailTypesFor(guestEmail)).toEqual(["ORDER_CONFIRMATION"]);
  });
});

describeDb("Bank Transfer order placement (spec 041 §14.2)", () => {
  beforeEach(() => {
    mockCloudinaryResource.mockClear();
    mockCloudinaryRename.mockClear();
    // Restore the successful default, in case a previous test left a rejection queued.
    mockCloudinaryRename.mockImplementation(
      async (from: string, to: string) => ({
        public_id: to,
        from_public_id: from,
      }),
    );
  });

  it("records the receipt and asks for verification — but never confirms the order", async () => {
    const guestEmail = nextEmail();
    const stockBefore = await readStock();
    const receiptPublicId = `${RUN}/receipt.png`;

    const order = await createOrder(
      orderPayload("BANK_TRANSFER", guestEmail, {
        receiptToken: signReceiptToken(receiptPublicId),
        paymentAccountSelected: "bank",
      }),
    );

    // Placed, awaiting an admin to verify the receipt — so NOT confirmed, unlike COD.
    expect(order.paymentMethod).toBe("BANK_TRANSFER");
    expect(order.status).toBe("PENDING");
    expect(order.paymentStatus).toBe("PENDING");

    // One Payment row, carrying the verified public ID and the account the customer paid into.
    const payments = await prisma.payment.findMany({
      where: { orderId: order.id },
    });
    expect(payments).toHaveLength(1);
    const payment = payments[0]!;
    expect(payment.paymentMethod).toBe("BANK_TRANSFER");
    expect(payment.paymentStatus).toBe("PENDING");
    expect(Number(payment.amount)).toBe(Number(order.total));
    // The receipt was moved out of `tmp/` on placement, and the row points at its final home —
    // the receipt-cleanup job only claims assets still under `tmp/`, so this move is what protects
    // a placed order's receipt from being swept.
    const finalPublicId = `payment-receipts/${order.id}/receipt`;
    expect(payment.receiptPublicId).toBe(finalPublicId);
    expect(payment.accountUsed).toBe("bank");

    // Moved by the first rename attempt, so the retry never fired.
    expect(mockCloudinaryRename).toHaveBeenCalledTimes(1);
    expect(mockCloudinaryRename).toHaveBeenCalledWith(
      receiptPublicId,
      finalPublicId,
      { type: "authenticated", invalidate: true },
    );

    // The asset check is the reason a token alone is not enough — it ran, against the public ID the
    // token decoded to rather than the raw token.
    expect(mockCloudinaryResource).toHaveBeenCalledTimes(1);
    expect(mockCloudinaryResource).toHaveBeenCalledWith(receiptPublicId, {
      type: "authenticated",
    });

    // Bank transfer is not an online flow: no intent, no attempts (those pointers are XPay's).
    expect(payment.xpayPaymentIntentId).toBeNull();
    expect(payment.xpayAttemptCount).toBe(0);

    expect(await readStock()).toBe(stockBefore - 1);

    // **Pending verification, and only that** — no `ORDER_CONFIRMATION` may be sent at placement
    // (§10 / G-2). The confirmation is the admin approval flow's job (`verifyPayment`), because
    // until then nobody has established that the money arrived.
    expect(await emailTypesFor(guestEmail)).toEqual([
      "PAYMENT_PENDING_VERIFICATION",
    ]);
  });

  it("retries the receipt move when the first attempt fails", async () => {
    const guestEmail = nextEmail();
    const receiptPublicId = `${RUN}/retry.png`;
    const finalPublicId = (orderId: string) =>
      `payment-receipts/${orderId}/receipt`;

    // First attempt fails; the queued rejection is consumed and the default succeeds after it.
    mockCloudinaryRename.mockRejectedValueOnce(new Error("Rate limited"));

    const order = await createOrder(
      orderPayload("BANK_TRANSFER", guestEmail, {
        receiptToken: signReceiptToken(receiptPublicId),
        paymentAccountSelected: "easypaisa",
      }),
    );

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { orderId: order.id },
    });
    expect(mockCloudinaryRename).toHaveBeenCalledTimes(2);
    expect(payment.receiptPublicId).toBe(finalPublicId(order.id));

    // The retry is invisible to the customer: same verification request as the happy path.
    expect(await emailTypesFor(guestEmail)).toEqual([
      "PAYMENT_PENDING_VERIFICATION",
    ]);
  });

  it("keeps the order and notifies anyway when the receipt cannot be moved", async () => {
    const guestEmail = nextEmail();
    const receiptPublicId = `${RUN}/stuck.png`;

    // Both attempts fail — the receipt stays in `tmp/`, which the cleanup job tolerates because it
    // cross-checks `Payment` before deleting anything.
    mockCloudinaryRename.mockRejectedValue(
      new Error("Cloudinary uploader unavailable"),
    );

    const order = await createOrder(
      orderPayload("BANK_TRANSFER", guestEmail, {
        receiptToken: signReceiptToken(receiptPublicId),
        paymentAccountSelected: "nayapay",
      }),
    );

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { orderId: order.id },
    });
    expect(mockCloudinaryRename).toHaveBeenCalledTimes(2);
    // Still the original asset — the row is not rewritten to a location the move never reached.
    expect(payment.receiptPublicId).toBe(receiptPublicId);

    // Best-effort, never blocking: the order stands and the customer is still asked to wait for
    // verification, rather than the placement failing on a storage hiccup.
    expect(order.status).toBe("PENDING");
    expect(await emailTypesFor(guestEmail)).toEqual([
      "PAYMENT_PENDING_VERIFICATION",
    ]);
  });

  it("refuses a forged receipt token with nothing written", async () => {
    const guestEmail = nextEmail();
    const stockBefore = await readStock();

    await expect(
      createOrder(
        orderPayload("BANK_TRANSFER", guestEmail, {
          // Valid shape, wrong signature: the public ID is taken from the last dot, so this decodes
          // to a real-looking ID with a signature that cannot match.
          receiptToken: `${RUN}/receipt.png.forged-signature`,
          paymentAccountSelected: "easypaisa",
        }),
      ),
    ).rejects.toThrow(/receipt token invalid or expired/i);

    // Nothing committed: no order, and stock untouched.
    expect(await ordersFor(guestEmail)).toBe(0);
    expect(await readStock()).toBe(stockBefore);
  });

  it("refuses a genuine token whose asset Cloudinary no longer holds", async () => {
    const guestEmail = nextEmail();
    const stockBefore = await readStock();

    // A correctly signed token is not a promise that the asset still exists — uploads are cleaned
    // up. The service turns that into the same re-upload error rather than "asset not found".
    mockCloudinaryResource.mockRejectedValueOnce(
      new Error("Resource not found"),
    );

    await expect(
      createOrder(
        orderPayload("BANK_TRANSFER", guestEmail, {
          receiptToken: signReceiptToken(`${RUN}/deleted.png`),
          paymentAccountSelected: "jazzcash",
        }),
      ),
    ).rejects.toThrow(/receipt token invalid or expired/i);

    expect(await ordersFor(guestEmail)).toBe(0);
    expect(await readStock()).toBe(stockBefore);
  });
});

/**
 * No database needed — and this is the gate that makes the two refusals above reachable at all.
 * `verifyReceiptToken(undefined)` would throw a `TypeError` rather than a 400, so the *schema* is
 * what keeps a bank-transfer order from ever reaching `createOrder` without a receipt.
 */
describe("bank transfer receipt gate (request schema)", () => {
  const gatePayload = {
    shippingAddress: { ...address },
    billingAddress: { ...address },
    paymentMethod: "BANK_TRANSFER",
    sameAsShipping: true,
    createAccount: false,
    guestEmail: "gate@example.test",
    guestPhone: "+923005556667",
    guestFullName: "Gate Test Buyer",
    items: [{ productId: "gate-fixture-product", quantity: 1 }],
  };

  it("rejects a bank transfer order with neither receipt nor account", () => {
    const result = createOrderSchema.safeParse(gatePayload);

    expect(result.success).toBe(false);
    const issues = result.success
      ? []
      : result.error.issues.map(
          (issue) => `${issue.path.join(".")}: ${issue.message}`,
        );
    expect(issues).toEqual([
      "paymentAccountSelected: Bank transfer requires selecting an account (bank, easypaisa, jazzcash, nayapay)",
      "receiptToken: Bank transfer requires an uploaded payment receipt",
    ]);
  });

  it("still rejects it when only the receipt is supplied", () => {
    const result = createOrderSchema.safeParse({
      ...gatePayload,
      receiptToken: "some-public-id.some-signature",
    });

    expect(result.success).toBe(false);
    expect(
      result.success ? [] : result.error.issues.map((i) => i.path.join(".")),
    ).toEqual(["paymentAccountSelected"]);
  });

  it("accepts it once both are supplied", () => {
    const result = createOrderSchema.safeParse({
      ...gatePayload,
      receiptToken: "some-public-id.some-signature",
      paymentAccountSelected: "nayapay",
    });

    expect(result.success).toBe(true);
  });

  it("leaves the other payment methods free of both fields", () => {
    // COD and XPAY_ONLINE must not be collateral damage of the bank-transfer gate.
    expect(
      createOrderSchema.safeParse({ ...gatePayload, paymentMethod: "COD" })
        .success,
    ).toBe(true);
    expect(
      createOrderSchema.safeParse({
        ...gatePayload,
        paymentMethod: "XPAY_ONLINE",
      }).success,
    ).toBe(true);
  });
});
