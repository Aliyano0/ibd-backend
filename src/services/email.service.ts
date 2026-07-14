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
 * Send order receipt email
 */
export const sendOrderReceiptEmail = async (
  email: string,
  orderData: OrderReceiptData
): Promise<void> => {
  const orderUrl = `${FRONTEND_URL}/orders/${orderData.orderNumber}`;

  // Generate items HTML
  const itemsHtml = orderData.items
    .map(
      (item) => `
    <tr>
      <td style="padding: 12px; border-bottom: 1px solid #eee;">
        <strong>${item.name}</strong><br>
        <span style="font-size: 12px; color: #666;">SKU: ${item.sku}</span>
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
  `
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
