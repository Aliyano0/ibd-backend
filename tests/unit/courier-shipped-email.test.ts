/**
 * Spec 055 §6 — shipped/delivery email content and the once-only trigger.
 * The HTML builders are pure; the trigger test uses a mocked database and mailer.
 */
import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const { trackingBlock } = await import("@services/email/components.js");
const { orderShippedEmail } = await import("@services/email/templates/order-shipped.js");

const order = {
  id: "ord_1",
  orderNumber: "longreference",
  displayNumber: "IBD-QK418",
  total: 1250,
  userId: null,
  guestEmail: "sara@example.com",
};

describe("shipped and delivered email content (spec 055 §6)", () => {
  it("escapes courier values and links only trusted https addresses", () => {
    const html = String(
      trackingBlock({
        courierName: "<b>Speedy</b>",
        trackingNumber: "PK<1>/2",
        trackingUrl: "https://example.com/t?a=1&b=2",
      }),
    );
    expect(html).toContain("&lt;b&gt;Speedy&lt;/b&gt;");
    expect(html).toContain("PK&lt;1&gt;/2");
    expect(html).toContain('href="https://example.com/t?a=1&amp;b=2"');
    expect(html).toContain('rel="noopener noreferrer"');

    const unsafe = String(
      trackingBlock({
        courierName: "Speedy",
        trackingNumber: "PK-1",
        trackingUrl: "javascript:alert(1)",
      }),
    );
    expect(unsafe).not.toContain("<a href=");
  });

  it("escapes the customer name, order number and tracking details in the shipped email", () => {
    const { html } = orderShippedEmail(
      order,
      { courierName: "Speedy & Co", trackingNumber: "PK-123", trackingUrl: null },
      { customerEmail: order.guestEmail, customerName: "Sara <script>" },
    );
    expect(html).toContain("Hi Sara &lt;script&gt;,");
    expect(html).toContain("Speedy &amp; Co");
    expect(html).toContain("PK-123");
    expect(html).not.toContain("<script>");
  });
});

// ── Trigger: sent once, skipped without an address, never fails the update ─────────────────
const findUnique = jest.fn<() => Promise<unknown>>();
const updateMany = jest.fn<() => Promise<unknown>>();
const sendShipped = jest.fn<() => Promise<void>>();
const log = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };

jest.unstable_mockModule("@config/database.js", () => ({
  prisma: {
    order: {
      findUnique: (arg: unknown) => findUnique(arg),
      updateMany: (arg: unknown) => updateMany(arg),
    },
  },
}));
jest.unstable_mockModule("@config/cloudinary.js", () => ({ cloudinary: {} }));
jest.unstable_mockModule("@utils/logger.js", () => ({ default: log }));
jest.unstable_mockModule("@services/email.service.js", () => ({
  sendOrderShippedEmail: (...args: unknown[]) => sendShipped(...args),
  sendReviewInviteEmail: jest.fn(),
  sendOrderReceiptEmail: jest.fn(),
  sendAdminOrderNotification: jest.fn(),
  sendOrderDeliveredEmail: jest.fn(),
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

const { maybeSendShippedEmail } = await import("@services/order.service.js");

const shippedOrder = {
  id: "ord_1",
  orderNumber: "longreference",
  displayNumber: "IBD-QK418",
  status: "SHIPPED",
  trackingNumber: "PK-123",
  guestEmail: "sara@example.com",
  user: null,
  shippingAddress: JSON.stringify({ fullName: "Sara" }),
  total: 1250,
  userId: null,
  shipments: [
    {
      courierName: "Speedy",
      trackingNumber: "PK-123",
      trackingUrl: "https://example.com/t/1",
    },
  ],
  shippedEmailSentAt: null,
};

describe("once-only shipped email trigger (spec 055 §6)", () => {
  beforeEach(() => {
    findUnique.mockReset();
    updateMany.mockReset();
    sendShipped.mockReset();
    findUnique.mockResolvedValue(shippedOrder);
    updateMany.mockResolvedValue({ count: 1 });
    sendShipped.mockResolvedValue(undefined);
  });

  it("sends once for a shipped order with a tracking number", async () => {
    await maybeSendShippedEmail("ord_1");
    expect(sendShipped).toHaveBeenCalledTimes(1);
    expect(sendShipped).toHaveBeenCalledWith(
      shippedOrder,
      {
        courierName: "Speedy",
        trackingNumber: "PK-123",
        trackingUrl: "https://example.com/t/1",
      },
      { customerEmail: "sara@example.com", customerName: "Sara" },
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "ord_1", shippedEmailSentAt: null },
      data: { shippedEmailSentAt: expect.any(Date) },
    });
  });

  it("does not re-send once the marker is claimed", async () => {
    updateMany.mockResolvedValue({ count: 0 });
    await maybeSendShippedEmail("ord_1");
    expect(sendShipped).not.toHaveBeenCalled();
  });

  it("skips orders without a tracking number or an address", async () => {
    findUnique.mockResolvedValue({ ...shippedOrder, trackingNumber: null });
    await maybeSendShippedEmail("ord_1");
    expect(sendShipped).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();

    findUnique.mockResolvedValue({ ...shippedOrder, guestEmail: null });
    await maybeSendShippedEmail("ord_1");
    expect(sendShipped).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("never throws when the mailer fails", async () => {
    sendShipped.mockRejectedValue(new Error("SMTP down"));
    await expect(maybeSendShippedEmail("ord_1")).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalled();
  });
});
