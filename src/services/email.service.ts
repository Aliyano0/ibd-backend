/**
 * Email Service
 * Handles sending emails using Nodemailer or Brevo
 */

import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import logger from "@utils/logger.js";
import { sendHtmlEmail as sendViaBrevo } from "./brevo.service.js";
import { prisma } from "@config/database.js";
import type { EmailType, EmailStatus, Prisma } from "@prisma/client";
import { getSignedReceiptUrl } from "./receipt-url.service.js";

import { humanOrderNumber } from "@utils/order-number.js";

// Email configuration from environment variables
const EMAIL_SERVICE = process.env.EMAIL_SERVICE || "nodemailer"; // 'nodemailer' or 'brevo'
const EMAIL_HOST = process.env.EMAIL_HOST || "smtp.gmail.com";
const EMAIL_PORT = parseInt(process.env.EMAIL_PORT || "587");
const EMAIL_SECURE = process.env.EMAIL_SECURE === "true"; // true for 465, false for other ports
const EMAIL_USER = process.env.EMAIL_USER || "";
const EMAIL_PASSWORD = process.env.EMAIL_PASSWORD || "";
const EMAIL_FROM = process.env.EMAIL_FROM || "noreply@iqbalbookdepot.com";
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || "iqbalbookdepot06@gmail.com";
const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:3000";

// Create reusable transporter
let transporter: Transporter | null = null;

/**
 * Initialize email transporter
 */
const getTransporter = (): Transporter => {
  if (!transporter) {
    // Check if email is configured
    if (!EMAIL_USER || !EMAIL_PASSWORD) {
      logger.warn("Email credentials not configured. Emails will be logged instead of sent.");
    }

    transporter = nodemailer.createTransport({
      host: EMAIL_HOST,
      port: EMAIL_PORT,
      secure: EMAIL_SECURE,
      auth: {
        user: EMAIL_USER,
        pass: EMAIL_PASSWORD,
      },
    });
  }

  return transporter;
};

/**
 * Send email using configured provider (Nodemailer or Brevo)
 */
const sendEmail = async (
  to: string,
  subject: string,
  html: string,
  emailType: EmailType,
  userId?: string,
): Promise<void> => {
  try {
    // Route to appropriate email provider
    if (EMAIL_SERVICE === "brevo") {
      // Use Brevo for email delivery
      await sendViaBrevo(to, subject, html, emailType, userId);
    } else {
      // Use Nodemailer (default, backward compatible)
      await sendViaNodemailer(to, subject, html, emailType, userId);
    }
  } catch (error) {
    // Log error but don't throw - allow registration/password reset to continue
    logger.error("Error sending email (continuing anyway):", error);
    logger.warn(`Email to ${to} failed but operation will continue. Subject: ${subject}`);
  }
};

/**
 * Send email via Nodemailer (SMTP)
 */
const sendViaNodemailer = async (
  to: string,
  subject: string,
  html: string,
  emailType: EmailType,
  userId?: string,
): Promise<void> => {
  const transporter = getTransporter();
  let status: EmailStatus = "SENT";
  let errorMessage: string | null = null;

  // If email is not configured, just log the email
  if (!EMAIL_USER || !EMAIL_PASSWORD) {
    logger.info("Email would be sent via Nodemailer (not configured):", {
      to,
      subject,
      html: html.substring(0, 200) + "...",
    });
    status = "FAILED";
    errorMessage = "Email credentials not configured";
  } else {
    try {
      const mailOptions = {
        from: `"Iqbal Book Depot" <${EMAIL_FROM}>`,
        to,
        subject,
        html,
      };

      await transporter.sendMail(mailOptions);
      logger.info(`Email sent successfully via Nodemailer to ${to}: ${subject}`);
    } catch (error) {
      logger.error("Error sending email via Nodemailer:", error);
      status = "FAILED";
      errorMessage = error instanceof Error ? error.message : "Unknown error";
    }
  }

  // Log email to database
  try {
    await prisma.emailLog.create({
      data: {
        userId: userId || null,
        email: to,
        emailType: emailType,
        subject: subject,
        status: status,
        errorMessage: errorMessage,
      },
    });
  } catch (logError) {
    // Don't fail if logging fails
    logger.error("Failed to log email to database:", logError);
  }
};

/**
 * Send verification email
 */
