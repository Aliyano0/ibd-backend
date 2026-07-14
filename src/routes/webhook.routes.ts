/**
 * Webhook Routes
 * Routes for handling incoming webhooks from external services
 */

import { Router } from 'express';
import { handleBrevoWebhook, webhookHealthCheck } from '@controllers/webhook.controller.js';

const router = Router();

/**
 * POST /api/v1/webhooks/brevo
 * Handle Brevo email event webhooks
 * Public endpoint (verified via signature)
 */
router.post('/brevo', handleBrevoWebhook);

/**
 * GET /api/v1/webhooks/brevo/health
 * Health check for webhook endpoint
 */
router.get('/brevo/health', webhookHealthCheck);

export default router;
