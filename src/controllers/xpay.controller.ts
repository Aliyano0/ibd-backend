/**
 * XPay controller (spec 041 §5.1, §5.2, §5.8).
 *
 * Thin by design: every rule lives in `xpay.service.ts` so the HTTP layer cannot
 * drift from what the reconciliation job and the webhook do. Handlers throw typed
 * `ApiError`s and Express 5 forwards the rejection to the error middleware (the
 * convention used by `payment.controller.ts`).
 */

import type { Request, Response } from 'express';
import { XPAY_CONFIG } from '@config/xpay.js';
import { verifyXPayWebhookSignature } from '@services/xpay-signature.service.js';
import * as xpayService from '@services/xpay.service.js';
import { XPAY_WEBHOOK_EVENT_TYPE, XPAY_WEBHOOK_SIGNATURE_HEADER } from '@services/xpay.constants.js';
import logger from '@utils/logger.js';
import { sendSuccess } from '@utils/response.js';
import type { XPayWebhookPayload } from '@services/xpay.service.js';
import type {
  XPayCreateIntentData,
  XPayIntentIdParamData,
  XPayOrderIdParamData,
  XPayStatusQueryData,
} from '@validators/payment.validator.js';

/**
 * `POST /api/v1/payments/xpay/intent` — create a PaymentIntent for an order.
 *
 * The response carries the only two client credentials that may cross to the
 * browser (`clientSecret`, `encryptionKey`) plus publishable values. Nothing else
 * from the gateway leaves this boundary.
 */
export const createIntent = async (req: Request, res: Response): Promise<void> => {
  const body = req.body as XPayCreateIntentData;

  const data = await xpayService.createIntentForOrder({
    orderId: body.orderId,
    paymentMethodSdkValue: body.paymentMethod,
    guestEmail: body.guestEmail,
    orderNumber: body.orderNumber,
    actorUserId: req.user?.id,
  });

  sendSuccess(res, data, 'Payment intent created');
};

/**
 * `GET /api/v1/payments/xpay/order/:orderId/status` — status by **order** (A5/C1).
 *
 * The recovery path: the PaymentIntent id only ever lived in the customer's
 * memory, so after a refresh the panel resolves state from the order instead.
 * Registered before the PI-keyed route to keep the two unambiguous.
 */
export const getOrderStatus = async (req: Request, res: Response): Promise<void> => {
  const { orderId } = req.params as unknown as XPayOrderIdParamData;
  const query = req.query as XPayStatusQueryData;

  const data = await xpayService.getOrderPaymentStatus({
    orderId,
    actorUserId: req.user?.id,
    guestEmail: query.guestEmail,
    refresh: query.refresh,
  });

  sendSuccess(res, data);
};

/**
 * `GET /api/v1/payments/xpay/:paymentIntentId/status` — status by PaymentIntent.
 *
 * A database read unless `?refresh=1`, which performs the breaker-guarded XPay
 * retrieve and applies what it reports (§5.2).
 */
export const getIntentStatus = async (req: Request, res: Response): Promise<void> => {
  const { paymentIntentId } = req.params as unknown as XPayIntentIdParamData;
  const query = req.query as XPayStatusQueryData;

  const data = await xpayService.getIntentStatusForOrder({
    paymentIntentId,
    actorUserId: req.user?.id,
    guestEmail: query.guestEmail,
    refresh: query.refresh,
  });

  sendSuccess(res, data);
};

/**
 * `GET /api/v1/payments/xpay/config` — publishable client configuration (§5.8).
 *
 * **B5 caching:** `private, max-age=60, must-revalidate`. `private` matters most
 * during an incident: with a public/shared cache, flipping `XPAY_ENABLED=false`
 * would leave some shoppers still seeing a dead payment option.
 */
export const getConfig = async (_req: Request, res: Response): Promise<void> => {
  res.set('Cache-Control', 'private, max-age=60, must-revalidate');
  res.set('Vary', 'Accept-Encoding');

  sendSuccess(res, xpayService.getXPayPublicConfig());
};

// ── §5.3 — webhook receiver ──────────────────────────────────────────────────

/**
 * `POST /api/v1/webhooks/xpay` — XPay's payment notification (the authoritative
 * source of truth).
 *
 * No `authenticate` and no CSRF: XPay is a third party, the signature **is** the
 * auth, and the docs explicitly require that no browser-user authentication sits
 * in front of this URL.
 *
 * The response shapes follow §5.3 exactly (`{ received: true }`, `{ error: … }`)
 * because they are the contract with the provider; only the status code really
 * matters to XPay, but keeping them stable makes our own log correlation easy.
 */
export const receiveWebhook = async (req: Request, res: Response): Promise<void> => {
  // ── Fail closed when the webhook secret is missing (§7.3) ─────────────────
  // Verifying nothing and processing nothing is the only safe answer: XPay's
  // retries mean nothing is lost once the secret is restored.
  if (!XPAY_CONFIG.webhookHmacSecret) {
    logger.error(
      'XPAY_WEBHOOK_HMAC_SECRET is not configured — rejecting XPay webhook (fail-closed)',
    );
    res.status(503).json({ success: false, error: 'GATEWAY_MISCONFIGURED' });
    return;
  }

  // ── The raw body must exist (H1); without it we cannot verify anything ────
  const rawBody = req.rawBody;
  if (!rawBody || rawBody.length === 0) {
    logger.error('XPay webhook arrived without a raw body — rejecting', {
      metric: 'xpay.webhook.invalid_signature',
    });
    res.status(400).json({ success: false, error: 'INVALID_SIGNATURE' });
    return;
  }

  const signature = req.get(XPAY_WEBHOOK_SIGNATURE_HEADER);
  const payload = req.body as XPayWebhookPayload;

  // ── Signature verification — both documented recipes, timing-safe ─────────
  if (!verifyXPayWebhookSignature(rawBody, signature, payload)) {
    logger.error('XPay webhook signature verification failed', {
      hasSignatureHeader: Boolean(signature),
      metric: 'xpay.webhook.invalid_signature',
    });
    res.status(400).json({ success: false, error: 'INVALID_SIGNATURE' });
    return;
  }

  // ── Envelope: an unknown type is accepted and ignored (forward-compatible) ─
  if (payload?.type !== XPAY_WEBHOOK_EVENT_TYPE) {
    logger.warn('XPay webhook with an unexpected type — accepted and ignored', {
      type: payload?.type,
    });
    res.status(200).json({ received: true });
    return;
  }

  // ── Environment guard: a stage event must never mutate a live order ───────
  if (payload.mode !== XPAY_CONFIG.mode) {
    logger.error('XPay webhook environment mismatch — refusing to process', {
      payloadMode: payload.mode,
      configuredMode: XPAY_CONFIG.mode,
      metric: 'xpay.webhook.environment_mismatch',
    });
    res.status(400).json({ success: false, error: 'ENVIRONMENT_MISMATCH' });
    return;
  }

  // ── Ledger + dispatch. Returns as soon as the event is accepted (§5.3) ────
  const result = await xpayService.ingestXPayWebhookEvent(payload);

  logger.info('XPay webhook accepted', {
    eventKey: result.eventKey,
    duplicate: result.duplicate,
    applied: result.applied,
    status: payload.status,
    paymentIntentId: payload.payment_intent_id,
  });

  res.status(200).json({ received: true });
};