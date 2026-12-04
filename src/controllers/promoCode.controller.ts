import type { Request, Response, NextFunction } from "express";
import type {
  CreatePromoCodeInput,
  UpdatePromoCodeInput,
  ValidatePromoCodeInput,
} from "@validators/promoCode.validator.js";
import * as promoCodeService from "@services/promoCode.service.js";
import { sendSuccess, sendCreated } from "@utils/response.js";
import { getStringParam } from "@utils/request.js";

// ============================================
// PROMO CODE CONTROLLERS
// ============================================

/**
 * Validate promo code (public endpoint)
 */
export const validatePromoCode = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { code, subtotal } = req.body as ValidatePromoCodeInput;
    const userId = req.user?.id; // Optional - only if authenticated

    const result = await promoCodeService.validatePromoCode(code, subtotal, userId);

    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/**
 * Get all promo codes (admin only)
 */
export const getPromoCodes = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const filters = {
      isActive:
        req.query.isActive === "true" ? true : req.query.isActive === "false" ? false : undefined,
      page: req.query.page ? Number(req.query.page) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    };

    // Remove undefined values
    const cleanFilters = Object.fromEntries(
      Object.entries(filters).filter(([_, v]) => v !== undefined),
    ) as { isActive?: boolean; page?: number; limit?: number };

    const result = await promoCodeService.getPromoCodes(cleanFilters);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/**
 * Get promo code statistics (admin only)
 */
export const getPromoCodeStats = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "promo code ID");
    const stats = await promoCodeService.getPromoCodeStats(id);
    sendSuccess(res, stats);
  } catch (error) {
    next(error);
  }
};

/**
 * Create promo code (admin only)
 */
export const createPromoCode = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const promoCode = await promoCodeService.createPromoCode(req.body as CreatePromoCodeInput);
    sendCreated(res, promoCode, "Promo code created successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Update promo code (admin only)
 */
export const updatePromoCode = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "promo code ID");
    const promoCode = await promoCodeService.updatePromoCode(id, req.body as UpdatePromoCodeInput);
    sendSuccess(res, promoCode, "Promo code updated successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Delete promo code (admin only)
 */
export const deletePromoCode = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "promo code ID");
    await promoCodeService.deletePromoCode(id);
    sendSuccess(res, { success: true }, "Promo code deleted successfully");
  } catch (error) {
    next(error);
  }
};
