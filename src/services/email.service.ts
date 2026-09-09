/**
 * Email Service
 * Handles sending emails using Nodemailer or Brevo
 */

import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import logger from '@utils/logger.js';
import { sendHtmlEmail as sendViaBrevo } from './brevo.service.js';
import { prisma } from '@config/database.js';
import type { EmailType, EmailStatus } from '@prisma/client';

// Email configuration from environment variables
const EMAIL_SERVICE = process.env.EMAIL_SERVICE || 'nodemailer'; // 'nodemailer' or 'brevo'
const EMAIL_HOST = process.env.EMAIL_HOST || 'smtp.gmail.com';
const EMAIL_PORT = parseInt(process.env.EMAIL_PORT || '587');
const EMAIL_SECURE = process.env.EMAIL_SECURE === 'true'; // true for 465, false for other ports
const EMAIL_USER = process.env.EMAIL_USER || '';
const EMAIL_PASSWORD = process.env.EMAIL_PASSWORD || '';
const EMAIL_FROM = process.env.EMAIL_FROM || 'noreply@iqbalbookdepot.com';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'iqbalbookdepot06@gmail.com';
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:3000';

// Create reusable transporter
let transporter: Transporter | null = null;

/**
 * Initialize email transporter
 */
const getTransporter = (): Transporter => {
  if (!transporter) {
    // Check if email is configured
    if (!EMAIL_USER || !EMAIL_PASSWORD) {
      logger.warn('Email credentials not configured. Emails will be logged instead of sent.');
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
  userId?: string
): Promise<void> => {
  try {
    // Route to appropriate email provider
    if (EMAIL_SERVICE === 'brevo') {
      // Use Brevo for email delivery
      await sendViaBrevo(to, subject, html, emailType, userId);
    } else {
      // Use Nodemailer (default, backward compatible)
      await sendViaNodemailer(to, subject, html, emailType, userId);
    }
  } catch (error) {
    // Log error but don't throw - allow registration/password reset to continue
    logger.error('Error sending email (continuing anyway):', error);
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
  userId?: string
): Promise<void> => {
  const transporter = getTransporter();
  let status: EmailStatus = 'SENT';
  let errorMessage: string | null = null;

  // If email is not configured, just log the email
  if (!EMAIL_USER || !EMAIL_PASSWORD) {
    logger.info('Email would be sent via Nodemailer (not configured):', {
      to,
      subject,
      html: html.substring(0, 200) + '...',
    });
    status = 'FAILED';
    errorMessage = 'Email credentials not configured';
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
      logger.error('Error sending email via Nodemailer:', error);
      status = 'FAILED';
      errorMessage = error instanceof Error ? error.message : 'Unknown error';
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
    logger.error('Failed to log email to database:', logError);
  }
};

/**
 * Send verification email
 */
export const sendVerificationEmail = async (email: string, token: string, userId?: string): Promise<void> => {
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

  await sendEmail(email, 'Verify Your Email - Iqbal Book Depot', html, 'VERIFICATION', userId);
};

/**
 * Send password reset email
 */
export const sendPasswordResetEmail = async (email: string, token: string, userId?: string): Promise<void> => {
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

  await sendEmail(email, 'Reset Your Password - Iqbal Book Depot', html, 'PASSWORD_RESET', userId);
};

/**
 * Send welcome email (after email verification)
 */
export const sendWelcomeEmail = async (email: string, fullName: string, userId?: string): Promise<void> => {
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

  await sendEmail(email, 'Welcome to Iqbal Book Depot! 🎉', html, 'WELCOME', userId);
};

/**
 * Order Receipt Data Interface
 */
interface OrderReceiptData {
  orderId: string;
  orderNumber: string;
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
  }>;
  subtotal: number;
  total: number;
  paymentMethod: string;
  shippingAddress: {
    fullName: string;
    phoneNumber: string;
    addressLine1: string;
    addressLine2?: string;
    city: string;
    postalCode: string;
    country: string;
  };
}

/**
 * Format address for email display
 */
const formatAddress = (address: OrderReceiptData['shippingAddress']): string => {
  const parts = [
    address.fullName,
    address.phoneNumber,
    address.addressLine1,
    address.addressLine2,
    `${address.city}, ${address.postalCode}`,
    address.country,
  ];
  return parts.filter(Boolean).join('<br>');
};

/**
 * Format currency (PKR)
 */
const formatCurrency = (amount: number): string => {
  return `Rs. ${amount.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/**
 * Send admin order notification email
 */
export const sendAdminOrderNotification = async (
  orderData: OrderReceiptData
): Promise<void> => {
  const adminOrderUrl = `${FRONTEND_URL}/admin/orders/${orderData.orderId}`;
  const totalItems = orderData.items.reduce((sum, item) => sum + item.quantity, 0);
  const customerType = orderData.userId ? 'Registered Customer' : 'Guest Order';

  // Generate items HTML for admin
  const itemsHtml = orderData.items
    .map(
      (item) => {
        const variantInfo = item.variantName
          ? `<div style="margin-top: 4px; font-size: 13px; color: #666; font-weight: 500;">
              ${item.variantName}
            </div>`
          : '';

        const variantChips = item.variantAttributes && Object.keys(item.variantAttributes).length > 0
          ? `<div style="margin-top: 6px;">
              ${Object.entries(item.variantAttributes)
                .map(([key, value]) =>
                  `<span style="display: inline-block; font-size: 11px; color: #555; background-color: #f3f4f6; padding: 2px 8px; border-radius: 4px; margin-right: 4px; margin-top: 2px;">${key}: ${value}</span>`
                )
                .join('')}
            </div>`
          : '';

        return `
    <tr>
      <td style="padding: 12px; border-bottom: 1px solid #eee;">
        <strong>${item.name}</strong>
        ${variantInfo}
        <span style="font-size: 12px; color: #666;">SKU: ${item.sku}</span>
        ${variantChips}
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
      }
    )
    .join('');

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
          <div class="order-number">Order #${orderData.orderNumber}</div>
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
            <span class="customer-type-badge ${orderData.userId ? 'badge-registered' : 'badge-guest'}">
              ${orderData.userId ? '✓ Registered Customer' : '👤 Guest Order'}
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
            ${orderData.userId ? `<div class="customer-box" style="margin-top: 10px; background-color: #d4edda;">
              <strong>Customer ID:</strong><br>${orderData.userId}
            </div>` : ''}
          </div>

          <!-- Payment Information -->
          <div class="info-section">
            <div class="info-label">💳 Payment Details</div>
            <div class="info-value">
              <strong>Payment Method:</strong> ${orderData.paymentMethod}<br>
              <strong>Payment Status:</strong> <span style="color: ${orderData.paymentMethod === 'Cash on Delivery' ? '#ffc107' : '#28a745'}; font-weight: bold;">
                ${orderData.paymentMethod === 'Cash on Delivery' ? '💰 COLLECT ON DELIVERY' : '✓ CONFIRMED'}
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
                <td style="text-align: right;"><strong>FREE</strong></td>
              </tr>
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
            <a href="${adminOrderUrl}" class="button">📋 View & Manage Order #${orderData.orderNumber}</a>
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
    `🚨 NEW ORDER #${orderData.orderNumber} - Action Required`,
    html,
    'ORDER_CONFIRMATION',
    undefined // No userId for admin notifications
  );
};

