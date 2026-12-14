import { Router } from "express";
import * as shippingMethodController from "@controllers/shippingMethod.controller.js";
import { authenticate, authorize } from "@middleware/auth.middleware.js";
import { validateBody } from "@middleware/validate.middleware.js";
import { cachePublicResponse } from "@utils/public-cache.js";
import {
  createShippingMethodSchema,
  updateShippingMethodSchema,
  updateShippingRatesSchema,
} from "@validators/shippingMethod.validator.js";

const router = Router();

// ============================================
// PUBLIC ROUTES
// ============================================

/**
 * @route   GET /api/v1/shipping-methods
 * @desc    Get active shipping methods
 * @access  Public (served from the public cache, spec 050)
 */
router.get("/", cachePublicResponse(), shippingMethodController.getActiveShippingMethods);

/**
 * @route   GET /api/v1/shipping-methods/:id
 * @desc    Get shipping method by ID
 * @access  Public
 */
router.get("/:id", shippingMethodController.getShippingMethodById);

// ============================================
// ADMIN ROUTES
// ============================================

/**
 * @route   GET /api/v1/shipping-methods/admin/all
 * @desc    Get all shipping methods (including inactive)
 * @access  Admin
 */
router.get(
  "/admin/all",
  authenticate,
  authorize("ADMIN"),
  shippingMethodController.getAllShippingMethods,
);

/**
 * @route   POST /api/v1/shipping-methods/admin
 * @desc    Create new shipping method
 * @access  Admin
 */
router.post(
  "/admin",
  authenticate,
  authorize("ADMIN"),
  validateBody(createShippingMethodSchema),
  shippingMethodController.createShippingMethod,
);

/**
 * @route   PUT /api/v1/shipping-methods/admin/:id
 * @desc    Update shipping method
 * @access  Admin
 */
router.put(
  "/admin/:id",
  authenticate,
  authorize("ADMIN"),
  validateBody(updateShippingMethodSchema),
  shippingMethodController.updateShippingMethod,
);

/**
 * @route   PUT /api/v1/shipping-methods/admin/:id/rates
 * @desc    Replace a method's charges for the regions outside Karachi (spec 063)
 * @access  Admin
 */
router.put(
  "/admin/:id/rates",
  authenticate,
  authorize("ADMIN"),
  validateBody(updateShippingRatesSchema),
  shippingMethodController.updateShippingRates,
);

/**
 * @route   DELETE /api/v1/shipping-methods/admin/:id
 * @desc    Delete shipping method
 * @access  Admin
 */
router.delete(
  "/admin/:id",
  authenticate,
  authorize("ADMIN"),
  shippingMethodController.deleteShippingMethod,
);

export default router;
