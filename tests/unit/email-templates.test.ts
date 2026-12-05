/**
 * Spec 062 phase 3: what each customer email says and where its links go. The templates are pure, so these tests
 * read the page and the plain-text version the way a customer would.
 */
import { describe, expect, it, jest } from "@jest/globals";

jest.mock("@utils/logger.js");

const { plainText } = await import("@services/email/plain-text.js");
const { verificationEmail } = await import("@services/email/templates/verification.js");
const { passwordResetEmail } = await import("@services/email/templates/password-reset.js");
const { welcomeEmail } = await import("@services/email/templates/welcome.js");
const { orderReceiptEmail } = await import("@services/email/templates/order-receipt.js");
const { pendingVerificationEmail } =
  await import("@services/email/templates/pending-verification.js");
const { paymentApprovedEmail } = await import("@services/email/templates/payment-approved.js");
const { paymentRejectedEmail } = await import("@services/email/templates/payment-rejected.js");
const { orderShippedEmail } = await import("@services/email/templates/order-shipped.js");
const { orderDeliveredEmail } = await import("@services/email/templates/order-delivered.js");
const { reviewInviteEmail } = await import("@services/email/templates/review-invite.js");
const { abandonedCartEmail } = await import("@services/email/templates/abandoned-cart.js");
const { cardPaymentFailedEmail } = await import("@services/email/templates/card-payment-failed.js");
const { cardPaymentExpiredEmail } =
  await import("@services/email/templates/card-payment-expired.js");
const { buildOrderReceiptData } = await import("@services/order-email.service.js");

const site = "http://localhost:3000";
const nasty = `Sana <script>"x" & 'y'</script>`;
const longRef = "cmuoxklji0002p6zpqjka76ee";

const order = {
  id: "o1",
  orderNumber: longRef,
  displayNumber: "IBD-QK418",
  total: 3920 as never,
  subtotal: 3120,
  shippingCost: 700,
  discountAmount: 100,
  promoCodeId: "p1",
  giftWrapTotal: 200,
  userId: null,
  items: [
    {
      productName: "Osaka Tape",
      variantName: "Red",
      quantity: 2,
      unitPrice: 560,
      totalPrice: 1120,
    },
  ],
};
const who = { customerEmail: "sana@example.test", customerName: nasty };
const shipment = { courierName: "TCS", trackingNumber: "779412345678", trackingUrl: null };
const receipt = {
  orderId: "o1",
  orderNumber: longRef,
  displayNumber: "IBD-QK418",
  orderDate: "December 5, 2026",
  customerName: nasty,
  customerEmail: who.customerEmail,
  userId: "",
  items: [
    {
      name: "Osaka Tape",
      sku: "tape-red",
      quantity: 2,
      unitPrice: 560,
      totalPrice: 1120,
      variantName: "Osaka Tape - Red",
      variantAttributes: { color: "Red", size: "Large" },
    },
  ],
  subtotal: 3120,
  shippingCost: 700,
  discountAmount: 100,
  discountLabel: "Promo code",
  giftWrapTotal: 200,
  total: 3920,
  paymentMethod: "COD",
  shippingAddress: {
    fullName: nasty,
    phoneNumber: "+923001234567",
    addressLine1: "House 1",
    city: "Karachi",
    postalCode: "75600",
    country: "Pakistan",
  },
};
const cart = {
  customerName: nasty,
  resumeToken: "tok/+=",
  items: [{ name: "Osaka Tape (Red)", quantity: 3, price: 560 }],
  subtotal: 1680,
  discountAmount: 0,
  total: 1680,
  expiresAt: new Date("2026-12-07T21:30:00Z"),
};

const all = {
  verification: verificationEmail("tok/+="),
  passwordReset: passwordResetEmail("tok/+="),
  welcome: welcomeEmail(nasty),
  receipt: orderReceiptEmail(receipt),
  pending: pendingVerificationEmail(order, { ...who, accountUsed: "easypaisa" }),
  approved: paymentApprovedEmail(order, who),
  rejected: paymentRejectedEmail(order, nasty, who),
  shipped: orderShippedEmail(order, shipment, who),
  delivered: orderDeliveredEmail({ ...order, ...shipment }, who),
  review: reviewInviteEmail({
    firstName: nasty,
    products: Array.from({ length: 12 }, (_, i) => `Item ${i + 1}`),
    token: "tok/+=",
    expiresAt: new Date("2026-12-19T20:00:00Z"),
  }),
  cart: abandonedCartEmail(cart),
  cardFailed: cardPaymentFailedEmail(order, who),
  cardExpired: cardPaymentExpiredEmail(order, who),
};