/**
 * Send order receipt email
 */
export const sendOrderReceiptEmail = async (
  email: string,
  orderData: OrderReceiptData
): Promise<void> => {
  // Guest orders go to track-order page, authenticated orders go to their order history
  const orderUrl = orderData.userId
    ? `${FRONTEND_URL}/user` // Authenticated users can view in their profile
    : `${FRONTEND_URL}/track-order`; // Guest users use tracking page

  // Generate items HTML
  const itemsHtml = orderData.items
    .map(
      (item) => {
        const variantInfo = item.variantName
          ? `<div style="margin-top: 4px; font-size: 13px; color: #666; font-weight: 500;">
              ${item.variantName}
            </div>`
          : '';

        const variantChips = item.variantAttributes && Object.keys(item.variantAttributes).length > 0
          ? `<div style="margin-top: 6px;">
              ${Object.entries(item.variantAttributes)
                .map(([key, value]) =>
                  `<span style="display: inline-block; font-size: 11px; color: #555; background-color: #f3f4f6; padding: 2px 8px; border-radius: 4px; margin-right: 4px; margin-top: 2px;">${key}: ${value}</span>`
                )
                .join('')}
            </div>`
          : '';

        return `
    <tr>
      <td style="padding: 12px; border-bottom: 1px solid #eee;">
        <strong>${item.name}</strong>
        ${variantInfo}
        <span style="font-size: 12px; color: #666;">SKU: ${item.sku}</span>
        ${variantChips}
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
      }
    )
    .join('');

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
        Your order #${orderData.orderNumber} has been confirmed. Total: ${formatCurrency(orderData.total)}. Thank you for shopping with us!
      </div>
      <div class="container">
        <div class="header">
          <div class="logo">📚 Iqbal Book Depot</div>
          <div class="success-badge">✓ Order Confirmed</div>
          <div class="order-number">Order #${orderData.orderNumber}</div>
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
              <td style="text-align: right;">FREE</td>
            </tr>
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
    `Order Confirmation #${orderData.orderNumber} - Iqbal Book Depot`,
    html,
    'ORDER_CONFIRMATION',
    orderData.userId
  );
};