export const sendVerificationEmail = async (
  email: string,
  token: string,
  userId?: string,
): Promise<void> => {
  const verificationUrl = `${FRONTEND_URL}/verify-email?token=${token}`;

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Verify Your Email</title>
      <style>
        body {
          font-family: Arial, sans-serif;
          line-height: 1.6;
          color: #333;
          max-width: 600px;
          margin: 0 auto;
          padding: 20px;
        }
        .preview-text {
          display: none;
          max-height: 0px;
          overflow: hidden;
          opacity: 0;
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
        }
        .logo {
          font-size: 28px;
          font-weight: bold;
          color: #1a365d;
          margin-bottom: 10px;
        }
        .content {
          background-color: white;
          padding: 25px;
          border-radius: 6px;
          margin-bottom: 20px;
        }
        .button {
          display: inline-block;
          padding: 14px 30px;
          background-color: #1a365d;
          color: white !important;
          text-decoration: none;
          border-radius: 6px;
          font-weight: bold;
          text-align: center;
          margin: 20px 0;
        }
        .button:hover {
          background-color: #2d3748;
        }
        .footer {
          text-align: center;
          font-size: 12px;
          color: #666;
          margin-top: 20px;
        }
        .divider {
          border-top: 1px solid #ddd;
          margin: 20px 0;
        }
        .link {
          color: #1a365d;
          word-break: break-all;
        }
      </style>
    </head>
    <body>
      <!-- Preview text (hidden in email body, visible in email client preview) -->
      <div class="preview-text">
        Verify your email address to complete your Iqbal Book Depot registration and start shopping for books and stationery.
      </div>
      <div class="container">
        <div class="header">
          <div class="logo">Iqbal Book Depot</div>
          <p style="color: #666;">Verify Your Email Address</p>
        </div>

        <div class="content">
          <h2 style="color: #1a365d; margin-top: 0;">Welcome!</h2>
          <p>Thank you for registering with Iqbal Book Depot. To complete your registration and start shopping, please verify your email address by clicking the button below:</p>

          <div style="text-align: center;">
            <a href="${verificationUrl}" class="button">Verify Email Address</a>
          </div>

          <div class="divider"></div>

          <p style="font-size: 14px; color: #666;">If the button above doesn't work, copy and paste this link into your browser:</p>
          <p style="font-size: 12px;"><a href="${verificationUrl}" class="link">${verificationUrl}</a></p>

          <div class="divider"></div>

          <p style="font-size: 14px; color: #666;"><strong>Note:</strong> This verification link will expire in 24 hours for security reasons.</p>

          <p style="font-size: 14px; color: #666;">If you didn't create an account with Iqbal Book Depot, please ignore this email.</p>
        </div>

        <div class="footer">
          <p>© ${new Date().getFullYear()} Iqbal Book Depot. All rights reserved.</p>
          <p>This is an automated email. Please do not reply to this message.</p>
        </div>
      </div>
    </body>
    </html>
  `;

  await sendEmail(email, "Verify Your Email - Iqbal Book Depot", html, "VERIFICATION", userId);
};

/**
 * Send password reset email
 */
export const sendPasswordResetEmail = async (
  email: string,
  token: string,
  userId?: string,
): Promise<void> => {
  const resetUrl = `${FRONTEND_URL}/reset-password?token=${token}`;

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Reset Your Password</title>
      <style>
        body {
          font-family: Arial, sans-serif;
          line-height: 1.6;
          color: #333;
          max-width: 600px;
          margin: 0 auto;
          padding: 20px;
        }
        .preview-text {
          display: none;
          max-height: 0px;
          overflow: hidden;
          opacity: 0;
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
        }
        .logo {
          font-size: 28px;
          font-weight: bold;
          color: #1a365d;
          margin-bottom: 10px;
        }
        .content {
          background-color: white;
          padding: 25px;
          border-radius: 6px;
          margin-bottom: 20px;
        }
        .button {
          display: inline-block;
          padding: 14px 30px;
          background-color: #1a365d;
          color: white !important;
          text-decoration: none;
          border-radius: 6px;
          font-weight: bold;
          text-align: center;
          margin: 20px 0;
        }
        .button:hover {
          background-color: #2d3748;
        }
        .footer {
          text-align: center;
          font-size: 12px;
          color: #666;
          margin-top: 20px;
        }
        .divider {
          border-top: 1px solid #ddd;
          margin: 20px 0;
        }
        .link {
          color: #1a365d;
          word-break: break-all;
        }
        .warning {
          background-color: #fff3cd;
          border-left: 4px solid #ffc107;
          padding: 12px;
          margin: 15px 0;
        }
      </style>
    </head>
    <body>
      <!-- Preview text (hidden in email body, visible in email client preview) -->
      <div class="preview-text">
        Reset your Iqbal Book Depot password securely. This link expires in 1 hour for your security.
      </div>
      <div class="container">
        <div class="header">
          <div class="logo">Iqbal Book Depot</div>
          <p style="color: #666;">Password Reset Request</p>
        </div>

        <div class="content">
          <h2 style="color: #1a365d; margin-top: 0;">Reset Your Password</h2>
          <p>We received a request to reset the password for your Iqbal Book Depot account. Click the button below to create a new password:</p>

          <div style="text-align: center;">
            <a href="${resetUrl}" class="button">Reset Password</a>
          </div>

          <div class="divider"></div>

          <p style="font-size: 14px; color: #666;">If the button above doesn't work, copy and paste this link into your browser:</p>
          <p style="font-size: 12px;"><a href="${resetUrl}" class="link">${resetUrl}</a></p>

          <div class="warning">
            <strong>⚠️ Security Notice:</strong> This password reset link will expire in 1 hour.
          </div>

          <p style="font-size: 14px; color: #666;">If you didn't request a password reset, please ignore this email or contact our support team if you have concerns about your account security.</p>
        </div>

        <div class="footer">
          <p>© ${new Date().getFullYear()} Iqbal Book Depot. All rights reserved.</p>
          <p>This is an automated email. Please do not reply to this message.</p>
        </div>
      </div>
    </body>
    </html>
  `;

  await sendEmail(email, "Reset Your Password - Iqbal Book Depot", html, "PASSWORD_RESET", userId);
};

/**
 * Send welcome email (after email verification)
 */
