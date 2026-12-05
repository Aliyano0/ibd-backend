/** Every email, filled with made-up data, for `npm run email:preview` and the layout tests. */

import { abandonedCartEmail } from "../src/services/email/templates/abandoned-cart.js";
import { cardPaymentExpiredEmail } from "../src/services/email/templates/card-payment-expired.js";
import { cardPaymentFailedEmail } from "../src/services/email/templates/card-payment-failed.js";
import { orderDeliveredEmail } from "../src/services/email/templates/order-delivered.js";
import { orderReceiptEmail } from "../src/services/email/templates/order-receipt.js";
import { orderShippedEmail } from "../src/services/email/templates/order-shipped.js";
import { passwordResetEmail } from "../src/services/email/templates/password-reset.js";
import { paymentApprovedEmail } from "../src/services/email/templates/payment-approved.js";
import { paymentRejectedEmail } from "../src/services/email/templates/payment-rejected.js";
import { pendingVerificationEmail } from "../src/services/email/templates/pending-verification.js";
import { reviewInviteEmail } from "../src/services/email/templates/review-invite.js";
import type { RenderedEmail } from "../src/services/email/templates/shared.js";
import { amountMismatchNotice } from "../src/services/email/templates/staff-amount-mismatch.js";
import { inquiryNotice } from "../src/services/email/templates/staff-inquiry.js";
import { manualOrderNotice, newOrderNotice } from "../src/services/email/templates/staff-order.js";
import { paymentReceiptNotice } from "../src/services/email/templates/staff-payment-receipt.js";
import { opsAlertHtml, reportEmailHtml } from "../src/services/email/templates/staff-report.js";
import { verificationEmail } from "../src/services/email/templates/verification.js";
import { welcomeEmail } from "../src/services/email/templates/welcome.js";

const items = [
  {
    productName: "Hot Glue Sticks (Pack of 60 sticks)",
    variantName: null,
    quantity: 1,
    unitPrice: 2100,
    totalPrice: 2100,
    giftWrap: { fee: 200, message: "Happy birthday, Ayesha!\nFrom Sana" },
  },
  {
    productName: "Osaka Tape",
    variantName: "Osaka Tape - Red",
    quantity: 3,
    unitPrice: 120,
    totalPrice: 360,
  },
  {
    productName: "Back to School Kit",
    variantName: "Register 200 pages × 2, Blue pen × 4, Eraser × 2",
    quantity: 1,
    unitPrice: 1450,
    totalPrice: 1450,
  },
];

const address = {
  fullName: "Sana Ahmed",
  phoneNumber: "+923001234567",
  addressLine1: "House 1, Test Street, Landhi",
  city: "Karachi",
  postalCode: "75600",
  country: "Pakistan",
};

const order = {
  id: "sample",
  orderNumber: "sample-reference",
  displayNumber: "IBD-QK418",
  subtotal: 3910,
  discountAmount: 200,
  promoCodeId: "sample",
  shippingCost: 400,
  giftWrapTotal: 200,
  total: 4310 as never,
  userId: null,
  items,
};

const who = { customerEmail: "sana@example.com", customerName: "Sana Ahmed" };
const shipment = {
  courierName: "TCS",
  trackingNumber: "779412345678",
  trackingUrl: "https://example.com/track/779412345678",
};

const sample = (name: string, title: string, email: RenderedEmail) => ({
  name,
  title: `${title} — subject: ${email.subject}`,
  html: email.html,
});

