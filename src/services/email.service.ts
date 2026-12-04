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
import {
  ACCOUNT_LABELS,
  pendingVerificationEmail,
} from "./email/templates/pending-verification.js";
import { reviewInviteEmail } from "./email/templates/review-invite.js";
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

import { humanOrderNumber } from "@utils/order-number.js";

export type { OrderReceiptData, ShipmentEmailDetails, XPayNotifyOrder, GiftWrapLine };
export {
  pendingVerificationMessage,
  pendingVerificationNextSteps,
} from "./email/templates/pending-verification.js";

// Email configuration from environment variables
const EMAIL_REPLY_TO = process.env.EMAIL_REPLY_TO ?? "info@iqbalbookdepot.com";
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || "iqbalbookdepot06@gmail.com";
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:3000";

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

/** "Gift wrap +Rs. 200" and the printed message under an item — what the packer and the customer both see. */
export const giftWrapLineHtml = (wrap?: GiftWrapLine | null): string =>
  wrap
    ? `<div style="margin-top: 6px; font-size: 13px; color: #92400e; background-color: #fef3c7; padding: 4px 8px; border-radius: 4px; display: inline-block;">🎁 Gift wrap (+Rs. ${wrap.fee.toLocaleString("en-PK")})${wrap.message ? ` — message: &ldquo;${escapeHtml(wrap.message)}&rdquo;` : ""}</div>`
    : "";

/** Extra totals row for the gift-wrap amount (nothing when there is none). */
const giftWrapTotalRowHtml = (amount: number | undefined, styled: "bold" | "plain"): string =>
  amount && amount > 0
    ? `<tr><td>${styled === "bold" ? "<strong>Gift wrap:</strong>" : "Gift wrap:"}</td><td style="text-align: right;">${styled === "bold" ? `<strong>${formatCurrency(amount)}</strong>` : formatCurrency(amount)}</td></tr>`
    : "";

/**
 * Format address for email display
 */
const formatAddress = (address: OrderReceiptData["shippingAddress"]): string => {
  const parts = [
    address.fullName,
    address.phoneNumber,
    address.addressLine1,
    address.addressLine2,
    `${address.city}, ${address.postalCode}`,
    address.country,
  ];
  return parts.filter(Boolean).join("<br>");
};

/**
 * Format currency (PKR)
 */
