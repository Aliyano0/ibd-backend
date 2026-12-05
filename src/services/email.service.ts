/**
 * Email Service
 * The shop's emails, sent through Brevo (spec 062)
 */

import logger from "@utils/logger.js";
import { sendBrevoEmail } from "./email/brevo-client.js";
import { plainText } from "./email/plain-text.js";
import { abandonedCartEmail, type SavedCartEmailData } from "./email/templates/abandoned-cart.js";
import { cardPaymentExpiredEmail } from "./email/templates/card-payment-expired.js";
import {
  cardPaymentFailedEmail,
  type XPayNotifyOrder,
} from "./email/templates/card-payment-failed.js";
import { orderDeliveredEmail } from "./email/templates/order-delivered.js";
import { orderReceiptEmail, type OrderReceiptData } from "./email/templates/order-receipt.js";
import { orderShippedEmail, type ShipmentEmailDetails } from "./email/templates/order-shipped.js";
import { passwordResetEmail } from "./email/templates/password-reset.js";
import { paymentApprovedEmail } from "./email/templates/payment-approved.js";
import { paymentRejectedEmail } from "./email/templates/payment-rejected.js";
import { pendingVerificationEmail } from "./email/templates/pending-verification.js";
import { reviewInviteEmail } from "./email/templates/review-invite.js";
import {
  amountMismatchNotice,
  type AmountMismatchDetails,
} from "./email/templates/staff-amount-mismatch.js";
import { inquiryNotice, type InquiryNotificationData } from "./email/templates/staff-inquiry.js";
import {
  manualOrderNotice,
  newOrderNotice,
  type ManualOrderNoticeData,
} from "./email/templates/staff-order.js";
import { paymentReceiptNotice } from "./email/templates/staff-payment-receipt.js";
import type {
  BankTransferEmailOrder,
  GiftWrapLine,
  RenderedEmail,
} from "./email/templates/shared.js";
import { verificationEmail } from "./email/templates/verification.js";
import { welcomeEmail } from "./email/templates/welcome.js";
import { prisma } from "@config/database.js";
import type { EmailType } from "@prisma/client";
import { getSignedReceiptUrl } from "./receipt-url.service.js";

export type {
  GiftWrapLine,
  InquiryNotificationData,
  OrderReceiptData,
  ShipmentEmailDetails,
  XPayNotifyOrder,
};
export {
  pendingVerificationMessage,
  pendingVerificationNextSteps,
} from "./email/templates/pending-verification.js";

// Email configuration from environment variables
const EMAIL_REPLY_TO = process.env.EMAIL_REPLY_TO ?? "info@iqbalbookdepot.com";
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || "iqbalbookdepot06@gmail.com";

/**
 * Send one email and record it in `EmailLog`. Never throws: a failed email must not fail what caused it.
 */
const deliver = async (
  to: string,
  subject: string,
  html: string,
  emailType: EmailType,
  userId?: string,
  replyTo?: string,
): Promise<void> => {
  const outcome = await sendBrevoEmail({
    to,
    subject,
    html,
    text: plainText(html),
    tag: emailType,
    replyTo,
  });

  try {
    await prisma.emailLog.create({
      data: {
        userId: userId || null,
        email: to,
        emailType: emailType,
        subject: subject,
        messageId: outcome.sent ? outcome.messageId : null,
        status: outcome.sent ? "SENT" : "FAILED",
        errorMessage: outcome.sent
          ? null
          : [outcome.reason, outcome.detail].filter(Boolean).join(": "),
      },
    });
  } catch (logError) {
    // Don't fail if logging fails
    logger.error("Failed to log email to database:", logError);
  }
};

/** An email to a customer: their reply reaches the shop (`EMAIL_REPLY_TO`; set it empty for no reply address) */
const sendEmail = (
  to: string,
  subject: string,
  html: string,
  emailType: EmailType,
  userId?: string,
): Promise<void> => deliver(to, subject, html, emailType, userId, EMAIL_REPLY_TO || undefined);

/** A notice to the shop, built from its template */
const sendStaffRendered = (email: RenderedEmail, emailType: EmailType): Promise<void> =>
  sendStaffEmail(ADMIN_EMAIL, email.subject, email.html, emailType);