export const sendWelcomeEmail = async (
  email: string,
  fullName: string,
  userId?: string,
): Promise<void> => {
  const shopUrl = `${FRONTEND_URL}/products`;

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Welcome to Iqbal Book Depot</title>
      <style>
        body {
          font-family: Arial, sans-serif;
          line-height: 1.6;
          color: #333;
          max-width: 600px;
          margin: 0 auto;
          padding: 20px;
        }
        .preview-text {
          display: none;
          max-height: 0px;
          overflow: hidden;
          opacity: 0;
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
        }
        .logo {
          font-size: 28px;
          font-weight: bold;
          color: #1a365d;
          margin-bottom: 10px;
        }
        .content {
          background-color: white;
          padding: 25px;
          border-radius: 6px;
          margin-bottom: 20px;
        }
        .button {
          display: inline-block;
          padding: 14px 30px;
          background-color: #1a365d;
          color: white !important;
          text-decoration: none;
          border-radius: 6px;
          font-weight: bold;
          text-align: center;
          margin: 20px 0;
        }
        .button:hover {
          background-color: #2d3748;
        }
        .footer {
          text-align: center;
          font-size: 12px;
          color: #666;
          margin-top: 20px;
        }
        .feature {
          padding: 12px;
          margin: 10px 0;
          background-color: #f8f9fa;
          border-radius: 4px;
        }
      </style>
    </head>
    <body>
      <!-- Preview text (hidden in email body, visible in email client preview) -->
      <div class="preview-text">
        Welcome to Iqbal Book Depot! Your email is verified. Start browsing our collection of books and stationery today.
      </div>
      <div class="container">
        <div class="header">
          <div class="logo">Iqbal Book Depot</div>
          <p style="color: #666;">Welcome to Our Community!</p>
        </div>

        <div class="content">
          <h2 style="color: #1a365d; margin-top: 0;">Welcome, ${fullName}! 🎉</h2>
          <p>Your email has been successfully verified! We're thrilled to have you as part of the Iqbal Book Depot family.</p>

          <p>Now you can:</p>
          <div class="feature">✅ Browse our extensive collection of books and stationery</div>
          <div class="feature">✅ Add items to your cart and place orders</div>
          <div class="feature">✅ Track your orders in real-time</div>
          <div class="feature">✅ Save your favorite items for later</div>
          <div class="feature">✅ Write reviews and share your thoughts</div>

          <div style="text-align: center;">
            <a href="${shopUrl}" class="button">Start Shopping</a>
          </div>

          <p style="font-size: 14px; color: #666; margin-top: 20px;">If you have any questions or need assistance, our support team is always here to help.</p>
        </div>

        <div class="footer">
          <p>© ${new Date().getFullYear()} Iqbal Book Depot. All rights reserved.</p>
          <p>This is an automated email. Please do not reply to this message.</p>
        </div>
      </div>
    </body>
    </html>
  `;

  await sendEmail(email, "Welcome to Iqbal Book Depot! 🎉", html, "WELCOME", userId);
};

/** Gift wrap on one order line (spec 047) */
export interface GiftWrapLine {
  fee: number;
  message: string | null;
}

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
 * Order Receipt Data Interface
 */
export interface OrderReceiptData {
  orderId: string;
  /** Long unguessable reference — used in links only. */
  orderNumber: string;
  /** Short customer-facing number "IBD-QK418" (spec 046) — what is shown in the email. */
  displayNumber?: string | null;
  orderDate: string;
  customerName: string;
  customerEmail: string;
  userId?: string;
  items: Array<{
    name: string;
    sku: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    variantName?: string | null;
    variantAttributes?: Record<string, string> | null;
    /** Gift wrap on this line (spec 047): the fee charged and the printed message, if any */
    giftWrap?: GiftWrapLine | null;
  }>;
  subtotal: number;
  /** Sum of the gift-wrap fees — part of `total`, shown on its own row (spec 047) */
  giftWrapTotal?: number;
  /**
   * What the customer was actually charged for delivery (spec: order.shippingCost).
   *
   * This was missing entirely, so the receipt hard-coded "FREE" while the total it
   * printed alongside came from the same row and *did* include delivery — a receipt
   * that contradicted itself, and one the customer is meant to keep. It is optional
   * because the two callers build it from a structural source, and an absent value
   * must print nothing rather than a fabricated zero.
   */
  shippingCost?: number;
  total: number;
  paymentMethod: string;
  shippingAddress: {
    fullName: string;
    phoneNumber: string;
    addressLine1: string;
    addressLine2?: string | undefined;
    city: string;
    postalCode: string;
    country: string;
  };
}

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
 * Goes through the internal `sendEmail` dispatch rather than a provider-specific
 * helper so it respects `EMAIL_SERVICE` (Brevo or Nodemailer); a report that only
 * works on one provider is a report that silently stops arriving after a config
 * change.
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
  await sendEmail(recipient, subject, html, "PAYMENT_PENDING_VERIFICATION");
};

/**
 * The generic **internal ops** sender (spec 041 §13 alerting).
 *
 * An alias, not a second implementation: `sendXPayReconcileReportEmail` is already the
 * internal-mail entry point — it goes through the provider-agnostic `sendEmail`
 * dispatch and uses the coarse `PAYMENT_PENDING_VERIFICATION` type whose rationale is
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

  await sendEmail(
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

  await sendEmail(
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
  // Guest orders go to track-order page, authenticated orders go to their order history
  const orderUrl = orderData.userId
    ? `${FRONTEND_URL}/user` // Authenticated users can view in their profile
    : `${FRONTEND_URL}/track-order`; // Guest users use tracking page

  // Generate items HTML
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
        ${item.quantity}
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
      <title>Order Confirmation</title>
      <style>
        body {
          font-family: Arial, sans-serif;
          line-height: 1.6;
          color: #333;
          max-width: 650px;
          margin: 0 auto;
          padding: 20px;
        }
        .preview-text {
          display: none;
          max-height: 0px;
          overflow: hidden;
          opacity: 0;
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
          padding-bottom: 20px;
          border-bottom: 2px solid #1a365d;
        }
        .logo {
          font-size: 28px;
          font-weight: bold;
          color: #1a365d;
          margin-bottom: 10px;
        }
        .order-number {
          font-size: 20px;
          color: #1a365d;
          font-weight: bold;
          margin: 10px 0;
        }
        .content {
          background-color: white;
          padding: 25px;
          border-radius: 6px;
          margin-bottom: 20px;
        }
        .info-section {
          margin: 20px 0;
        }
        .info-label {
          font-weight: bold;
          color: #1a365d;
          margin-bottom: 8px;
        }
        table {
          width: 100%;
          border-collapse: collapse;
          margin: 20px 0;
        }
        th {
          background-color: #f8f9fa;
          padding: 12px;
          text-align: left;
          font-weight: bold;
          color: #1a365d;
          border-bottom: 2px solid #1a365d;
        }
        .totals-table {
          width: 100%;
          max-width: 300px;
          margin-left: auto;
          margin-top: 20px;
        }
        .totals-table td {
          padding: 8px 12px;
          border-bottom: 1px solid #eee;
        }
        .total-row {
          font-size: 18px;
          font-weight: bold;
          color: #1a365d;
          border-top: 2px solid #1a365d !important;
        }
        .button {
          display: inline-block;
          padding: 14px 30px;
          background-color: #1a365d;
          color: white !important;
          text-decoration: none;
          border-radius: 6px;
          font-weight: bold;
          text-align: center;
          margin: 20px 0;
        }
        .button:hover {
          background-color: #2d3748;
        }
        .footer {
          text-align: center;
          font-size: 12px;
          color: #666;
          margin-top: 20px;
          padding-top: 20px;
          border-top: 1px solid #ddd;
        }
        .success-badge {
          display: inline-block;
          background-color: #d4edda;
          color: #155724;
          padding: 8px 16px;
          border-radius: 4px;
          font-weight: bold;
          margin: 10px 0;
        }
        .info-box {
          background-color: #e7f3ff;
          border-left: 4px solid #1a365d;
          padding: 15px;
          margin: 20px 0;
          border-radius: 4px;
        }
      </style>
    </head>
    <body>
      <!-- Preview text -->
      <div class="preview-text">
        Your order ${humanOrderNumber(orderData)} has been confirmed. Total: ${formatCurrency(orderData.total)}. Thank you for shopping with us!
      </div>
      <div class="container">
        <div class="header">
          <div class="logo">📚 Iqbal Book Depot</div>
          <div class="success-badge">✓ Order Confirmed</div>
          <div class="order-number">Order ${humanOrderNumber(orderData)}</div>
          <p style="color: #666; margin: 5px 0;">Placed on ${orderData.orderDate}</p>
        </div>

        <div class="content">
          <h2 style="color: #1a365d; margin-top: 0;">Thank you for your order, ${orderData.customerName}!</h2>
          <p>We've received your order and will begin processing it shortly. You'll receive another email when your order ships.</p>

          <div class="info-box">
            <strong>📧 Order confirmation sent to:</strong> ${orderData.customerEmail}<br>
            <strong>💳 Payment method:</strong> ${orderData.paymentMethod}
          </div>

          <!-- Order Items -->
          <div class="info-section">
            <div class="info-label">Order Items</div>
            <table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th style="text-align: center;">Quantity</th>
                  <th style="text-align: right;">Unit Price</th>
                  <th style="text-align: right;">Total</th>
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
              <td>Subtotal:</td>
              <td style="text-align: right;">${formatCurrency(orderData.subtotal)}</td>
            </tr>
            <tr>
              <td>Shipping:</td>
              <td style="text-align: right;">${
                // Same defect as the customer receipt: hard-coded "FREE" against a total
                // that includes delivery. The admin is the one who has to see the real
                // figure, so this cannot stay a literal.
                orderData.shippingCost === undefined
                  ? ""
                  : orderData.shippingCost > 0
                    ? formatCurrency(orderData.shippingCost)
                    : "FREE"
              }</td>
            </tr>
            ${giftWrapTotalRowHtml(orderData.giftWrapTotal, "plain")}
            <tr class="total-row">
              <td>Total:</td>
              <td style="text-align: right;">${formatCurrency(orderData.total)}</td>
            </tr>
          </table>

          <!-- Shipping Address -->
          <div class="info-section">
            <div class="info-label">📍 Shipping Address</div>
            <div style="padding: 12px; background-color: #f8f9fa; border-radius: 4px; margin-top: 8px;">
              ${formatAddress(orderData.shippingAddress)}
            </div>
          </div>

          <div style="text-align: center; margin-top: 30px;">
            <a href="${orderUrl}" class="button">View Order Details</a>
          </div>

          <div style="margin-top: 30px; padding: 15px; background-color: #fff3cd; border-radius: 4px; border-left: 4px solid #ffc107;">
            <strong>Need Help?</strong><br>
            If you have any questions about your order, please contact our customer support team. We're here to help!
          </div>
        </div>

        <div class="footer">
          <p>© ${new Date().getFullYear()} Iqbal Book Depot. All rights reserved.</p>
          <p>This is an automated email. Please do not reply to this message.</p>
        </div>
      </div>
    </body>
    </html>
  `;

  await sendEmail(
    email,
    `Order Confirmation ${humanOrderNumber(orderData)} - Iqbal Book Depot`,
    html,
    "ORDER_CONFIRMATION",
    orderData.userId,
  );
};