const hrefs = (page: string): string[] =>
  [...page.matchAll(/<a\s[^>]*?href="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, "&"));
const words = (page: string): string => plainText(page).replace(/\s+/g, " ");

describe("every customer email (spec 062 phase 3)", () => {
  it.each(Object.entries(all))(
    "%s: escapes input, invites a reply, links in full",
    (_name, mail) => {
      expect(mail.subject.length).toBeGreaterThan(10);
      expect(mail.html).not.toContain("<script>");
      expect(mail.html).not.toMatch(/\bundefined\b|\bnull\b|NaN|\[object/);
      expect(mail.html.toLowerCase()).not.toContain("do not reply");
      expect(mail.html).not.toContain(longRef);
      for (const href of hrefs(mail.html)) expect(href).toMatch(/^(https?:\/\/|mailto:|tel:)/);
      expect(words(mail.html)).toContain("Visit or call us");
    },
  );

  it.each([
    ["verification", `${site}/verify-email?token=tok%2F%2B%3D`],
    ["passwordReset", `${site}/reset-password?token=tok%2F%2B%3D`],
    ["welcome", `${site}/products`],
    ["receipt", `${site}/track-order?orderNumber=IBD-QK418`],
    ["pending", `${site}/track-order?orderNumber=IBD-QK418`],
    ["approved", `${site}/track-order?orderNumber=IBD-QK418`],
    ["rejected", `${site}/track-order?orderNumber=IBD-QK418`],
    ["shipped", `${site}/track-order?orderNumber=IBD-QK418`],
    ["delivered", `${site}/track-order?orderNumber=IBD-QK418`],
    ["review", `${site}/review/tok%2F%2B%3D`],
    ["cart", `${site}/checkout?resume=tok%2F%2B%3D`],
    ["cardFailed", `${site}/track-order?orderNumber=IBD-QK418`],
    ["cardExpired", `${site}/products`],
  ] as const)("%s: the main button goes to %s", (name, address) => {
    expect(hrefs(all[name].html)).toContain(address);
  });

  it("sends a signed-in customer to their order list", () => {
    const mine = { ...order, userId: "u1" };
    for (const mail of [
      orderReceiptEmail({ ...receipt, userId: "u1" }),
      orderShippedEmail(mine, shipment, who),
      paymentApprovedEmail(mine, who),
    ]) {
      expect(hrefs(mail.html)).toContain(`${site}/user/orders`);
    }
  });
});

describe("the figures", () => {
  it.each(["receipt", "pending", "approved"] as const)(
    "%s: the rows add up to the total, discount included",
    (name) => {
      const text = words(all[name].html);
      expect(text).toMatch(/Subtotal Rs\. 3,120/);
      expect(text).toMatch(/Promo code −Rs\. 100/);
      expect(text).toMatch(/Delivery Rs\. 700/);
      expect(text).toMatch(/Gift wrap Rs\. 200/);
      expect(text).toMatch(/(Total|Total paid|Order total) Rs\. 3,920/);
    },
  );

  it("names a spend deal, says Free for free delivery and prints no delivery it does not know", () => {
    const spend = paymentApprovedEmail(
      { ...order, spendDealName: "Spend 3000, save 100", shippingCost: 0 },
      who,
    );
    expect(words(spend.html)).toContain("Spend 3000, save 100 −Rs. 100");
    expect(words(spend.html)).toContain("Delivery Free");
    const unknown = { ...receipt, shippingCost: undefined as never };
    expect(words(orderReceiptEmail(unknown).html)).not.toMatch(/Delivery (Rs|Free)/);
  });

  it("does not repeat an attribute the option's name already says", () => {
    const text = words(all.receipt.html);
    expect(text).toContain("Osaka Tape - Red · size: Large · SKU: tape-red");
    expect(text).not.toContain("color: Red");
  });

  it("a saved checkout without a delivery choice says so, and gives its end in Karachi time", () => {
    const text = words(all.cart.html);
    expect(text).toContain("Total before delivery Rs. 1,680");
    expect(text).toContain("3 × Rs. 560");
    expect(text).toContain("8 December 2026 at 2:30 am");
    expect(text).not.toContain("unsubscribe");
  });

  it("dates an order by the shop's clock, whatever the server runs on", () => {
    const data = buildOrderReceiptData(
      {
        id: "o1",
        orderNumber: longRef,
        createdAt: new Date("2026-12-05T22:30:00Z"),
        userId: null,
        paymentMethod: "COD",
        subtotal: "100",
        total: "90",
        discountAmount: "10",
        promoCodeId: "p1",
        shippingAddress: "{}",
        items: [],
      },
      who,
    );
    expect(data.orderDate).toBe("December 6, 2026 at 03:30 AM");
    expect(data.discountAmount).toBe(10);
    expect(data.discountLabel).toBe("Promo code");
  });
});

describe("what the wording promises", () => {
  it("asks for a new receipt only where the customer uploaded one", () => {
    expect(words(all.rejected.html)).toContain("Upload a new receipt");
    const manual = paymentRejectedEmail(order, null, { ...who, allowReceiptUpload: false });
    expect(words(manual.html).toLowerCase()).not.toContain("upload");
    expect(words(manual.html)).toContain("The payment could not be confirmed.");
  });

  it("does not offer to pay again from a page that has no such button", () => {
    const text = words(all.cardFailed.html);
    expect(text).not.toMatch(/try (payment )?again|same card/i);
    expect(text).toContain("message us on WhatsApp");
  });

  it("counts the products a long review invite does not list", () => {
    const text = words(all.review.html);
    expect(text).toContain("Item 10");
    expect(text).not.toContain("Item 11");
    expect(text).toContain("and 2 more");
    expect(text).toContain("20 December 2026");
  });
});