/** A customer email built from its template */
const sendRendered = (
  to: string,
  email: RenderedEmail,
  emailType: EmailType,
  userId?: string,
): Promise<void> => sendEmail(to, email.subject, email.html, emailType, userId);

/** An email to the shop's own people: no reply address */
const sendStaffEmail = (
  to: string,
  subject: string,
  html: string,
  emailType: EmailType,
  userId?: string,
): Promise<void> => deliver(to, subject, html, emailType, userId);

/**
 * Send verification email
 */
export const sendVerificationEmail = async (
  email: string,
  token: string,
  userId?: string,
): Promise<void> => {
  await sendRendered(email, verificationEmail(token), "VERIFICATION", userId);
};

/**
 * Send password reset email
 */
export const sendPasswordResetEmail = async (
  email: string,
  token: string,
  userId?: string,
): Promise<void> => {
  await sendRendered(email, passwordResetEmail(token), "PASSWORD_RESET", userId);
};

/**
 * Send welcome email (after email verification)
 */
export const sendWelcomeEmail = async (
  email: string,
  fullName: string,
  userId?: string,
): Promise<void> => {
  await sendRendered(email, welcomeEmail(fullName), "WELCOME", userId);
};

/**
 * Send admin order notification email
 */
/**
 * Spec 041 §12.7 (D5) — daily money-reconciliation digest to ops.
 *
 * `emailType` is an existing coarse value: `EmailType` has no ops-report member,
 * and the codebase already reuses these labels for adjacent admin mail. If exact
 * email analytics ever matter, add a dedicated `XPAY_RECONCILE_REPORT` enum value
 * alongside the next migration.
 */
export const sendXPayReconcileReportEmail = async (
  recipient: string,
  subject: string,
  html: string,
): Promise<void> => {
  await sendStaffEmail(recipient, subject, html, "PAYMENT_PENDING_VERIFICATION");
};

/**
 * The generic **internal ops** sender (spec 041 §13 alerting).
 *
 * An alias, not a second implementation: `sendXPayReconcileReportEmail` is already the
 * internal-mail entry point — it goes through `sendStaffEmail`
 * and uses the coarse `PAYMENT_PENDING_VERIFICATION` type whose rationale is
 * documented above. A copy would just be a second place for that rationale to drift,
 * and the alias keeps a breaker alert from reading as a "reconcile report" at its call
 * site.
 */
export const sendOpsAlertEmail = sendXPayReconcileReportEmail;

export const sendAdminOrderNotification = async (orderData: OrderReceiptData): Promise<void> => {
  await sendStaffRendered(newOrderNotice(orderData), "ORDER_CONFIRMATION");
};

/**
 * Spec 054 §4.5: dedicated new-order notice for manual (staff-entered) orders.
 * Always says "manual" and includes the channel. Leaves web templates untouched.
 */
export const sendManualOrderAdminNotification = async (
  orderData: ManualOrderNoticeData,
): Promise<void> => {
  await sendStaffRendered(manualOrderNotice(orderData), "ORDER_CONFIRMATION");
};

/**
 * Send order receipt email
 */
export const sendOrderReceiptEmail = async (
  email: string,
  orderData: OrderReceiptData,
): Promise<void> => {
  await sendRendered(email, orderReceiptEmail(orderData), "ORDER_CONFIRMATION", orderData.userId);
};

export const sendOrderPendingVerificationEmail = async (
  order: BankTransferEmailOrder,
  _payment: { accountUsed: string | null } | null,
  ctx: {
    customerEmail: string;
    customerName: string;
    accountUsed: string | null;
    /** False for a manual order with no receipt (spec 054 §4.5); defaults to the web wording. */
    receiptExpected?: boolean;
  },
): Promise<void> => {
  await sendRendered(
    ctx.customerEmail,
    pendingVerificationEmail(order, ctx),
    "PAYMENT_PENDING_VERIFICATION",
    order.userId ?? undefined,
  );
};

/**
 * 2. Admin receipt notification — sent when a bank transfer order is placed or a
 * rejected payment is re-uploaded. Embeds a signed receipt URL (24h TTL).
 */