const formatCurrency = (amount: number): string => {
  return `Rs. ${amount.toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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
  const adminOrderUrl = `${FRONTEND_URL}/admin/orders/${orderData.orderId}`;
  const totalItems = orderData.items.reduce((sum, item) => sum + item.quantity, 0);
  const customerType = orderData.userId ? "Registered Customer" : "Guest Order";

  // Generate items HTML for admin
  const itemsHtml = orderData.items
    .map((item) => {
      const variantInfo = item.variantName
        ? `<div style="margin-top: 4px; font-size: 13px; color: #666; font-weight: 500;">
              ${item.variantName}
            </div>`
        : "";

      const variantChips =
        item.variantAttributes && Object.keys(item.variantAttributes).length > 0
          ? `<div style="margin-top: 6px;">
              ${Object.entries(item.variantAttributes)
                .map(
                  ([key, value]) =>
                    `<span style="display: inline-block; font-size: 11px; color: #555; background-color: #f3f4f6; padding: 2px 8px; border-radius: 4px; margin-right: 4px; margin-top: 2px;">${key}: ${value}</span>`,
                )
                .join("")}
            </div>`
          : "";

      return `
    <tr>
      <td style="padding: 12px; border-bottom: 1px solid #eee;">
        <strong>${item.name}</strong>
        ${variantInfo}
        <span style="font-size: 12px; color: #666;">SKU: ${item.sku}</span>
        ${variantChips}
        ${giftWrapLineHtml(item.giftWrap)}
      </td>
      <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: center;">
        <strong style="font-size: 16px; color: #1a365d;">${item.quantity}</strong>
      </td>
      <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: right;">
        ${formatCurrency(item.unitPrice)}
      </td>
      <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: right;">
        <strong>${formatCurrency(item.totalPrice)}</strong>
      </td>
    </tr>
  `;
    })
    .join("");

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>New Order Received</title>
      <style>
        body {
          font-family: Arial, sans-serif;
          line-height: 1.6;
          color: #333;
          max-width: 700px;
          margin: 0 auto;
          padding: 20px;
        }
        .container {
          background-color: #f9f9f9;
          border-radius: 8px;
          padding: 30px;
          border: 1px solid #ddd;
        }
        .header {
          text-align: center;
          margin-bottom: 30px;
          padding: 20px;
          background: linear-gradient(135deg, #1a365d 0%, #2d3748 100%);
          border-radius: 8px;
          color: white;
        }
        .logo {
          font-size: 28px;
          font-weight: bold;
          margin-bottom: 10px;
        }
        .order-number {
          font-size: 24px;
          font-weight: bold;
          margin: 10px 0;
        }
        .alert-badge {
          display: inline-block;
          background-color: #ff6b6b;
          color: white;
          padding: 10px 20px;
          border-radius: 20px;
          font-weight: bold;
          font-size: 14px;
          animation: pulse 2s infinite;
        }
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.7; }
        }
        .content {
          background-color: white;
          padding: 25px;
          border-radius: 6px;
          margin-bottom: 20px;
        }
        .info-section {
          margin: 25px 0;
          padding: 20px;
          background-color: #f8f9fa;
          border-radius: 6px;
          border-left: 4px solid #1a365d;
        }
        .info-label {
          font-weight: bold;
          color: #1a365d;
          font-size: 16px;
          margin-bottom: 10px;
          text-transform: uppercase;
          letter-spacing: 0.5px;
        }
        .info-value {
          color: #333;
          font-size: 15px;
          line-height: 1.8;
        }
        table {
          width: 100%;
          border-collapse: collapse;
          margin: 20px 0;
        }
        th {
          background-color: #1a365d;
          color: white;
          padding: 14px;
          text-align: left;
          font-weight: bold;
        }
        .totals-table {
          width: 100%;
          max-width: 350px;
          margin-left: auto;
          margin-top: 20px;
          background-color: #f8f9fa;
          border-radius: 6px;
          overflow: hidden;
        }
        .totals-table td {
          padding: 12px 16px;
          border-bottom: 1px solid #ddd;
        }
        .total-row {
          font-size: 20px;
          font-weight: bold;
          color: white;
          background-color: #1a365d !important;
          border: none !important;
        }
        .button {
          display: inline-block;
          padding: 16px 40px;
          background-color: #1a365d;
          color: white !important;
          text-decoration: none;
          border-radius: 6px;
          font-weight: bold;
          text-align: center;
          margin: 20px 0;
          font-size: 16px;
          box-shadow: 0 4px 6px rgba(0,0,0,0.1);
        }
        .button:hover {
          background-color: #2d3748;
        }
        .urgent-note {
          background-color: #fff3cd;
          border: 2px solid #ffc107;
          padding: 20px;
          border-radius: 6px;
          margin: 20px 0;
          font-weight: bold;
        }
        .quick-summary {
          display: grid;
          grid-template-columns: repeat(2, 1fr);
          gap: 15px;
          margin: 20px 0;
          padding: 20px;
          background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
          border-radius: 8px;
          color: white;
        }
        .summary-item {
          text-align: center;
          padding: 15px;
          background-color: rgba(255, 255, 255, 0.15);
          border-radius: 6px;
          backdrop-filter: blur(10px);
        }
        .summary-label {
          font-size: 12px;
          opacity: 0.9;
          margin-bottom: 5px;
          text-transform: uppercase;
          letter-spacing: 1px;
        }
        .summary-value {
          font-size: 24px;
          font-weight: bold;
          margin-top: 5px;
        }
        .customer-type-badge {
          display: inline-block;
          padding: 6px 12px;
          border-radius: 20px;
          font-size: 12px;
          font-weight: bold;
          margin-top: 8px;
        }
        .badge-registered {
          background-color: #28a745;
          color: white;
        }
        .badge-guest {
          background-color: #6c757d;
          color: white;
        }
        .customer-section {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 20px;
          margin: 20px 0;
        }
        .customer-box {
          background-color: #e7f3ff;
          padding: 15px;
          border-radius: 6px;
          border-left: 4px solid #1a365d;
        }
        @media (max-width: 600px) {
          .customer-section {
            grid-template-columns: 1fr;
          }
        }
      </style>
    </head>
    <body>
      <div class="container">
        <div class="header">
          <div class="logo">🚨 NEW ORDER ALERT</div>
          <div class="alert-badge">ACTION REQUIRED</div>
          <div class="order-number">Order ${humanOrderNumber(orderData)}</div>
          <p style="margin: 5px 0; opacity: 0.9;">Received: ${orderData.orderDate}</p>
        </div>

        <div class="content">
          <div class="urgent-note">
            ⚡ <strong>New order received!</strong> Please review and confirm this order to begin processing and delivery.
          </div>

          <!-- Quick Summary -->
          <div class="quick-summary">
            <div class="summary-item">
              <div class="summary-label">Total Items</div>
              <div class="summary-value">${totalItems}</div>
            </div>
            <div class="summary-item">
              <div class="summary-label">Order Amount</div>
              <div class="summary-value">${formatCurrency(orderData.total)}</div>
            </div>
            <div class="summary-item">
              <div class="summary-label">Customer Phone</div>
              <div class="summary-value" style="font-size: 18px;">📞 ${orderData.shippingAddress.phoneNumber}</div>
            </div>
            <div class="summary-item">
              <div class="summary-label">Order Type</div>
              <div class="summary-value" style="font-size: 16px;">${customerType}</div>
            </div>
          </div>

          <!-- Customer Information -->
          <div class="info-section">
            <div class="info-label">👤 Customer Information</div>
            <span class="customer-type-badge ${orderData.userId ? "badge-registered" : "badge-guest"}">
              ${orderData.userId ? "✓ Registered Customer" : "👤 Guest Order"}
            </span>
            <div class="customer-section" style="margin-top: 15px;">
              <div class="customer-box">
                <strong>Name:</strong><br>${orderData.customerName}
              </div>
              <div class="customer-box">
                <strong>Email:</strong><br><a href="mailto:${orderData.customerEmail}" style="color: #1a365d;">${orderData.customerEmail}</a>
              </div>
            </div>
            <div class="customer-box" style="margin-top: 10px;">
              <strong>📱 Phone (Call for confirmation):</strong><br>
              <a href="tel:${orderData.shippingAddress.phoneNumber}" style="color: #1a365d; font-size: 18px; font-weight: bold;">${orderData.shippingAddress.phoneNumber}</a>
            </div>
            ${
              orderData.userId
                ? `<div class="customer-box" style="margin-top: 10px; background-color: #d4edda;">
              <strong>Customer ID:</strong><br>${orderData.userId}
            </div>`
                : ""
            }
          </div>

          <!-- Payment Information -->
          <div class="info-section">
            <div class="info-label">💳 Payment Details</div>
            <div class="info-value">
              <strong>Payment Method:</strong> ${orderData.paymentMethod}<br>
              <strong>Payment Status:</strong> <span style="color: ${orderData.paymentMethod === "Cash on Delivery" ? "#ffc107" : "#28a745"}; font-weight: bold;">
                ${orderData.paymentMethod === "Cash on Delivery" ? "💰 COLLECT ON DELIVERY" : "✓ CONFIRMED"}
              </span>
            </div>
          </div>

          <!-- Stock Alert -->
          <div class="info-section" style="background-color: #fff3cd; border-left: 4px solid #ffc107;">
            <div class="info-label" style="color: #856404;">⚠️ Stock Check Required</div>
            <div class="info-value" style="color: #856404;">
              Please verify stock availability for all items before confirming this order. Check inventory levels and notify customer immediately if any items are unavailable.
            </div>
          </div>

          <!-- Order Items -->
          <div class="info-section" style="background-color: white; border: 2px solid #1a365d;">
            <div class="info-label">📦 Items to Prepare & Deliver</div>
            <table>
              <thead>
                <tr>
                  <th>Product Details</th>
                  <th style="text-align: center; width: 100px;">Qty</th>
                  <th style="text-align: right; width: 120px;">Unit Price</th>
                  <th style="text-align: right; width: 120px;">Total</th>
                </tr>
              </thead>
              <tbody>
                ${itemsHtml}
              </tbody>
            </table>

            <!-- Order Totals -->
            <table class="totals-table">
              <tr>
                <td><strong>Subtotal:</strong></td>
                <td style="text-align: right;"><strong>${formatCurrency(orderData.subtotal)}</strong></td>
              </tr>
              <tr>
                <td><strong>Shipping:</strong></td>
                <td style="text-align: right;"><strong>${
                  // Was hard-coded "FREE" while the total below came from the same row
                  // and did include delivery: a receipt that said Free and then added
                  // Rs. 200. Delivery is threshold-dependent (order.service.ts applies
                  // conditionalCost below freeShippingThreshold), so the only honest
                  // value is the stored one. Absent -> print nothing rather than invent
                  // a zero, which would be a claim we cannot support.
                  orderData.shippingCost === undefined
                    ? ""
                    : orderData.shippingCost > 0
                      ? formatCurrency(orderData.shippingCost)
                      : "FREE"
                }</strong></td>
              </tr>
              ${giftWrapTotalRowHtml(orderData.giftWrapTotal, "bold")}
              <tr class="total-row">
                <td>TOTAL TO COLLECT:</td>
                <td style="text-align: right;">${formatCurrency(orderData.total)}</td>
              </tr>
            </table>
          </div>

          <!-- Shipping Address -->
          <div class="info-section" style="background-color: #e7f3ff;">
            <div class="info-label">📍 Delivery Address</div>
            <div class="info-value" style="font-size: 16px; line-height: 2;">
              ${formatAddress(orderData.shippingAddress)}
            </div>
          </div>

          <!-- Action Required -->
          <div style="text-align: center; margin: 30px 0;">
            <a href="${adminOrderUrl}" class="button">📋 View & Manage Order ${humanOrderNumber(orderData)}</a>
            <p style="font-size: 12px; color: #666; margin-top: 10px;">
              Direct link to this order in admin panel
            </p>
          </div>

          <div style="background-color: #d4edda; border-left: 4px solid #28a745; padding: 15px; border-radius: 4px; margin-top: 20px;">
            <strong>✅ Next Steps:</strong><br>
            1. <strong>Verify stock availability</strong> for all items<br>
            2. <strong>Call customer</strong> at ${orderData.shippingAddress.phoneNumber} to confirm order<br>
            3. <strong>Confirm the order</strong> in the admin panel<br>
            4. <strong>Prepare items</strong> for delivery<br>
            5. <strong>Update order status</strong> when shipped<br>
            6. <strong>Mark as delivered</strong> once completed and payment collected
          </div>
        </div>

        <div style="text-align: center; font-size: 12px; color: #666; margin-top: 20px; padding-top: 20px; border-top: 1px solid #ddd;">
          <p>© ${new Date().getFullYear()} Iqbal Book Depot - Admin Order Notification</p>
          <p>This email was sent to: ${ADMIN_EMAIL}</p>
        </div>
      </div>
    </body>
    </html>
  `;

  await sendStaffEmail(
    ADMIN_EMAIL,
    `🚨 NEW ORDER ${humanOrderNumber(orderData)} - Action Required`,
    html,
    "ORDER_CONFIRMATION",
    undefined, // No userId for admin notifications
  );
};