// ═══════════════════════════════════════════════════════════════
// Bank Transfer Payment Emails (Spec 023)
// ═══════════════════════════════════════════════════════════════

/** Minimal order/payment shape the bank transfer emails need */
interface BankTransferEmailOrder {
  id: string;
  orderNumber: string;
  displayNumber?: string | null;
  total: Prisma.Decimal;
  userId?: string | null;
  user?: { email: string; fullName: string } | null;
  guestEmail?: string | null;
  items?: Array<{
    productName: string;
    variantName?: string | null;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    giftWrap?: GiftWrapLine | null;
  }>;
  /** Sum of gift-wrap fees, included in `total` (spec 047) */
  giftWrapTotal?: number | Prisma.Decimal;
}

/** Shared responsive table markup for order items (works down to 320px) */
const itemsTableHtml = (items: NonNullable<BankTransferEmailOrder["items"]>): string => `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width: 100%; border-collapse: collapse; margin: 15px 0; font-size: 14px;">
    <thead>
      <tr style="text-align: left; color: #666; font-size: 12px;">
        <th style="padding: 6px 4px; border-bottom: 2px solid #1a3a5c;">Item</th>
        <th style="padding: 6px 4px; border-bottom: 2px solid #1a3a5c; text-align: center;">Qty</th>
        <th style="padding: 6px 4px; border-bottom: 2px solid #1a3a5c; text-align: right;">Price</th>
      </tr>
    </thead>
    <tbody>
      ${items
        .map(
          (item) => `
        <tr>
          <td style="padding: 10px 4px; border-bottom: 1px solid #eee;">
            <strong>${escapeHtml(item.productName)}</strong>
            ${item.variantName ? `<div style="font-size: 12px; color: #666;">${escapeHtml(item.variantName)}</div>` : ""}
            ${giftWrapLineHtml(item.giftWrap)}
          </td>
          <td style="padding: 10px 4px; border-bottom: 1px solid #eee; text-align: center;">${item.quantity}</td>
          <td style="padding: 10px 4px; border-bottom: 1px solid #eee; text-align: right; white-space: nowrap;">Rs. ${item.totalPrice.toLocaleString("en-PK")}</td>
        </tr>`,
        )
        .join("")}
    </tbody>
  </table>`;

/** Shared responsive button — full width on small screens, inline on desktop */
const buttonHtml = (url: string, label: string, bg = "#1a3a5c"): string => `
  <div style="text-align: center; margin: 28px 10px;">
    <a href="${url}" target="_blank" style="display: inline-block; background-color: ${bg}; color: #ffffff; padding: 14px 28px; text-decoration: none; border-radius: 4px; font-weight: bold; font-size: 15px; max-width: 100%;">${label}</a>
  </div>`;

/** Shared responsive footer */
const footerHtml = (unsubscribe = false): string => `
  <div style="margin-top: 30px; padding-top: 15px; border-top: 1px solid #eee; color: #999; font-size: 12px;">
    © ${new Date().getFullYear()} Iqbal Book Depot. ${unsubscribe ? 'If you no longer wish to receive these emails, <a href="' + FRONTEND_URL + '" style="color: #999;">unsubscribe</a>.' : "This is an automated email — please do not reply."}
  </div>`;

