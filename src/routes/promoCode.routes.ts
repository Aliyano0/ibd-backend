import { Router } from "express";
import * as promoCodeController from "@controllers/promoCode.controller.js";
import { authenticate, requireAdmin, optionalAuthenticate } from "@middleware/auth.middleware.js";
import { validateBody, validateQuery } from "@middleware/validate.middleware.js";
import {
  validatePromoCodeSchema,
  createPromoCodeSchema,
  updatePromoCodeSchema,
  promoCodeQuerySchema,
} from "@validators/promoCode.validator.js";
import rateLimit from "express-rate-limit";

const router = Router();

// Rate limiter for promo code validation (prevent abuse)
const promoValidationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // 10 validation attempts per window
  message: "Too many promo code validation attempts. Please try again later.",
  standardHeaders: true,
  legacyHeaders: false,
});

// ============================================
// PROMO CODE ROUTES
// ============================================

// Public endpoint - validate promo code
router.post(
  "/promo-codes/validate",
  promoValidationLimiter,
  optionalAuthenticate, // Optional auth to check per-user limits
  validateBody(validatePromoCodeSchema),
  promoCodeController.validatePromoCode,
);

// Admin routes
router.get(
  "/admin/promo-codes",
  authenticate,
  requireAdmin,
  validateQuery(promoCodeQuerySchema),
  promoCodeController.getPromoCodes,
);

router.get(
  "/admin/promo-codes/:id/stats",
  authenticate,
  requireAdmin,
  promoCodeController.getPromoCodeStats,
);

router.post(
  "/admin/promo-codes",
  authenticate,
  requireAdmin,
  validateBody(createPromoCodeSchema),
  promoCodeController.createPromoCode,
);

router.put(
  "/admin/promo-codes/:id",
  authenticate,
  requireAdmin,
  validateBody(updatePromoCodeSchema),
  promoCodeController.updatePromoCode,
);

router.delete(
  "/admin/promo-codes/:id",
  authenticate,
  requireAdmin,
  promoCodeController.deletePromoCode,
);

export default router;
