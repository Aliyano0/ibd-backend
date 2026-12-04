/**
 * Webhook Controller
 * Handles incoming webhooks from email service providers (Brevo)
 */

import type { Request, Response } from "express";
import crypto from "crypto";
import logger from "@utils/logger.js";
import { prisma } from "@config/database.js";
import type { EmailStatus, Prisma } from "@prisma/client";

const BREVO_WEBHOOK_SECRET = process.env.BREVO_WEBHOOK_SECRET || "";

/**
 * A Brevo email event as it arrives: nothing about it is trusted until checked. Brevo documents `event` and
 * `message-id` as text, `ts` as Unix time in seconds and `reason` as text.
 */
interface BrevoWebhookBody {
  event?: unknown;
  email?: unknown;
  "message-id"?: unknown;
  ts?: unknown;
  reason?: unknown;
}

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

/**
 * Brevo's send API answers with the message id in angle brackets, and that is what `EmailLog` holds; its webhook may
 * send the id with or without them.
 */
const messageIdForms = (messageId: string): string[] => {
  const bare = messageId.replace(/^<|>$/g, "");
  return [bare, `<${bare}>`];
};

/** When the event happened; now, if Brevo's time is missing or unusable. */
const eventTime = (ts: unknown): Date => {
  const date = new Date(Number(ts) * 1000);
  return Number(ts) > 0 && !Number.isNaN(date.getTime()) ? date : new Date();
};

/**
 * Verify Brevo webhook token authentication
 * Brevo sends token as: Authorization: Bearer <token>
 *
 * H3 (Spec 041 §7.3) — this fails **closed** when the secret is absent. It
 * previously logged a warning and `return true`, i.e. accepted unauthenticated
 * webhooks. That is degrading for email open/click tracking and unacceptable the
 * moment the same shape is copied for a *payment* webhook, where anyone who
 * discovers the URL could mark orders as paid. The secret is configured in local
 * and production, so this branch only fires on a genuine misconfiguration —
 * which should be loud, not swallowed.
 */
const verifyBrevoToken = (authHeader: string | undefined): boolean => {
  if (!BREVO_WEBHOOK_SECRET) {
    logger.error("BREVO_WEBHOOK_SECRET is not configured — rejecting Brevo webhook (fail-closed)");
    return false;
  }

  if (!authHeader) {
    logger.warn("Authorization header missing from Brevo webhook");
    return false;
  }

  // Extract token from "Bearer <token>" format
  const parts = authHeader.split(" ");
  if (parts.length !== 2 || parts[0] !== "Bearer") {
    logger.warn("Invalid Authorization header format. Expected: Bearer <token>");
    return false;
  }

  const token = parts[1];

  // Ensure token exists and is not empty
  if (!token) {
    logger.warn("Token is missing in Authorization header");
    return false;
  }

  try {
    // Use timing-safe comparison to prevent timing attacks
    if (token.length !== BREVO_WEBHOOK_SECRET.length) {
      return false;
    }

    return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(BREVO_WEBHOOK_SECRET));
  } catch (error) {
    logger.error("Error verifying Brevo webhook token:", error);
    return false;
  }
};

/**
 * Map Brevo event type to EmailStatus
 */
const mapEventToStatus = (event: string): EmailStatus => {
  const eventMap: Record<string, EmailStatus> = {
    delivered: "DELIVERED",
    opened: "OPENED",
    click: "CLICKED",
    hard_bounce: "BOUNCED",
    soft_bounce: "BOUNCED",
    blocked: "FAILED",
    spam: "COMPLAINED",
    invalid_email: "FAILED",
    deferred: "SENT", // Keep as SENT, will retry
    error: "FAILED",
  };

  return eventMap[event] || "SENT";
};

/**
 * Handle Brevo webhook events
 * POST /api/v1/webhooks/brevo
 */
export const handleBrevoWebhook = async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers["authorization"] as string;

    // Verify webhook token
    if (!verifyBrevoToken(authHeader)) {
      logger.warn("Invalid Brevo webhook token authentication", {
        hasAuthHeader: !!authHeader,
        authHeaderPreview: authHeader ? authHeader.substring(0, 20) + "..." : "missing",
      });
      return res.status(401).json({
        success: false,
        message: "Unauthorized - Invalid webhook token",
      });
    }

    const body = (req.body ?? {}) as BrevoWebhookBody;
    const { event, "message-id": messageId, ts } = body;
    const email = isText(body.email) ? body.email : undefined;
    const reason = isText(body.reason) ? body.reason : undefined;

    // Anything but text must not reach the query: an object as `message-id` would be read as a filter
    if (!isText(event) || !isText(messageId)) {
      // Log the shape, not the payload: an invalid webhook body is
      // attacker-controlled and may carry arbitrary content (M1 / §7.7).
      logger.warn("Invalid Brevo webhook payload", {
        bodyKeys: Object.keys(body),
        hasEvent: !!event,
        hasMessageId: !!messageId,
      });
      return res.status(400).json({
        success: false,
        message: "Invalid payload",
      });
    }

    const timestamp = eventTime(ts);

    // Update email log based on event type
    const status = mapEventToStatus(event);
    const updateData: Prisma.EmailLogUpdateInput = {
      status: status,
    };

    // Set specific timestamp fields based on event
    switch (event) {
      case "delivered":
        updateData.deliveredAt = timestamp;
        break;
      case "opened":
        updateData.openedAt = timestamp;
        break;
      case "click":
        updateData.clickedAt = timestamp;
        break;
      case "hard_bounce":
      case "soft_bounce":
        updateData.bouncedAt = timestamp;
        updateData.errorMessage = reason || "Email bounced";
        break;
      case "blocked":
      case "invalid_email":
      case "error":
        updateData.errorMessage = reason || `Email ${event}`;
        break;
      case "spam":
        updateData.errorMessage = "Marked as spam by recipient";
        break;
    }

    // Update email log in database
    const updatedCount = await prisma.emailLog.updateMany({
      where: { messageId: { in: messageIdForms(messageId) } },
      data: updateData,
    });

    logger.info(`Brevo webhook processed: ${event} for ${email}`, {
      event,
      email,
      messageId,
      updatedCount: updatedCount.count,
    });

    return res.status(200).json({
      success: true,
      message: "Webhook processed",
      processed: updatedCount.count,
    });
  } catch (error) {
    logger.error("Error processing Brevo webhook:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

/**
 * Health check for webhook endpoint
 * GET /api/v1/webhooks/brevo/health
 */
export const webhookHealthCheck = (_req: Request, res: Response) => {
  return res.status(200).json({
    success: true,
    message: "Webhook endpoint is active",
    timestamp: new Date().toISOString(),
  });
};
