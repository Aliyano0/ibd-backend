/**
 * Webhook Routes
 * Routes for handling incoming webhooks from external services
 */

import { Router } from "express";
import { handleBrevoWebhook, webhookHealthCheck } from "@controllers/webhook.controller.js";
import { receiveWebhook } from "@controllers/xpay.controller.js";
import { XPAY_CONFIG } from "@config/xpay.js";
import { enforceBodySizeLimit } from "@middleware/raw-body.middleware.js";
import { xpayWebhookLimiter } from "@middleware/rateLimiter.js";

const router = Router();

/**
 * POST /api/v1/webhooks/brevo
 * Handle Brevo email event webhooks
 * Public endpoint (verified via signature)
 */
router.post("/brevo", handleBrevoWebhook);

/**
 * GET /api/v1/webhooks/brevo/health
 * Health check for webhook endpoint
 */
router.get("/brevo/health", webhookHealthCheck);

/**
 * POST /api/v1/webhooks/xpay
 * XPay payment notifications (Spec 041 §5.3 — the authoritative payment event).
 *
 * No `authenticate` and no CSRF: XPay is a third party, the HMAC `x-signature`
 * header *is* the auth, and the docs require that no browser-user authentication
 * sits in front of this URL.
 *
 * `enforceBodySizeLimit` (B6) is route-scoped because the documented payload is
 * under 4 KB and this endpoint is public and unauthenticated. The limiter is
 * deliberately generous (300/min) — a limiter must never be the reason a
 * payment notification is dropped.
 */
router.post(
  "/xpay",
  enforceBodySizeLimit(XPAY_CONFIG.webhookMaxBodyBytes),
  xpayWebhookLimiter,
  receiveWebhook,
);

export default router;