/**
 * Spec 055 §6 — courier details shared by the shipped and delivered emails.
 * Every value is escaped, and only a validated https:// address is ever put in an href.
 */
export const buildCourierTrackingHtml = (shipment: {
  courierName: string;
  trackingNumber: string;
  trackingUrl?: string | null | undefined;
}): string => {
  const name = escapeHtml(shipment.courierName);
  const number = escapeHtml(shipment.trackingNumber);
  const url = shipment.trackingUrl;
  const safeUrl = url && /^https:\/\/\S+$/i.test(url) ? escapeHtml(url) : null;

  return `
    <div style="margin: 16px 0; padding: 12px 14px; background-color: #f0fdf4; border-radius: 6px; font-size: 14px;">
      <p style="margin: 0 0 4px;"><strong>Courier:</strong> ${name}</p>
      <p style="margin: 0;"><strong>Tracking number:</strong> ${number}</p>
      ${safeUrl ? `<p style="margin: 8px 0 0;"><a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="color: #15803d;">Track parcel</a></p>` : ""}
    </div>`;
};

const ACCOUNT_LABELS: Record<string, string> = {
  bank: "Bank Transfer",
  easypaisa: "Easypaisa",
  jazzcash: "JazzCash",
  nayapay: "Nayapay",
};

/**
 * 1. Order Pending Verification — sent immediately after a bank transfer order is placed
 */
/**
 * Receipt-independent copy for manual orders (spec 054 §4.5). A manual bank transfer is entered by
 * the shop, so the customer never uploaded a receipt — telling them "we received your receipt" would
 * be false. The web path keeps the receipt wording.
 */
export const pendingVerificationMessage = (
  accountLabel: string,
  receiptExpected: boolean,
): string =>
  receiptExpected
    ? `We've received your ${accountLabel} payment receipt. Our team will verify your payment within 24 hours.`
    : `We've recorded your ${accountLabel} payment details for this order. Our team will confirm your payment within 24 hours.`;