/**
 * Spec 054 §4.5: dedicated new-order notice for manual (staff-entered) orders.
 * Always says "manual" and includes the channel. Leaves web templates untouched.
 */
export const sendManualOrderAdminNotification = async (
  orderData: OrderReceiptData & {
    source?: string;
    channel?: string | null;
    staffId?: string | null;
    /** Spec 054 §4.4: a received manual transfer is already PAID, so there is nothing to verify. */
    paymentReceived?: boolean;
  },
): Promise<void> => {
  const adminOrderUrl = `${FRONTEND_URL}/admin/orders/${orderData.orderId}`;
  const channelLabel = orderData.channel ? `via ${orderData.channel}` : "";
  const isBankTransfer = orderData.paymentMethod === "BANK_TRANSFER";
  const paymentNote = isBankTransfer
    ? `<br><strong>Bank transfer:</strong> ${
        orderData.paymentReceived
          ? "already marked received — no verification needed"
          : "verify payment once proof is received"
      }.`
    : "";

  const itemsHtml = orderData.items
    .map((item) => {
      const variantInfo = item.variantName
        ? `<div style="margin-top: 4px; font-size: 13px; color: #666; font-weight: 500;">
              ${item.variantName}
            </div>`
        : "";

      const variantChips =
        item.variantAttributes && Object.keys(item.variantAttributes).length > 0
          ? `<div style="margin-top: 6px;">
              ${Object.entries(item.variantAttributes)
                .map(
                  ([key, value]) =>
                    `<span style="display: inline-block; font-size: 11px; color: #555; background-color: #f3f4f6; padding: 2px 8px; border-radius: 4px; margin-right: 4px; margin-top: 2px;">${key}: ${value}</span>`,
                )
                .join("")}
            </div>`
          : "";

      return `
    <tr>
      <td style="padding: 12px; border-bottom: 1px solid #eee;">
        <strong>${item.name}</strong>
        ${variantInfo}
        <span style="font-size: 12px; color: #666;">SKU: ${item.sku}</span>
        ${variantChips}
        ${item.giftWrap ? '<div style="margin-top: 4px; font-size: 13px; color: #1a365d;">🎁 Gift wrap</div>' : ""}
      </td>
      <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: center;">
        <strong style="font-size: 16px; color: #1a365d;">${item.quantity}</strong>
      </td>
      <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: right;">
        ${formatCurrency(item.unitPrice)}
      </td>
      <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: right;">
        <strong>${formatCurrency(item.totalPrice)}</strong>
      </td>
    </tr>
  `;
    })
    .join("");

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>New Manual Order</title>
      <style>
        body {
          font-family: Arial, sans-serif;
          line-height: 1.6;
          color: #333;
          max-width: 700px;
          margin: 0 auto;
          padding: 20px;
        }
        .container {
          background-color: #f9f9f9;
          border-radius: 8px;
          padding: 30px;
          border: 1px solid #ddd;
        }
        .header {
          text-align: center;
          margin-bottom: 30px;
          padding: 20px;
          background: linear-gradient(135deg, #1a365d 0%, #2d3748 100%);
          border-radius: 8px;
          color: white;
        }
        .alert-badge {
          display: inline-block;
          background-color: #ff6b6b;
          color: white;
          padding: 10px 20px;
          border-radius: 20px;
          font-weight: bold;
          font-size: 14px;
          animation: pulse 2s infinite;
        }
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.7; }
        }
        .content {
          background-color: white;
          padding: 25px;
          border-radius: 6px;
          margin-bottom: 20px;
        }
        .info-section {
          margin: 25px 0;
          padding: 20px;
          background-color: #f8f9fa;
          border-radius: 6px;
          border-left: 4px solid #1a365d;
        }
        .info-label {
          font-weight: bold;
          color: #1a365d;
          font-size: 16px;
          margin-bottom: 10px;
          text-transform: uppercase;
          letter-spacing: 0.5px;
        }
        .info-value {
          color: #333;
          font-size: 15px;
          line-height: 1.8;
        }
        table {
          width: 100%;
          border-collapse: collapse;
          margin: 20px 0;
        }
        th {
          background-color: #1a365d;
          color: white;
          padding: 14px;
          text-align: left;
          font-weight: bold;
        }
        .totals-table {
          width: 100%;
          max-width: 350px;
          margin-left: auto;
          margin-top: 20px;
          background-color: #f8f9fa;
          border-radius: 6px;
          overflow: hidden;
        }
        .totals-table td {
          padding: 12px 16px;
          border-bottom: 1px solid #ddd;
        }
        .total-row {
          font-size: 20px;
          font-weight: bold;
          color: white;
          background-color: #1a365d !important;
          border: none !important;
        }
        .button {
          display: inline-block;
          padding: 16px 40px;
          background-color: #1a365d;
          color: white !important;
          text-decoration: none;
          border-radius: 6px;
          font-weight: bold;
          text-align: center;
          margin: 20px 0;
          font-size: 16px;
          box-shadow: 0 4px 6px rgba(0,0,0,0.1);
        }
        .button:hover {
          background-color: #2d3748;
        }
      </style>
    </head>
    <body>
      <div class="container">
        <div class="header">
          <div class="logo">📋 NEW MANUAL ORDER</div>
          <div class="alert-badge">MANUAL ORDER - ACTION REQUIRED</div>
          <div class="order-number">Order ${humanOrderNumber(orderData)}</div>
          <p style="margin: 5px 0; opacity: 0.9;">Received: ${orderData.orderDate}</p>
        </div>

        <div class="content">
          <div class="info-section">
            <div class="info-label">📝 Order Source</div>
            <div class="info-value" style="font-size: 18px; font-weight: bold;">
              Manual Order ${channelLabel}
            </div>
            <div class="info-value">
              Entered by staff member ${orderData.staffId ?? "unknown"}
            </div>
          </div>

          <div class="info-section">
            <div class="info-label">💳 Payment Details</div>
            <div class="info-value">
              <strong>Payment Method:</strong> ${orderData.paymentMethod}<br>
              <strong>Order Total:</strong> ${formatCurrency(orderData.total)}
            </div>
          </div>

          <!-- Customer Information -->
          <div class="info-section">
            <div class="info-label">👤 Customer Information</div>
            <div class="customer-section" style="margin-top: 15px;">
              <div class="customer-box">
                <strong>Name:</strong><br>${orderData.customerName}
              </div>
              <div class="customer-box">
                <strong>Email:</strong><br>
                ${orderData.customerEmail ? `<a href="mailto:${orderData.customerEmail}" style="color: #1a365d;">${orderData.customerEmail}</a>` : "No email provided (customer updates will come from the shop directly)"}
              </div>
            </div>
            <div class="customer-box" style="margin-top: 10px;">
              <strong>📱 Phone (Call for confirmation):</strong><br>
              <a href="tel:${orderData.shippingAddress.phoneNumber}" style="color: #1a365d; font-size: 18px; font-weight: bold;">${orderData.shippingAddress.phoneNumber}</a>
            </div>
          </div>

          <!-- Order Items -->
          <div class="info-section" style="background-color: white; border: 2px solid #1a365d;">
            <div class="info-label">📦 Items to Prepare</div>
            <table>
              <thead>
                <tr>
                  <th>Product Details</th>
                  <th style="text-align: center; width: 100px;">Qty</th>
                  <th style="text-align: right; width: 120px;">Unit Price</th>
                  <th style="text-align: right; width: 120px;">Total</th>
                </tr>
              </thead>
              <tbody>
                ${itemsHtml}
              </tbody>
            </table>
          </div>

          <!-- Order Totals -->
          <table class="totals-table">
            <tr>
              <td><strong>Subtotal:</strong></td>
              <td style="text-align: right;"><strong>${formatCurrency(orderData.subtotal)}</strong></td>
            </tr>
            <tr>
              <td><strong>Shipping:</strong></td>
              <td style="text-align: right;"><strong>${
                orderData.shippingCost === undefined || orderData.shippingCost === null
                  ? ""
                  : orderData.shippingCost > 0
                    ? formatCurrency(orderData.shippingCost)
                    : "FREE"
              }</strong></td>
            </tr>
            ${orderData.giftWrapTotal ? `<tr><td><strong>Gift Wrap:</strong></td><td style="text-align: right;"><strong>${formatCurrency(orderData.giftWrapTotal)}</strong></td></tr>` : ""}
            <tr class="total-row">
              <td>TOTAL:</td>
              <td style="text-align: right;">${formatCurrency(orderData.total)}</td>
            </tr>
          </table>

          <!-- Shipping Address -->
          <div class="info-section" style="background-color: #e7f3ff;">
            <div class="info-label">📍 Delivery Address</div>
            <div class="info-value" style="font-size: 16px; line-height: 2;">
              ${formatAddress(orderData.shippingAddress)}
            </div>
          </div>

          <div style="text-align: center; margin: 30px 0;">
            <a href="${adminOrderUrl}" class="button">📋 View & Manage Order ${humanOrderNumber(orderData)}</a>
            <p style="font-size: 12px; color: #666; margin-top: 10px;">
              Direct link to this order in admin panel
            </p>
          </div>

          <div style="background-color: #d4edda; border-left: 4px solid #28a745; padding: 15px; border-radius: 4px; margin-top: 20px;">
            <strong>✅ Next Steps:</strong><br>
            1. <strong>Verify stock availability</strong> for all items<br>
            2. <strong>Call customer</strong> at ${orderData.shippingAddress.phoneNumber} to confirm order<br>
            3. <strong>Confirm the order</strong> in the admin panel<br>
            4. <strong>Prepare items</strong> for delivery<br>
            5. <strong>Update order status</strong> when shipped<br>
            6. <strong>Mark as delivered</strong> once completed
            ${paymentNote}
          </div>
        </div>

        <div style="text-align: center; font-size: 12px; color: #666; margin-top: 20px; padding-top: 20px; border-top: 1px solid #ddd;">
          <p>© ${new Date().getFullYear()} Iqbal Book Depot - Manual Order Notification</p>
          <p>This email was sent to: ${ADMIN_EMAIL}</p>
        </div>
      </div>
    </body>
    </html>
  `;

  await sendStaffEmail(
    ADMIN_EMAIL,
    `📋 NEW MANUAL ORDER ${humanOrderNumber(orderData)} - ${channelLabel}`,
    html,
    "ORDER_CONFIRMATION",
    undefined, // No userId for admin notifications
  );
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

// ═══════════════════════════════════════════════════════════════
// Bank Transfer Payment Emails (Spec 023)
// ═══════════════════════════════════════════════════════════════

/** Shared responsive button — full width on small screens, inline on desktop */
const buttonHtml = (url: string, label: string, bg = "#1a3a5c"): string => `
  <div style="text-align: center; margin: 28px 10px;">
    <a href="${url}" target="_blank" style="display: inline-block; background-color: ${bg}; color: #ffffff; padding: 14px 28px; text-decoration: none; border-radius: 4px; font-weight: bold; font-size: 15px; max-width: 100%;">${label}</a>
  </div>`;

/** Shared responsive footer */
const footerHtml = (): string => `
  <div style="margin-top: 30px; padding-top: 15px; border-top: 1px solid #eee; color: #999; font-size: 12px;">
    © ${new Date().getFullYear()} Iqbal Book Depot. This is an automated email — please do not reply.
  </div>`;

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
  const verifyUrl = `${FRONTEND_URL}/admin/payment-verification`;
  const accountLabel = ACCOUNT_LABELS[ctx.accountUsed ?? ""] ?? "Bank Transfer";

  const receiptPreview = isPdf
    ? `<p style="word-break: break-all;"><a href="${receiptUrl}">Download payment receipt (PDF)</a></p>`
    : `<p><img src="${receiptUrl}" alt="Payment Receipt" width="400" style="max-width: 100%; height: auto; border: 1px solid #eee; border-radius: 4px; display: block; margin: 0 auto;" /></p>`;

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>New Payment Receipt - Order ${humanOrderNumber(order)}</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #f4f5f7; font-family: Arial, Helvetica, sans-serif; line-height: 1.6; color: #333;">
      <center>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; width: 100%; margin: 0 auto;">
          <tr>
            <td style="background-color: #ffffff; border-radius: 8px; padding: 24px 20px;">
              <h2 style="margin-top: 0; font-size: 19px;">New Payment Receipt — Order ${humanOrderNumber(order)}</h2>
              <p style="word-break: break-word;"><strong>Customer:</strong> ${ctx.customerName} (${ctx.customerEmail})</p>
              <p><strong>Order Total:</strong> Rs. ${Number(order.total).toLocaleString("en-PK")}</p>
              <p><strong>Payment Account:</strong> ${accountLabel}</p>
              <p>A payment receipt has been uploaded and requires verification.</p>
              ${receiptPreview}
              <p style="color: #999; font-size: 12px;">This receipt link expires in 24 hours.</p>
              ${buttonHtml(verifyUrl, "Verify Payment Now", "#16a34a")}
            </td>
          </tr>
        </table>
      </center>
    </body>
    </html>
  `;

  await sendStaffEmail(
    ADMIN_EMAIL,
    `Payment Receipt — Order ${humanOrderNumber(order)} (Rs. ${Number(order.total).toLocaleString("en-PK")})`,
    html,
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
export const sendXPayAmountMismatchAlertEmail = async (details: {
  orderId: string;
  orderNumber: string;
  displayNumber?: string | null;
  /** The request reference the customer is also shown (§12.5 / D2). */
  reference: string;
  paymentIntentId: string | null;
  reportedAmount: string | number | null;
  expectedAmount: string | number | null;
  currency: string | null;
}): Promise<void> => {
  const adminOrderUrl = `${FRONTEND_URL}/admin/orders/${details.orderId}`;

  const row = (label: string, value: string): string =>
    `<tr><td style="padding: 4px 10px 4px 0; color: #666; white-space: nowrap;">${label}</td><td style="padding: 4px 0;"><strong>${value}</strong></td></tr>`;

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Amount mismatch - order ${humanOrderNumber(details)}</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #f4f5f7; font-family: Arial, Helvetica, sans-serif; line-height: 1.6; color: #333;">
      <center>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; width: 100%; margin: 0 auto;">
          <tr>
            <td style="background-color: #ffffff; border-radius: 8px; padding: 24px 20px;">
              <h2 style="margin-top: 0; font-size: 19px; color: #b91c1c;">Amount mismatch — order held for review</h2>
              <p>A verified XPay success arrived for order <strong>${humanOrderNumber(details)}</strong>, but the amount does not match what we sent. The money has moved and the order has <strong>not</strong> been fulfilled or restocked. This needs a human decision (refund, or fulfil after checking the amount).</p>
              <table role="presentation" cellpadding="0" cellspacing="0" style="font-size: 14px; margin: 12px 0 4px;">
                ${row("Order", humanOrderNumber(details))}
                ${row("Gateway reported", `${String(details.reportedAmount ?? "unknown")} ${details.currency ?? ""}`.trim())}
                ${row("We sent", String(details.expectedAmount ?? "unknown"))}
                ${row("PaymentIntent", details.paymentIntentId ?? "unknown")}
                ${row("Reference", details.reference)}
              </table>
              ${buttonHtml(adminOrderUrl, "Open the Order in Admin", "#b91c1c")}
              <p style="color: #666; font-size: 13px;">The same reference appears on the customer's failure screen, so a support conversation and this alert line up on one identifier.</p>
              ${footerHtml()}
            </td>
          </tr>
        </table>
      </center>
    </body>
    </html>
  `;

  await sendStaffEmail(
    ADMIN_EMAIL,
    `⚠️ Amount mismatch — order ${humanOrderNumber(details)} held for review (ref ${details.reference})`,
    html,
    "PAYMENT_PENDING_VERIFICATION",
  );
};

// ============================================
// INQUIRIES (spec 045)
// ============================================

/** Escape customer-supplied text before it goes into an HTML email. */
const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export interface InquiryNotificationData {
  id: string;
  type: "BULK_ORDER" | "SCHOOL_LIST";
  name: string;
  phone: string;
  email?: string | null;
  message: string;
  quantity?: string | null;
  deliveryArea?: string | null;
  source?: string | null;
}

/**
 * Tell the shop owner a customer submitted the bulk-order / school-list form.
 * The phone number is stored as international digits, so it doubles as a WhatsApp deep link.
 * Never throws: `sendEmail` logs and swallows delivery errors, and the inquiry is already saved.
 */
export const sendAdminInquiryNotification = async (
  inquiry: InquiryNotificationData,
): Promise<void> => {
  const label = inquiry.type === "BULK_ORDER" ? "Bulk order" : "School list";
  // A name with a line break could otherwise inject extra mail headers into the subject.
  const subjectName = inquiry.name.replace(/[\r\n]+/g, " ").slice(0, 60);
  const row = (title: string, value: string | null | undefined, raw = false): string =>
    value
      ? `<tr><td style="padding:8px 12px;color:#666;vertical-align:top;white-space:nowrap;">${title}</td><td style="padding:8px 12px;">${raw ? value : escapeHtml(value)}</td></tr>`
      : "";

  const whatsapp = `https://wa.me/${encodeURIComponent(inquiry.phone)}`;
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#1a1a2e;">
      <h2 style="color:#2d3473;margin-bottom:4px;">New ${label.toLowerCase()} request</h2>
      <p style="color:#666;margin-top:0;">Submitted from the website form.</p>
      <table style="width:100%;border-collapse:collapse;background:#f9f8f5;border-radius:8px;">
        ${row("Type", label)}
        ${row("Name", inquiry.name)}
        ${row("Phone", `<a href="${whatsapp}">+${escapeHtml(inquiry.phone)}</a> (tap to open WhatsApp)`, true)}
        ${row("Email", inquiry.email ? `<a href="mailto:${escapeHtml(inquiry.email)}">${escapeHtml(inquiry.email)}</a>` : null, true)}
        ${row("Quantity", inquiry.quantity)}
        ${row("Delivery area", inquiry.deliveryArea)}
        ${row("Message", escapeHtml(inquiry.message).replace(/\n/g, "<br>"), true)}
        ${row("Source", inquiry.source)}
        ${row("Reference", inquiry.id)}
      </table>
      <p style="color:#888;font-size:12px;">Reply on WhatsApp or by email. This message was sent to ${escapeHtml(ADMIN_EMAIL)}.</p>
    </div>`;

  await sendStaffEmail(
    ADMIN_EMAIL,
    `New ${label.toLowerCase()} request from ${subjectName}`,
    html,
    "INQUIRY_NOTIFICATION",
  );
};
