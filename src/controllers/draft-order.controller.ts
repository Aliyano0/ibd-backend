import type { Request, Response, NextFunction } from "express";
import { sendCreated, sendSuccess } from "@utils/response.js";
import logger from "@utils/logger.js";
import { getStringParam } from "@utils/request.js";
import type { CreateDraftOrderData, SendDraftLinkData } from "@validators/payment.validator.js";
import {
  continueDraftAsGuest,
  createOrUpdateDraft,
  resumeDraft,
  sendDraftResumeLink,
} from "@services/draft-order.service.js";
import { ipForLog } from "@utils/ip-for-log.js";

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
      logger.warn("[Security] Honeypot triggered on draft save", { ip: ipForLog(req.ip) });
      res.status(400).json({ success: false, message: "Invalid submission" });
      return;
    }

    const userId = req.user?.id;
    const data = req.body as CreateDraftOrderData;

    const result = await createOrUpdateDraft(data, userId);
    sendCreated(res, result, "Draft order saved");
  } catch (error) {
    next(error);
  }
};

/**
 * "Email me my saved checkout" (Spec 040 §7) — guest-initiated resume link.
 *
 * Always answers with the same generic message: whether or not a draft exists for
 * the submitted address must not be observable, or the endpoint becomes an
 * account-enumeration oracle. The honeypot is answered the same way so bots learn
 * nothing from it either.
 */
export const sendDraftLink = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const honeypotValue: string | undefined = (req.body as SendDraftLinkData)._honeypot;
    const genericMessage = "If a saved checkout exists for that address, we've emailed you a link.";

    if (honeypotValue) {
      logger.warn("[Security] Honeypot triggered on draft link request", { ip: ipForLog(req.ip) });
      sendSuccess(res, null, genericMessage);
      return;
    }

    await sendDraftResumeLink((req.body as SendDraftLinkData).email);
    sendSuccess(res, null, genericMessage);
  } catch (error) {
    next(error);
  }
};

/** Expired drafts return 410 Gone so the frontend can offer a fresh checkout. True when it answered. */
const answeredExpired = (error: unknown, res: Response): boolean => {
  if (error instanceof Error && "expired" in error && (error as { expired: boolean }).expired) {
    res.status(410).json({
      success: false,
      message: "This checkout link has expired. Links are valid for 72 hours.",
      data: { expired: true },
    });
    return true;
  }
  return false;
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
    const token = getStringParam(req.params.token, "resume token");
    const result = await resumeDraft(token);
    sendSuccess(res, result);
  } catch (error) {
    if (answeredExpired(error, res)) return;
    next(error);
  }
};

/**
 * "Continue as guest" on a checkout saved on an account (spec 058). Public: the secret link token is the proof, the
 * same one that reads the checkout.
 */
export const continueAsGuest = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    await continueDraftAsGuest(getStringParam(req.params.token, "resume token"));
    sendSuccess(res, null, "Continuing as guest");
  } catch (error) {
    if (answeredExpired(error, res)) return;
    next(error);
  }
};