export const pendingVerificationNextSteps = (receiptExpected: boolean): string[] =>
  receiptExpected
    ? [
        "Our team verifies your payment receipt",
        "You'll receive an order confirmation email once verified",
        "Track your order status anytime using the link below",
      ]
    : [
        "Our team confirms your payment",
        "You'll receive an order confirmation email once confirmed",
        "Track your order status anytime using the link below",
      ];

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
  const receiptExpected = ctx.receiptExpected ?? true;
  const accountLabel = ACCOUNT_LABELS[ctx.accountUsed ?? ""] ?? "Bank Transfer";
  // Registered users track in their profile; guests use the public tracking page
  const trackUrl = order.userId
    ? `${FRONTEND_URL}/user/orders`
    : `${FRONTEND_URL}/track-order?orderNumber=${encodeURIComponent(humanOrderNumber(order))}`;

  const itemsHtml = order.items?.length
    ? itemsTableHtml(order.items)
    : `<p style="color: #666;">(Order items unavailable)</p>`;

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Order Received - Payment Verification Pending</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #f4f5f7; font-family: Arial, Helvetica, sans-serif; line-height: 1.6; color: #333;">
      <center>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; width: 100%; margin: 0 auto;">
          <tr>
            <td style="padding: 16px;" align="center">
              <h1 style="color: #1a3a5c; font-size: 22px; margin: 0;">Iqbal Book Depot</h1>
            </td>
          </tr>
          <tr>
            <td style="background-color: #ffffff; border-radius: 8px; padding: 24px 20px;">
              <h2 style="margin-top: 0; font-size: 19px;">Order Received — Payment Verification Pending</h2>
              <p>Hi ${ctx.customerName},</p>
              <p>Thank you for your order <strong>${humanOrderNumber(order)}</strong>! Here's what you ordered:</p>
              ${itemsHtml}
              <p style="text-align: right; font-size: 16px;"><strong>Order Total: Rs. ${Number(order.total).toLocaleString("en-PK")}</strong></p>
              <p>${pendingVerificationMessage(accountLabel, receiptExpected)}</p>
              <p><strong>What happens next?</strong></p>
              <ul>
                ${pendingVerificationNextSteps(receiptExpected)
                  .map((step) => `<li>${step}</li>`)
                  .join("\n                ")}
              </ul>
              ${buttonHtml(trackUrl, "View Order Status")}
              <p style="color: #666; font-size: 13px;">Need help? Contact us at ${ADMIN_EMAIL}</p>
              ${footerHtml()}
            </td>
          </tr>
        </table>
      </center>
    </body>
    </html>
  `;

  await sendEmail(
    ctx.customerEmail,
    `Order ${humanOrderNumber(order)} Received — Payment Verification Pending`,
    html,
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

  await sendEmail(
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
  const trackUrl = order.userId
    ? `${FRONTEND_URL}/user/orders`
    : `${FRONTEND_URL}/track-order?orderNumber=${encodeURIComponent(humanOrderNumber(order))}`;

  const itemsHtml = order.items?.length ? itemsTableHtml(order.items) : "";

  // Shipping address (JSON string from Prisma or already parsed)
  let addressHtml = "";
  if (order.shippingAddress) {
    const addr =
      typeof order.shippingAddress === "string"
        ? (JSON.parse(order.shippingAddress) as {
            fullName?: string;
            addressLine1?: string;
            addressLine2?: string | null;
            city?: string;
            postalCode?: string;
          })
        : order.shippingAddress;
    const lines = [
      addr.fullName,
      addr.addressLine1,
      addr.addressLine2,
      `${addr.city ?? ""} ${addr.postalCode ?? ""}`.trim(),
    ]
      .filter(Boolean)
      .join("<br>");
    if (lines) {
      addressHtml = `
        <h3 style="font-size: 15px; margin-bottom: 6px;">Delivery Address</h3>
        <p style="margin-top: 0; color: #555; font-size: 14px;">${lines}</p>`;
    }
  }

  const totalsHtml = `
    <table role="presentation" width="100%" style="margin-top: 10px; font-size: 14px; border-collapse: collapse;">
      ${order.subtotal !== undefined ? `<tr><td style="padding: 4px 0; color: #555;">Subtotal</td><td style="padding: 4px 0; text-align: right;">Rs. ${order.subtotal.toLocaleString("en-PK")}</td></tr>` : ""}
      ${order.shippingCost !== undefined ? `<tr><td style="padding: 4px 0; color: #555;">Shipping</td><td style="padding: 4px 0; text-align: right;">${order.shippingCost > 0 ? `Rs. ${order.shippingCost.toLocaleString("en-PK")}` : "Free"}</td></tr>` : ""}
      ${Number(order.giftWrapTotal) > 0 ? `<tr><td style="padding: 4px 0; color: #555;">Gift wrap</td><td style="padding: 4px 0; text-align: right;">Rs. ${Number(order.giftWrapTotal).toLocaleString("en-PK")}</td></tr>` : ""}
      <tr><td style="padding: 6px 0;"><strong>Total Paid</strong></td><td style="padding: 6px 0; text-align: right;"><strong>Rs. ${Number(order.total).toLocaleString("en-PK")}</strong></td></tr>
    </table>`;

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Payment Verified - Order Confirmed</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #f4f5f7; font-family: Arial, Helvetica, sans-serif; line-height: 1.6; color: #333;">
      <center>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; width: 100%; margin: 0 auto;">
          <tr>
            <td style="padding: 16px;" align="center">
              <h1 style="color: #1a3a5c; font-size: 22px; margin: 0;">Iqbal Book Depot</h1>
            </td>
          </tr>
          <tr>
            <td style="background-color: #ffffff; border-radius: 8px; padding: 24px 20px;">
              <h2 style="margin-top: 0; font-size: 19px; color: #15803d;">Payment Verified — Order Confirmed! ✓</h2>
              <p>Hi ${ctx.customerName},</p>
              <p>Great news! Your payment for order <strong>${humanOrderNumber(order)}</strong> has been verified and your order is now confirmed.</p>
              ${itemsHtml}
              ${totalsHtml}
              ${addressHtml}
              <p><strong>What's next?</strong></p>
              <ul>
                <li>We're processing your order</li>
                <li>You'll receive a shipping notification with tracking details</li>
                <li>Track your order anytime using the link below</li>
              </ul>
              ${buttonHtml(trackUrl, "Track Your Order", "#15803d")}
              <p>Thank you for shopping with Iqbal Book Depot!</p>
              ${footerHtml()}
            </td>
          </tr>
        </table>
      </center>
    </body>
    </html>
  `;

  await sendEmail(
    ctx.customerEmail,
    `Order Confirmed — ${humanOrderNumber(order)} (Payment Verified)`,
    html,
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
  const allowReceiptUpload = ctx.allowReceiptUpload ?? true;
  const reason =
    payment?.rejectedReason ||
    (allowReceiptUpload
      ? "The receipt could not be verified."
      : "The payment could not be confirmed.");
  const reuploadUrl = order.userId
    ? `${FRONTEND_URL}/user/orders`
    : `${FRONTEND_URL}/track-order?orderNumber=${encodeURIComponent(humanOrderNumber(order))}`;

  const heading = allowReceiptUpload
    ? "Payment Verification Issue"
    : "Payment Could Not Be Confirmed";
  const intro = allowReceiptUpload
    ? `We were unable to verify the payment for your order`
    : `There was a problem confirming the payment for your order`;
  const nextSteps = allowReceiptUpload
    ? `<li>Review the rejection reason above</li>
                <li>Upload a new, clearer receipt from your order status page</li>
                <li>Or contact our support team for assistance</li>`
    : `<li>Review the reason above</li>
                <li>Contact our support team so we can check the payment with you</li>`;
  const buttonLabel = allowReceiptUpload ? "View Order & Upload New Receipt" : "View Order Status";

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>${heading} - Order ${humanOrderNumber(order)}</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #f4f5f7; font-family: Arial, Helvetica, sans-serif; line-height: 1.6; color: #333;">
      <center>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; width: 100%; margin: 0 auto;">
          <tr>
            <td style="background-color: #ffffff; border-radius: 8px; padding: 24px 20px;">
              <h2 style="color: #b91c1c; margin-top: 0; font-size: 19px;">${heading} — Order ${humanOrderNumber(order)}</h2>
              <p>Hi ${ctx.customerName},</p>
              <p>${intro} <strong>${humanOrderNumber(order)}</strong>.</p>
              <p><strong>Reason:</strong> ${reason}</p>
              <p><strong>Next steps:</strong></p>
              <ul>
                ${nextSteps}
              </ul>
              ${buttonHtml(reuploadUrl, buttonLabel, "#b91c1c")}
              <p style="color: #666; font-size: 13px;">Need help? Email us at ${ADMIN_EMAIL} or reply to this email.</p>
              ${footerHtml()}
            </td>
          </tr>
        </table>
      </center>
    </body>
    </html>
  `;

  await sendEmail(
    ctx.customerEmail,
    `Action Required — Payment for Order ${humanOrderNumber(order)} Could Not Be Confirmed`,
    html,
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
  const trackUrl = order.userId
    ? `${FRONTEND_URL}/user/orders`
    : `${FRONTEND_URL}/track-order?orderNumber=${encodeURIComponent(humanOrderNumber(order))}`;

  const itemsHtml = order.items?.length ? itemsTableHtml(order.items) : "";

  // Shipping address (JSON string from Prisma or already parsed)
  let addressHtml = "";
  if (order.shippingAddress) {
    const addr =
      typeof order.shippingAddress === "string"
        ? (JSON.parse(order.shippingAddress) as {
            fullName?: string;
            addressLine1?: string;
            addressLine2?: string | null;
            city?: string;
            postalCode?: string;
          })
        : order.shippingAddress;
    const lines = [
      addr.fullName,
      addr.addressLine1,
      addr.addressLine2,
      `${addr.city ?? ""} ${addr.postalCode ?? ""}`.trim(),
    ]
      .filter((line): line is string => Boolean(line))
      .map(escapeHtml)
      .join("<br>");
    if (lines) {
      addressHtml = `
        <h3 style="font-size: 15px; margin-bottom: 6px;">Delivery Address</h3>
        <p style="margin-top: 0; color: #555; font-size: 14px;">${lines}</p>`;
    }
  }

  // Spec 055 §6 — show the courier and link alongside the tracking number.
  const trackingHtml =
    order.trackingNumber || order.courierName
      ? buildCourierTrackingHtml({
          courierName: order.courierName ?? "Courier",
          trackingNumber: order.trackingNumber ?? "—",
          trackingUrl: order.trackingUrl,
        })
      : "";

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Order Delivered</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #f4f5f7; font-family: Arial, Helvetica, sans-serif; line-height: 1.6; color: #333;">
      <center>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; width: 100%; margin: 0 auto;">
          <tr>
            <td style="padding: 16px;" align="center">
              <h1 style="color: #1a3a5c; font-size: 22px; margin: 0;">Iqbal Book Depot</h1>
            </td>
          </tr>
          <tr>
            <td style="background-color: #ffffff; border-radius: 8px; padding: 24px 20px;">
              <h2 style="margin-top: 0; font-size: 19px; color: #15803d;">Order Delivered! ✓</h2>
              <p>Hi ${escapeHtml(ctx.customerName)},</p>
              <p>Your order <strong>${escapeHtml(humanOrderNumber(order))}</strong> has been <strong>delivered</strong>. We hope you enjoy your purchase!</p>
              ${itemsHtml}
              ${trackingHtml}
              ${addressHtml}
              <p>If anything is wrong with your order — a missing or damaged item — just reply to this email or reach out through the link below and we'll make it right.</p>
              ${buttonHtml(escapeHtml(trackUrl), "View Order", "#15803d")}
              <p>Thank you for shopping with Iqbal Book Depot!</p>
              ${footerHtml()}
            </td>
          </tr>
        </table>
      </center>
    </body>
    </html>
  `;

  await sendEmail(
    ctx.customerEmail,
    `Order Delivered — ${humanOrderNumber(order)}`,
    html,
    "ORDER_DELIVERED",
    order.userId ?? undefined,
  );
};

