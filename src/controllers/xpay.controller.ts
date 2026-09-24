/**
 * XPay controller (spec 041 §5.1, §5.2, §5.8).
 *
 * Thin by design: every rule lives in `xpay.service.ts` so the HTTP layer cannot
 * drift from what the reconciliation job and the webhook do. Handlers throw typed
 * `ApiError`s and Express 5 forwards the rejection to the error middleware (the
 * convention used by `payment.controller.ts`).
 */

import type { Request, Response } from 'express';
import * as xpayService from '@services/xpay.service.js';
import { sendSuccess } from '@utils/response.js';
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