export const sendAdminPaymentReceiptEmail = async (
  order: BankTransferEmailOrder,
  payment: { receiptPublicId: string | null } | null,
  ctx: { customerName: string; customerEmail: string; accountUsed: string | null },
): Promise<void> => {
  if (!payment?.receiptPublicId) {
    logger.warn("Admin receipt email skipped — no receipt on payment", { orderId: order.id });
    return;
  }

  // PDFs are delivered as raw downloads; images render inline
  const isPdf = payment.receiptPublicId.toLowerCase().endsWith(".pdf");
  const receiptUrl = getSignedReceiptUrl(
    payment.receiptPublicId,
    isPdf ? "raw" : "image",
    24 * 60 * 60,
  );
  await sendStaffRendered(
    paymentReceiptNotice(order, { url: receiptUrl, isPdf }, ctx),
    "PAYMENT_PENDING_VERIFICATION",
  );
};

/**
 * 3. Payment approved — sent when admin verifies a bank transfer payment
 */
/**
 * 3. Payment approved — sent when admin verifies a bank transfer payment.
 * This is the FULL order confirmation for bank transfer orders (equivalent to the
 * COD checkout confirmation) — the checkout-time confirmation is intentionally
 * withheld until payment is verified.
 */
export const sendPaymentApprovedEmail = async (
  order: BankTransferEmailOrder & {
    subtotal?: number;
    shippingCost?: number;
    shippingAddress?:
      | {
          fullName?: string;
          addressLine1?: string;
          addressLine2?: string | null;
          city?: string;
          postalCode?: string;
        }
      | string
      | null;
  },
  ctx: { customerEmail: string; customerName: string },
): Promise<void> => {
  await sendRendered(
    ctx.customerEmail,
    paymentApprovedEmail(order, ctx),
    "PAYMENT_APPROVED",
    order.userId ?? undefined,
  );
};

/**
 * 4. Payment rejected — sent when admin rejects a bank transfer payment.
 * Includes the rejection reason and a re-upload link. Manual orders have no customer receipt
 * upload (spec 054 §4.4), so `allowReceiptUpload: false` drops that link and the "upload" step.
 */
export const sendPaymentRejectedEmail = async (
  order: BankTransferEmailOrder,
  payment: { rejectedReason: string | null } | null,
  ctx: { customerEmail: string; customerName: string; allowReceiptUpload?: boolean },
): Promise<void> => {
  await sendRendered(
    ctx.customerEmail,
    paymentRejectedEmail(order, payment?.rejectedReason, ctx),
    "PAYMENT_REJECTED",
    order.userId ?? undefined,
  );
};

/**
 * 6. Order delivered — sent when an admin marks an order as DELIVERED.
 * Follows the same responsive layout as the other bank-transfer emails.
 */
export const sendOrderDeliveredEmail = async (
  order: BankTransferEmailOrder & {
    shippingAddress?:
      | {
          fullName?: string;
          addressLine1?: string;
          addressLine2?: string | null;
          city?: string;
          postalCode?: string;
        }
      | string
      | null;
    trackingNumber?: string | null;
    /** Spec 055 §6 — courier name and optional https link on the delivery email. */
    courierName?: string | null;
    trackingUrl?: string | null;
  },
  ctx: { customerEmail: string; customerName: string },
): Promise<void> => {
  await sendRendered(
    ctx.customerEmail,
    orderDeliveredEmail(order, ctx),
    "ORDER_DELIVERED",
    order.userId ?? undefined,
  );
};

export const sendOrderShippedEmail = async (
  order: BankTransferEmailOrder,
  shipment: ShipmentEmailDetails,
  ctx: { customerEmail: string; customerName: string },
): Promise<void> => {
  await sendRendered(
    ctx.customerEmail,
    orderShippedEmail(order, shipment, ctx),
    "ORDER_SHIPPED",
    order.userId ?? undefined,
  );
};

/**
 * Spec 056 §5 — one private review link per delivered order. Customer-facing copy deliberately says
 * nothing about moderation: reviews are checked internally before they appear publicly.
 * The token is in the URL so it never enters a request body/log; sendEmail still escapes all values.
 */
export const sendReviewInviteEmail = async (args: {
  to: string;
  firstName: string;
  products: string[];
  token: string;
  expiresAt: Date;
}): Promise<void> => {
  await sendRendered(args.to, reviewInviteEmail(args), "REVIEW_INVITE");
};