/**
 * Spec 055 §6 — shipped notification, sent once by `order.service.ts` when an order with a tracking
 * number first becomes SHIPPED (or the number is first added while shipped). Every dynamic value is
 * escaped; a failed send is swallowed by `sendEmail` so it can never fail the status update.
 */
export interface ShipmentEmailDetails {
  courierName: string;
  trackingNumber: string;
  trackingUrl?: string | null | undefined;
}

export const buildShippedEmailHtml = (
  order: BankTransferEmailOrder,
  shipment: ShipmentEmailDetails,
  ctx: { customerEmail: string; customerName: string },
): string => {
  const humanNumber = escapeHtml(humanOrderNumber(order));
  const trackUrl = order.userId
    ? `${FRONTEND_URL}/user/orders`
    : `${FRONTEND_URL}/track-order?orderNumber=${encodeURIComponent(humanOrderNumber(order))}`;

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Order Shipped</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #f4f5f7; font-family: Arial, Helvetica, sans-serif; line-height: 1.6; color: #333;">
      <center>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; width: 100%; margin: 0 auto;">
          <tr>
            <td style="padding: 16px;" align="center">
              <h1 style="color: #1a3a5c; font-size: 22px; margin: 0;">Iqbal Book Depot</h1>
            </td>
          </tr>
          <tr>
            <td style="background-color: #ffffff; border-radius: 8px; padding: 24px 20px;">
              <h2 style="margin-top: 0; font-size: 19px; color: #15803d;">Your Order Has Shipped! ✓</h2>
              <p>Hi ${escapeHtml(ctx.customerName)},</p>
              <p>Good news — your order <strong>${humanNumber}</strong> is on its way.</p>
              ${buildCourierTrackingHtml(shipment)}
              <p>You can follow your order from the link below. If anything looks wrong, just reply to this email and we'll check it for you.</p>
              ${buttonHtml(escapeHtml(trackUrl), "Track Your Order", "#15803d")}
              <p>Thank you for shopping with Iqbal Book Depot!</p>
              ${footerHtml()}
            </td>
          </tr>
        </table>
      </center>
    </body>
    </html>
  `;

  return html;
};

export const sendOrderShippedEmail = async (
  order: BankTransferEmailOrder,
  shipment: ShipmentEmailDetails,
  ctx: { customerEmail: string; customerName: string },
): Promise<void> => {
  const html = buildShippedEmailHtml(order, shipment, ctx);

  await sendEmail(
    ctx.customerEmail,
    `Order Shipped — ${humanOrderNumber(order)}`,
    html,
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
  const link = `${FRONTEND_URL}/review/${encodeURIComponent(args.token)}`;
  const expires = escapeHtml(
    args.expiresAt.toLocaleDateString("en-GB", {
      timeZone: "Asia/Karachi",
      day: "numeric",
      month: "long",
      year: "numeric",
    }),
  );
  const productLines = args.products
    .slice(0, 10)
    .map((name) => `<li>${escapeHtml(name)}</li>`)
    .join("");

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Tell us about your order</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #f4f5f7; font-family: Arial, Helvetica, sans-serif; line-height: 1.6; color: #333;">
      <center>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; width: 100%; margin: 0 auto;">
          <tr>
            <td style="padding: 16px;" align="center">
              <h1 style="color: #1a3a5c; font-size: 22px; margin: 0;">Iqbal Book Depot</h1>
            </td>
          </tr>
          <tr>
            <td style="background-color: #ffffff; border-radius: 8px; padding: 24px 20px;">
              <h2 style="margin-top: 0; font-size: 19px; color: #1a3a5c;">How was your order?</h2>
              <p>Hi ${escapeHtml(args.firstName)},</p>
              <p>Thanks for shopping with us. If you have a moment, tell us what you thought of:</p>
              <ul>${productLines}</ul>
              <p>This private link is just for your order and stops working on <strong>${expires}</strong>.</p>
              ${buttonHtml(escapeHtml(link), "Write a review", "#1a3a5c")}
              <p>If you have already written a review, no action is needed.</p>
              ${footerHtml()}
            </td>
          </tr>
        </table>
      </center>
    </body>
    </html>
  `;

  await sendEmail(args.to, "Tell us about your order", html, "REVIEW_INVITE");
};

/**
 * 5. Abandoned cart recovery — sent 6h after a draft order is left behind.
 * Marketing-type email: includes unsubscribe headers.
 */
