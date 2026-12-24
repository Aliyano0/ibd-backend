/**
 * Guest order tracking (spec 046): the customer types the short number from their email.
 *  1. "IBD-QK418" in any case / with or without the prefix finds the order by its short number;
 *  2. an old long reference still works for orders placed before short numbers existed;
 *  3. the email must always match (case-insensitively) — and a miss gives ONE generic error,
 *     so nobody can tell "no such order" from "wrong email";
 *  4. the response carries both numbers (short for display, long for follow-up calls).
 */

import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const findFirst = jest.fn<(args: unknown) => Promise<unknown>>();
const log = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };

jest.unstable_mockModule("@config/database.js", () => ({
  prisma: { order: { findFirst: (a: unknown) => findFirst(a) } },
}));
jest.unstable_mockModule("@config/cloudinary.js", () => ({ cloudinary: {} }));
jest.unstable_mockModule("@utils/logger.js", () => ({ default: log }));
jest.unstable_mockModule("@services/email.service.js", () => ({
  sendOrderReceiptEmail: jest.fn(),
  sendAdminOrderNotification: jest.fn(),
  sendOrderDeliveredEmail: jest.fn(),
  sendOrderShippedEmail: jest.fn(),
  sendReviewInviteEmail: jest.fn(),
  sendOrderPendingVerificationEmail: jest.fn(),
  sendAdminPaymentReceiptEmail: jest.fn(),
}));
jest.unstable_mockModule("@services/auth.service.js", () => ({
  resendVerificationEmail: jest.fn(),
}));
jest.unstable_mockModule("@services/order-stock.service.js", () => ({
  restockOrderItems: jest.fn(),
}));
jest.unstable_mockModule("@services/promoCode.service.js", () => ({
  validatePromoCode: jest.fn(),
}));
jest.unstable_mockModule("@services/order-email.service.js", () => ({
  buildOrderReceiptData: jest.fn(),
}));
jest.unstable_mockModule("@services/receipt-token.service.js", () => ({
  verifyReceiptToken: jest.fn(),
}));

const { trackGuestOrder } = await import("@services/order.service.js");

const row = {
  id: "ord_1",
  orderNumber: "cmuoxklji0002p6zpqjka76ee",
  displayNumber: "IBD-QK418",
  status: "CONFIRMED",
  paymentMethod: "COD",
  items: [],
  shippingAddress: JSON.stringify({ fullName: "Sara" }),
  subtotal: 100,
  total: 100,
  trackingNumber: null,
  estimatedDelivery: null,
  deliveredAt: null,
  createdAt: new Date("2026-10-11"),
};

