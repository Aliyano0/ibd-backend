import type { Request, Response, NextFunction } from 'express';
import { sendCreated, sendSuccess } from '@utils/response.js';
import logger from '@utils/logger.js';
import { getStringParam } from '@utils/request.js';
import type { CreateDraftOrderData } from '@validators/payment.validator.js';
import { createOrUpdateDraft, resumeDraft } from '@services/draft-order.service.js';

// ============================================
// DRAFT ORDER CONTROLLERS (Spec 023)
// ============================================

/**
 * Create/update a draft order (abandoned checkout recovery).
 * Auth optional — guests identified by guestEmail in the body.
 */
export const saveDraftOrder = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    // Honeypot (existing convention — silently reject bots)
    const honeypotValue: string | undefined = (req.body as CreateDraftOrderData)._honeypot;
    if (honeypotValue) {
      logger.warn('[Security] Honeypot triggered on draft save', { ip: req.ip });
      res.status(400).json({ success: false, message: 'Invalid submission' });
      return;
    }

    const userId = req.user?.id;
    const data = req.body as CreateDraftOrderData;

    const result = await createOrUpdateDraft(data, userId);
    sendCreated(res, result, 'Draft order saved');
  } catch (error) {
    next(error);
  }
};

/**
 * Resume a draft order by token — returns prefill data plus a server-side
 * re-validated snapshot (current prices/stock/promo/shipping) and a change report.
 */
export const getDraftOrder = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const token = getStringParam(req.params.token, 'resume token');
    const result = await resumeDraft(token);
    sendSuccess(res, result);
  } catch (error) {
    // Expired drafts return 410 Gone so the frontend can offer a fresh checkout
    if (error instanceof Error && 'expired' in error && (error as { expired: boolean }).expired) {
      res.status(410).json({
        success: false,
        message: 'This checkout link has expired. Links are valid for 72 hours.',
        data: { expired: true },
      });
      return;
    }
    next(error);
  }
};