export const sendAbandonedCartEmail = async (
  to: string,
  ctx: {
    customerName: string;
    resumeToken: string;
    items: Array<{ name: string; quantity: number; price: number }>;
    total: number;
  },
): Promise<void> => {
  const resumeUrl = `${FRONTEND_URL}/checkout?resume=${encodeURIComponent(ctx.resumeToken)}`;

  const itemsHtml = itemsTableHtml(
    ctx.items.map((item) => ({
      productName: item.name,
      variantName: null,
      quantity: item.quantity,
      unitPrice: item.price,
      totalPrice: item.price * item.quantity,
    })),
  );

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Complete Your Order</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #f4f5f7; font-family: Arial, Helvetica, sans-serif; line-height: 1.6; color: #333;">
      <center>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; width: 100%; margin: 0 auto;">
          <tr>
            <td style="padding: 16px;" align="center">
              <h1 style="color: #1a3a5c; font-size: 22px; margin: 0;">Iqbal Book Depot</h1>
            </td>
          </tr>
          <tr>
            <td style="background-color: #ffffff; border-radius: 8px; padding: 24px 20px;">
              <h2 style="margin-top: 0; font-size: 19px;">Complete Your Order — Items Still in Your Cart!</h2>
              <p>Hi ${ctx.customerName},</p>
              <p>You're almost there! We noticed you left some items in your cart:</p>
              ${itemsHtml}
              <p style="text-align: right; font-size: 16px;"><strong>Cart Total: Rs. ${ctx.total.toLocaleString("en-PK")}</strong></p>
              <p>Don't miss out! Your items are waiting for you.</p>
              ${buttonHtml(resumeUrl, "Complete Your Order Now")}
              <p style="color: #666; font-size: 13px;">This link takes you back to checkout with all your details saved. It expires in 72 hours.</p>
              <p style="color: #999; font-size: 12px;">Questions? Reply to this email anytime.</p>
              ${footerHtml(true)}
            </td>
          </tr>
        </table>
      </center>
    </body>
    </html>
  `;

  await sendEmail(to, "Complete Your Order — Items Still in Your Cart!", html, "ABANDONED_CART");
};

// ═══════════════════════════════════════════════════════════════
// Spec 041 §10 — XPay customer + ops notifications
// ═══════════════════════════════════════════════════════════════

/**
 * The order fields the XPay customer notifications need — deliberately **narrower
 * than `BankTransferEmailOrder`**: these emails carry no items and no totals, so
 * they cannot be broken by a change to that richer shape.
 */
export interface XPayNotifyOrder {
  orderNumber: string;
  displayNumber?: string | null;
  userId?: string | null;
}

/**
 * Where a customer can act on an order: the account area for a registered
 * customer, the public tracking page for a guest. A guest has no session, so
 * `/user/orders` would only bounce them to a login they cannot complete.
 */
const orderStatusUrl = (order: { orderNumber: string; userId?: string | null }): string =>
  order.userId
    ? `${FRONTEND_URL}/user/orders`
    : `${FRONTEND_URL}/track-order?orderNumber=${encodeURIComponent(humanOrderNumber(order))}`;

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
  const retryUrl = orderStatusUrl(order);

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Payment could not be completed - Order ${humanOrderNumber(order)}</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #f4f5f7; font-family: Arial, Helvetica, sans-serif; line-height: 1.6; color: #333;">
      <center>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; width: 100%; margin: 0 auto;">
          <tr>
            <td style="padding: 16px;" align="center">
              <h1 style="color: #1a3a5c; font-size: 22px; margin: 0;">Iqbal Book Depot</h1>
            </td>
          </tr>
          <tr>
            <td style="background-color: #ffffff; border-radius: 8px; padding: 24px 20px;">
              <h2 style="margin-top: 0; font-size: 19px; color: #b91c1c;">Your payment didn't go through</h2>
              <p>Hi ${ctx.customerName},</p>
              <p>We couldn't complete the online payment for order <strong>${humanOrderNumber(order)}</strong>, so it has not been confirmed.</p>
              <p><strong>Your order is still saved.</strong> You can try again with the same card, or choose another method — cash on delivery and bank transfer are both available.</p>
              ${buttonHtml(retryUrl, "Try Payment Again", "#1a3a5c")}
              <p style="color: #666; font-size: 13px;">If your bank shows a pending charge, it is normally released on its own within a few days; nothing further is needed from you.</p>
              <p>Need help? Email us at ${ADMIN_EMAIL} or reply to this email.</p>
              ${footerHtml()}
            </td>
          </tr>
        </table>
      </center>
    </body>
    </html>
  `;

  await sendEmail(
    ctx.customerEmail,
    `Payment could not be completed — Order ${humanOrderNumber(order)}`,
    html,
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
  const shopUrl = `${FRONTEND_URL}/products`;

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Order ${humanOrderNumber(order)} was cancelled - payment not completed</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #f4f5f7; font-family: Arial, Helvetica, sans-serif; line-height: 1.6; color: #333;">
      <center>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; width: 100%; margin: 0 auto;">
          <tr>
            <td style="padding: 16px;" align="center">
              <h1 style="color: #1a3a5c; font-size: 22px; margin: 0;">Iqbal Book Depot</h1>
            </td>
          </tr>
          <tr>
            <td style="background-color: #ffffff; border-radius: 8px; padding: 24px 20px;">
              <h2 style="margin-top: 0; font-size: 19px;">Your order wasn't completed</h2>
              <p>Hi ${ctx.customerName},</p>
              <p>The online payment for order <strong>${humanOrderNumber(order)}</strong> was never completed, so we have cancelled it and returned the items to stock.</p>
              <p>Nothing was charged for this order. If you still want these items, you can order them again in a couple of minutes:</p>
              ${buttonHtml(shopUrl, "Browse the Store", "#1a3a5c")}
              <p style="color: #666; font-size: 13px;">Stock moves quickly, so an item may sell out before you return — we're sorry for the inconvenience.</p>
              <p>Need help? Email us at ${ADMIN_EMAIL} or reply to this email.</p>
              ${footerHtml()}
            </td>
          </tr>
        </table>
      </center>
    </body>
    </html>
  `;

  await sendEmail(
    ctx.customerEmail,
    `Your order ${humanOrderNumber(order)} was cancelled — payment not completed`,
    html,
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

  await sendEmail(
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

  await sendEmail(
    ADMIN_EMAIL,
    `New ${label.toLowerCase()} request from ${subjectName}`,
    html,
    "INQUIRY_NOTIFICATION",
  );
};
