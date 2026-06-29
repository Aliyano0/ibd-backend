/**
 * Email Service
 * Handles sending emails using Nodemailer
 */

import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import logger from '@utils/logger.js';

// Email configuration from environment variables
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
 * Send email
 */
const sendEmail = async (to: string, subject: string, html: string): Promise<void> => {
  try {
    const transporter = getTransporter();

    // If email is not configured, just log the email
    if (!EMAIL_USER || !EMAIL_PASSWORD) {
      logger.info('Email would be sent (not configured):', {
        to,
        subject,
        html: html.substring(0, 200) + '...',
      });
      return;
    }

    const mailOptions = {
      from: `"Iqbal Book Depot" <${EMAIL_FROM}>`,
      to,
      subject,
      html,
    };

    await transporter.sendMail(mailOptions);
    logger.info(`Email sent successfully to ${to}: ${subject}`);
  } catch (error) {
    // Log error but don't throw - allow registration/password reset to continue
    logger.error('Error sending email (continuing anyway):', error);
    logger.warn(`Email to ${to} failed but operation will continue. Subject: ${subject}`);
  }
};

/**
 * Send verification email
 */
export const sendVerificationEmail = async (email: string, token: string): Promise<void> => {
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

  await sendEmail(email, 'Verify Your Email - Iqbal Book Depot', html);
};

/**
 * Send password reset email
 */
export const sendPasswordResetEmail = async (email: string, token: string): Promise<void> => {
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

  await sendEmail(email, 'Reset Your Password - Iqbal Book Depot', html);
};

/**
 * Send welcome email (after email verification)
 */
export const sendWelcomeEmail = async (email: string, fullName: string): Promise<void> => {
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

  await sendEmail(email, 'Welcome to Iqbal Book Depot! 🎉', html);
};
