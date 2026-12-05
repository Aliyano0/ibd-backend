/** Spec 062 phase 4: what the shop's own emails say about money, packing and where their buttons go. */
import { describe, expect, it, jest } from "@jest/globals";
import { staffPreviewSamples } from "../../scripts/email-preview-samples.js";

jest.mock("@utils/logger.js");

const { plainText } = await import("@services/email/plain-text.js");
const { manualOrderNotice, newOrderNotice } =
  await import("@services/email/templates/staff-order.js");
const { paymentReceiptNotice } = await import("@services/email/templates/staff-payment-receipt.js");
const { amountMismatchNotice } = await import("@services/email/templates/staff-amount-mismatch.js");
const { inquiryNotice } = await import("@services/email/templates/staff-inquiry.js");
const { opsAlertHtml } = await import("@services/email/templates/staff-report.js");

const site = "http://localhost:3000";
const nasty = `Sana <script>"x" & 'y'</script>`;
const words = (page: string): string => plainText(page).replace(/\s+/g, " ");
const hrefs = (page: string): string[] =>
  [...page.matchAll(/<a\s[^>]*?href="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, "&"));

const order = {
  orderId: "ord1",
  orderNumber: "cmuoxklji0002p6zpqjka76ee",
  displayNumber: "IBD-QK418",
  orderDate: "December 5, 2026 at 02:34 PM",
  customerName: nasty,
  customerEmail: "sana@example.test",
  userId: "",
  items: [
    {
      name: "Osaka Tape",
      sku: "tape-red",
      quantity: 2,
      unitPrice: 560,
      totalPrice: 1120,
      giftWrap: { fee: 200, message: nasty },
    },
  ],
  subtotal: 1120,
  discountAmount: 100,
  discountLabel: "Discount",
  shippingCost: 700,
  giftWrapTotal: 200,
  total: 1920,
  paymentMethod: "COD",
  shippingAddress: {
    fullName: "Sana",
    phoneNumber: "+923001234567",
    addressLine1: "House 1",
    city: "Karachi",
    postalCode: "75600",
    country: "Pakistan",
  },
};

describe("new order notice", () => {
  it("tells the shop to collect the cash, and never calls a cash order confirmed as paid", () => {
    const mail = newOrderNotice(order);
    const text = words(mail.html);
    expect(mail.subject).toBe("🚨 NEW ORDER IBD-QK418 - Action Required");
    expect(text).toContain("Cash on delivery: collect Rs. 1,920.");
    expect(text).toContain("Total to collect Rs. 1,920");
    expect(text).toContain("once the cash is collected");
    expect(text).not.toContain("✓ CONFIRMED");
  });

  it.each([
    ["BANK_TRANSFER", "Bank transfer of Rs. 1,920, verified."],
    ["XPAY_ONLINE", "Paid online: Rs. 1,920."],
  ])("asks for no money on a %s order", (paymentMethod, line) => {
    const text = words(newOrderNotice({ ...order, paymentMethod }).html);
    expect(text).toContain(line);
    expect(text).not.toMatch(/collect/i);
  });

  it("shows the discount and delivery, the packer's gift message, and opens the order", () => {
    const mail = newOrderNotice(order);
    const text = words(mail.html);
    expect(text).toContain("Discount −Rs. 100");
    expect(text).toContain("Delivery Rs. 700");
    expect(text).toContain("SKU: tape-red");
    expect(text).toContain("Message: “Sana");
    expect(hrefs(mail.html)).toContain(`${site}/admin/orders?order=ord1`);
    expect(hrefs(mail.html)).toContain("tel:+923001234567");
  });
});

describe("manual order notice", () => {
  const manual = {
    ...order,
    channel: "IN_STORE",
    staffName: "Bilal",
    discountReason: "Regular customer",
    paymentMethod: "BANK_TRANSFER",
  };

  it("names the channel, the person who entered it and the reason for the discount", () => {
    const mail = manualOrderNotice(manual);
    const text = words(mail.html);
    expect(mail.subject).toBe("📋 NEW MANUAL ORDER IBD-QK418 - via IN_STORE");
    expect(text).toContain("Manual order via In store");
    expect(text).toContain("Entered by Bilal");
    expect(text).toContain("Discount reason Regular customer");
    expect(text).toContain("Gift wrap +Rs. 200");
  });

  it("asks for proof only while a transfer has not arrived", () => {
    expect(words(manualOrderNotice(manual).html)).toContain("verify the payment once proof");
    expect(words(manualOrderNotice({ ...manual, paymentReceived: true }).html)).toContain(
      "no verification needed",
    );
  });

  it("says so when the customer gave no email", () => {
    expect(words(manualOrderNotice({ ...manual, customerEmail: "" }).html)).toContain(
      "No email provided",
    );
  });
});

describe("the other notices", () => {
  const receipt = (isPdf: boolean) =>
    paymentReceiptNotice(
      { id: "o", orderNumber: "long", displayNumber: "IBD-QK418", total: 1920 as never },
      { url: "https://res.example.test/r?sig=a&exp=1", isPdf },
      { customerName: nasty, customerEmail: "sana@example.test", accountUsed: "easypaisa" },
    );

  it("shows a picture receipt and links it; a PDF is only linked", () => {
    expect(receipt(false).html).toContain('alt="Payment receipt"');
    expect(receipt(true).html).not.toContain('alt="Payment receipt"');
    for (const isPdf of [true, false]) {
      expect(hrefs(receipt(isPdf).html)).toContain("https://res.example.test/r?sig=a&exp=1");
      expect(hrefs(receipt(isPdf).html)).toContain(`${site}/admin/payment-verification`);
    }
    expect(words(receipt(false).html)).toContain("Account Easypaisa");
  });

  it("opens the held order from a mismatch alert", () => {
    const mail = amountMismatchNotice({
      orderId: "ord1",
      orderNumber: "long",
      displayNumber: "IBD-QK418",
      reference: "ref-1",
      paymentIntentId: null,
      reportedAmount: 10,
      expectedAmount: "1920.00",
      currency: "PKR",
    });
    expect(hrefs(mail.html)).toContain(`${site}/admin/orders?order=ord1`);
    expect(words(mail.html)).toContain("Gateway reported 10 PKR");
    expect(words(mail.html)).toContain("PaymentIntent unknown");
  });

  it("escapes what a stranger typed into the bulk order form, and into an alert", () => {
    const mail = inquiryNotice({
      id: "i1",
      type: "BULK_ORDER",
      name: nasty,
      phone: "923001234567",
      message: nasty,
    });
    const alert = opsAlertHtml({
      title: nasty,
      metric: "xpay.test",
      details: [nasty],
      quietMinutes: 30,
    });
    for (const page of [mail.html, alert]) expect(page).not.toContain("<script>");
    expect(hrefs(mail.html)).toContain("https://wa.me/923001234567");
  });
});

describe("every internal email", () => {
  it("has the short internal footer, no style block and stays under Gmail's cut", () => {
    for (const sample of staffPreviewSamples()) {
      expect(sample.html).toContain("internal email");
      expect(sample.html).not.toContain("Chat on WhatsApp");
      expect(sample.html).not.toContain("Visit or call us");
      expect(sample.html).not.toMatch(/<style/i);
      expect(Buffer.byteLength(sample.html)).toBeLessThan(100_000);
    }
  });
});