describe("trackGuestOrder", () => {
  beforeEach(() => {
    findFirst.mockReset();
    findFirst.mockResolvedValue(row);
  });

  it.each(["IBD-QK418", "ibd-qk418", "#qk418", " QK 418 "])(
    "looks up the short number typed as %j",
    async (typed) => {
      await trackGuestOrder("sara@example.com", typed);
      const where = findFirst.mock.calls[0]![0].where;
      expect(where.displayNumber).toBe("IBD-QK418");
      expect(where.orderNumber).toBeUndefined();
    },
  );

  it("still accepts the long reference of an older order", async () => {
    await trackGuestOrder("sara@example.com", "cmuoxklji0002p6zpqjka76ee");
    const where = findFirst.mock.calls[0]![0].where;
    expect(where.orderNumber).toBe("cmuoxklji0002p6zpqjka76ee");
    expect(where.displayNumber).toBeUndefined();
  });

  it("always requires the email, matched case-insensitively (guest or account email)", async () => {
    await trackGuestOrder("  Sara@Example.com ", "IBD-QK418");
    const { OR } = findFirst.mock.calls[0]![0].where;
    expect(OR).toEqual([
      { guestEmail: { equals: "Sara@Example.com", mode: "insensitive" } },
      { user: { email: { equals: "Sara@Example.com", mode: "insensitive" } } },
    ]);
  });

  it("answers a miss with one generic error, whatever was wrong", async () => {
    findFirst.mockResolvedValue(null);
    const messages: string[] = [];
    for (const typed of ["IBD-QK418", "garbage", "cmuoxklji0002p6zpqjka76ee"]) {
      await trackGuestOrder("wrong@example.com", typed).catch((e: Error) =>
        messages.push(e.message),
      );
    }
    expect(messages).toHaveLength(3);
    expect(new Set(messages).size).toBe(1);
    expect(messages[0]).toBe("Order not found or email does not match");
  });

  it("says whether a receipt can be uploaded, without saying how the order was entered", async () => {
    for (const [source, allowed] of [
      ["WEB", true],
      ["MANUAL", false],
    ] as const) {
      findFirst.mockResolvedValueOnce({ ...row, source });
      const result = await trackGuestOrder("sara@example.com", "IBD-QK418");
      expect(result.receiptUploadAllowed).toBe(allowed);
      expect(result).not.toHaveProperty("source");
    }
  });

  it("returns both numbers and no internal fields", async () => {
    const result = await trackGuestOrder("sara@example.com", "IBD-QK418");
    expect(result.displayNumber).toBe("IBD-QK418");
    expect(result.orderNumber).toBe("cmuoxklji0002p6zpqjka76ee");
    expect(result).not.toHaveProperty("adminNotes");
    expect(result).not.toHaveProperty("payment");
  });

  it("carries the price parts, so the lines add up to the total (spec 057 FE 4c)", async () => {
    findFirst.mockResolvedValue({
      ...row,
      subtotal: "900.00",
      shippingCost: "250.00",
      taxAmount: "0.00",
      discountAmount: "100.00",
      autoDiscountAmount: "150.00",
      autoDiscountName: "Pen bulk price",
      spendDealName: "Spend 800 save 100",
      giftWrapTotal: "0.00",
      total: "1050.00",
      items: [
        {
          id: "itm_1",
          productName: "Pen",
          sku: "PEN",
          quantity: 3,
          unitPrice: "300.00",
          totalPrice: "900.00",
          regularUnitPrice: "350.00",
          dealType: "QUANTITY",
          dealName: "Pen bulk price",
          kitName: null,
          kitGroupId: null,
          kitQuantity: null,
          giftWrapFee: "0",
          product: null,
        },
      ],
    });
    const result = await trackGuestOrder("sara@example.com", "IBD-QK418");
    expect(result).toMatchObject({
      subtotal: 900,
      shippingCost: 250,
      tax: 0,
      discountAmount: 100,
      autoDiscountAmount: 150,
      autoDiscountName: "Pen bulk price",
      spendDealName: "Spend 800 save 100",
      total: 1050,
    });
    expect(result.subtotal + result.shippingCost + result.tax - result.discountAmount).toBe(
      result.total,
    );
    expect(result.items[0]).toMatchObject({
      regularUnitPrice: 350,
      dealType: "QUANTITY",
      dealName: "Pen bulk price",
      kitGroupId: null,
    });
    // Staff-only wording never reaches a customer.
    expect(result).not.toHaveProperty("discountReason");
  });

  it("carries the chosen size or colour and the product slug, as the emails do (spec 051 §7.9)", async () => {
    findFirst.mockResolvedValue({
      ...row,
      items: [
        {
          id: "itm_1",
          productName: "ORO Inventer Rollerball Pen",
          sku: "ORO-GRN",
          variantName: "Green",
          variantAttributes: { colour: "Green" },
          quantity: 1,
          unitPrice: 400,
          totalPrice: 400,
          giftWrap: false,
          giftWrapFee: 0,
          giftMessage: null,
          product: {
            id: "prod_1",
            name: "ORO Inventer Rollerball Pen",
            slug: "oro-inventer-rollerball-pen",
            images: [],
          },
        },
      ],
    });
    const result = await trackGuestOrder("sara@example.com", "IBD-QK418");
    expect(result.items[0]).toMatchObject({
      variantName: "Green",
      variantAttributes: { colour: "Green" },
      product: { slug: "oro-inventer-rollerball-pen" },
    });
    expect(result.items[0]).not.toHaveProperty("costPrice");
  });
});
