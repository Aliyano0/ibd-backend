/**
 * Brevo Email Service
 * Handles sending transactional emails via Brevo (formerly Sendinblue)
 */

import { BrevoClient } from "@getbrevo/brevo";
import logger from "@utils/logger.js";
import { prisma } from "@config/database.js";
import type { EmailType, EmailStatus } from "@prisma/client";

const BREVO_API_KEY = process.env.BREVO_API_KEY || "";
const EMAIL_FROM = process.env.EMAIL_FROM || "noreply@iqbalbookdepot.com";
const EMAIL_FROM_NAME = process.env.EMAIL_FROM_NAME || "Iqbal Book Depot";

// Brevo template IDs (to be configured in Brevo dashboard)
export const BREVO_TEMPLATES = {
  VERIFICATION: parseInt(process.env.BREVO_TEMPLATE_VERIFICATION || "0"),
  PASSWORD_RESET: parseInt(process.env.BREVO_TEMPLATE_PASSWORD_RESET || "0"),
  WELCOME: parseInt(process.env.BREVO_TEMPLATE_WELCOME || "0"),
  ORDER_CONFIRMATION: parseInt(process.env.BREVO_TEMPLATE_ORDER_CONFIRMATION || "0"),
};

// Initialize Brevo client
let brevoClient: BrevoClient | null = null;

/**
 * Get or initialize Brevo client
 */
const getBrevoClient = (): BrevoClient => {
  if (!brevoClient) {
    if (!BREVO_API_KEY) {
      logger.warn("Brevo API key not configured. Emails will be logged instead of sent.");
    }

    brevoClient = new BrevoClient({
      apiKey: BREVO_API_KEY,
      timeoutInSeconds: 5,
      maxRetries: 1,
    });
  }

  return brevoClient;
};

/**
 * Send transactional email using Brevo template
 */
export const sendTransactionalEmail = async (
  to: string,
  templateId: number,
  params: Record<string, unknown>,
): Promise<string | null> => {
  try {
    const client = getBrevoClient();

    // If Brevo is not configured, just log the email
    if (!BREVO_API_KEY) {
      logger.info("Brevo email would be sent (not configured):", {
        to,
        templateId,
        params: Object.keys(params),
      });
      return null;
    }

    // Validate template ID
    if (!templateId || templateId === 0) {
      logger.warn(`Invalid Brevo template ID: ${templateId}. Email not sent to ${to}`);
      return null;
    }

    // Send email using template
    const response = await client.transactionalEmails.sendTransacEmail({
      to: [{ email: to }],
      templateId: templateId,
      params: params,
      sender: {
        email: EMAIL_FROM,
        name: EMAIL_FROM_NAME,
      },
    });

    logger.info(`Email sent via Brevo successfully`, {
      to,
      templateId,
      messageId: response.messageId,
    });

    return response.messageId || null;
  } catch (error) {
    // Log error but don't throw - allow operations to continue
    logger.error("Error sending email via Brevo (continuing anyway):", error);
    logger.warn(`Email to ${to} failed but operation will continue. Template ID: ${templateId}`);
    return null;
  }
};

/**
 * Send HTML email without template (fallback method)
 */
export const sendHtmlEmail = async (
  to: string,
  subject: string,
  html: string,
  emailType: EmailType,
  userId?: string,
): Promise<string | null> => {
  let messageId: string | null = null;
  let status: EmailStatus = "SENT";
  let errorMessage: string | null = null;

  try {
    const client = getBrevoClient();

    // If Brevo is not configured, just log the email
    if (!BREVO_API_KEY) {
      logger.info("Brevo email would be sent (not configured):", {
        to,
        subject,
        html: html.substring(0, 200) + "...",
      });
      status = "FAILED";
      errorMessage = "Brevo API key not configured";
    } else {
      // Send email with HTML content
      const response = await client.transactionalEmails.sendTransacEmail({
        to: [{ email: to }],
        subject: subject,
        htmlContent: html,
        sender: {
          email: EMAIL_FROM,
          name: EMAIL_FROM_NAME,
        },
      });

      messageId = response.messageId || null;

      logger.info(`HTML email sent via Brevo successfully`, {
        to,
        subject,
        messageId: messageId,
      });
    }
  } catch (error) {
    // Log error but don't throw - allow operations to continue
    logger.error("Error sending HTML email via Brevo (continuing anyway):", error);
    logger.warn(`Email to ${to} failed but operation will continue. Subject: ${subject}`);
    status = "FAILED";
    errorMessage = error instanceof Error ? error.message : "Unknown error";
  }

  // Log email to database
  try {
    await prisma.emailLog.create({
      data: {
        userId: userId || null,
        email: to,
        emailType: emailType,
        subject: subject,
        messageId: messageId,
        status: status,
        errorMessage: errorMessage,
      },
    });
  } catch (logError) {
    // Don't fail if logging fails
    logger.error("Failed to log email to database:", logError);
  }

  return messageId;
};