export const previewSamples = () => [
  sample(
    "order-confirmation",
    "Order confirmation",
    orderReceiptEmail({
      ...order,
      orderId: order.id,
      orderDate: "December 5, 2026 at 02:34 PM",
      customerName: who.customerName,
      customerEmail: who.customerEmail,
      userId: "",
      items: items.map((item, i) => ({
        ...item,
        name: item.productName,
        sku: `SKU-${i + 1}`,
      })),
      discountLabel: "Promo code",
      total: 4310,
      paymentMethod: "COD",
      shippingAddress: address,
    }),
  ),
  sample("verification", "Confirm email address", verificationEmail("sample-token")),
  sample("welcome", "Welcome", welcomeEmail(who.customerName)),
  sample("password-reset", "Password reset", passwordResetEmail("sample-token")),
  sample(
    "payment-pending",
    "Bank transfer: checking the payment",
    pendingVerificationEmail(order, { ...who, accountUsed: "easypaisa" }),
  ),
  sample(
    "payment-approved",
    "Bank transfer: verified",
    paymentApprovedEmail({ ...order, shippingAddress: address }, who),
  ),
  sample(
    "payment-rejected",
    "Bank transfer: rejected (website order)",
    paymentRejectedEmail(order, "The amount does not match the order total.", who),
  ),
  sample(
    "payment-rejected-manual",
    "Bank transfer: rejected (order taken by the shop)",
    paymentRejectedEmail(order, null, { ...who, allowReceiptUpload: false }),
  ),
  sample("order-shipped", "Shipped", orderShippedEmail(order, shipment, who)),
  sample(
    "order-delivered",
    "Delivered",
    orderDeliveredEmail({ ...order, ...shipment, shippingAddress: address }, who),
  ),
  sample(
    "review-invite",
    "Review invite",
    reviewInviteEmail({
      firstName: "Sana",
      products: items.map((item) => item.productName),
      token: "sample-token",
      expiresAt: new Date("2026-12-19T12:00:00Z"),
    }),
  ),
  sample(
    "saved-checkout",
    "Saved checkout reminder",
    abandonedCartEmail({
      customerName: who.customerName,
      resumeToken: "sample-token",
      items: [{ name: "Osaka Tape - Red", quantity: 3, price: 120 }],
      subtotal: 360,
      shippingCost: 400,
      total: 760,
      expiresAt: new Date("2026-12-08T09:30:00Z"),
    }),
  ),
  sample("online-payment-failed", "Online payment failed", cardPaymentFailedEmail(order, who)),
  sample(
    "online-payment-expired",
    "Online payment not completed",
    cardPaymentExpiredEmail(order, who),
  ),
];

const staffOrder = {
  ...order,
  orderId: "sample",
  orderDate: "December 5, 2026 at 02:34 PM",
  customerName: who.customerName,
  customerEmail: who.customerEmail,
  userId: "",
  items: items.map((item, i) => ({ ...item, name: item.productName, sku: `SKU-${i + 1}` })),
  discountLabel: "Promo code",
  total: 4310,
  paymentMethod: "COD",
  shippingAddress: address,
};

/** The shop's own emails */
export const staffPreviewSamples = () => [
  sample("staff-new-order", "To you: new website order", newOrderNotice(staffOrder)),
  sample(
    "staff-manual-order",
    "To you: new manual order",
    manualOrderNotice({
      ...staffOrder,
      paymentMethod: "BANK_TRANSFER",
      channel: "WHATSAPP",
      staffName: "Bilal",
      discountReason: "Regular customer",
    }),
  ),
  sample(
    "staff-payment-receipt",
    "To you: payment receipt to check",
    paymentReceiptNotice(
      order,
      { url: "https://iqbalbookdepot.com/ibd-logo-main.png", isPdf: false },
      { ...who, accountUsed: "easypaisa" },
    ),
  ),
  sample(
    "staff-inquiry",
    "To you: bulk order request",
    inquiryNotice({
      id: "sample-inquiry",
      type: "BULK_ORDER",
      name: "Ahmed Khan",
      phone: "923001234567",
      email: "ahmed@example.com",
      message: "We need 50 reams of A4 paper.\nDelivery next week if possible.",
      quantity: "50 reams",
      deliveryArea: "Landhi",
      source: "bulk-order page",
    }),
  ),
  sample(
    "staff-amount-mismatch",
    "To you: online payment amount mismatch",
    amountMismatchNotice({
      orderId: "sample",
      orderNumber: "sample-reference",
      displayNumber: "IBD-QK418",
      reference: "req-7f3a",
      paymentIntentId: "pi_sample",
      reportedAmount: "100.00",
      expectedAmount: "4310.00",
      currency: "PKR",
    }),
  ),
  {
    name: "staff-ops-alert",
    title: "To you: system alert",
    html: opsAlertHtml({
      title: "Payment webhook rejected: bad signature",
      metric: "xpay.webhook.invalid_signature",
      details: ["One request in the last minute", "Nothing was applied"],
      quietMinutes: 30,
    }),
  },
  {
    name: "staff-report",
    title: "To you: daily report (payment reconciliation and monitoring digest use this layout)",
    html: reportEmailHtml({
      title: "Daily report",
      heading: "Online payment reconciliation",
      intro: "Generated 5 December 2026 at 3:00 am (Karachi time).",
      attention: "Needs review: AMOUNT_MISMATCH — refund owed",
      sections: [
        {
          title: "AMOUNT_MISMATCH — refund owed",
          state: "NEEDS REVIEW",
          tone: "attention",
          summary: "1 to review",
          rows: [{ label: "order=cmsample0001", detail: "sent=1649 charged=1650" }],
        },
        {
          title: "Dead-lettered webhook events",
          state: "clean",
          tone: "ok",
          summary: "0 — clean (every delivered event was applied)",
          rows: [],
        },
      ],
    }),
  },
];