/**
 * 5. Abandoned cart recovery — sent a few hours after a saved checkout is left behind, or when the shopper asks
 * for the link.
 */
export const sendAbandonedCartEmail = async (
  to: string,
  data: SavedCartEmailData,
): Promise<void> => {
  await sendRendered(to, abandonedCartEmail(data), "ABANDONED_CART");
};

// ═══════════════════════════════════════════════════════════════
// Spec 041 §10 — XPay customer + ops notifications
// ═══════════════════════════════════════════════════════════════

/**
 * Spec 041 §10 — "Payment failed — try again or choose another method".
 *
 * Sent only on a **terminal** decline (a verified webhook failure). That qualifier
 * is doing real work: §12.4's D1 taxonomy says an indeterminate outcome may still
 * be a paid order, and an email is the least retractable way to tell a customer
 * their payment failed — the frontend refuses to show `failed` in that case for
 * exactly the same reason (frontend §8.1).
 *
 * The failure reason is deliberately **not** the gateway's text: §12.3 #5 makes our
 * curated wording the only source of customer-facing copy, and
 * `Payment.xpayFailureMessage` holds provider strings (statuses, transaction
 * details) that exist for support, not for the customer.
 */
export const sendXPayPaymentFailedEmail = async (
  order: XPayNotifyOrder,
  ctx: { customerEmail: string; customerName: string },
): Promise<void> => {
  await sendRendered(
    ctx.customerEmail,
    cardPaymentFailedEmail(order, ctx),
    "PAYMENT_FAILED",
    order.userId ?? undefined,
  );
};

/**
 * Spec 041 §10 — the abandoned-order notification.
 *
 * ⚠️ **Copy deviation, deliberate — flagged for product in `041-Progress.md`.**
 * §10 words this as *"Your order is still waiting — complete payment"*, but the
 * sweep that triggers it (`sweepAbandonedOrders`) **cancels the order and releases
 * its stock**, and §9.3 rejects a new intent for a `CANCELLED` order — so "still
 * waiting" would send the customer to a retry the backend refuses. The copy below
 * states what actually happened and points back at the catalogue, where the same
 * items can be ordered again.
 */
export const sendXPayPaymentExpiredEmail = async (
  order: XPayNotifyOrder,
  ctx: { customerEmail: string; customerName: string },
): Promise<void> => {
  await sendRendered(
    ctx.customerEmail,
    cardPaymentExpiredEmail(order, ctx),
    "PAYMENT_EXPIRED",
    order.userId ?? undefined,
  );
};

/**
 * Spec 041 §10 / §12.4 (A2) — amount-mismatch alert to ops.
 *
 * This is the "money moved but we refuse to fulfil" case: the customer was charged
 * an amount we cannot match against what we sent, so the order is held for review
 * and **never restocked** — restocking would oversell a unit we no longer hold, and
 * we would still owe the money back.
 *
 * Nothing else warns a human. Every other guard in this feature answers the
 * customer, not ops, so without this email a mismatched payment waits for someone to
 * notice a review flag — which is why §12.5 requires the alert to carry the same
 * reference the customer is shown, so both sides are looking at one identifier.
 *
 * `emailType` follows the D5 precedent (`sendXPayReconcileReportEmail`): `EmailType`
 * has no ops-alert member, and the codebase already reuses these labels for adjacent
 * admin mail. A dedicated value belongs in the migration that adds
 * `PAYMENT_REFUNDED` (Phase 2), alongside `XPAY_RECONCILE_REPORT`.
 */
export const sendXPayAmountMismatchAlertEmail = async (
  details: AmountMismatchDetails,
): Promise<void> => {
  await sendStaffRendered(amountMismatchNotice(details), "PAYMENT_PENDING_VERIFICATION");
};

/**
 * Tell the shop owner a customer submitted the bulk-order / school-list form.
 * The phone number is stored as international digits, so it doubles as a WhatsApp deep link.
 * Never throws: `sendEmail` logs and swallows delivery errors, and the inquiry is already saved.
 */
export const sendAdminInquiryNotification = async (
  inquiry: InquiryNotificationData,
): Promise<void> => {
  await sendStaffRendered(inquiryNotice(inquiry), "INQUIRY_NOTIFICATION");
};
