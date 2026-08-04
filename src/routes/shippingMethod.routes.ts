import { Router } from 'express';
import * as shippingMethodController from '@controllers/shippingMethod.controller.js';
import { authenticate, authorize } from '@middleware/auth.middleware.js';

const router = Router();

// ============================================
// PUBLIC ROUTES
// ============================================

/**
 * @route   GET /api/v1/shipping-methods
 * @desc    Get active shipping methods
 * @access  Public
 */
router.get('/', shippingMethodController.getActiveShippingMethods);

/**
 * @route   GET /api/v1/shipping-methods/:id
 * @desc    Get shipping method by ID
 * @access  Public
 */
router.get('/:id', shippingMethodController.getShippingMethodById);

// ============================================
// ADMIN ROUTES
// ============================================

/**
 * @route   GET /api/v1/admin/shipping-methods
 * @desc    Get all shipping methods (including inactive)
 * @access  Admin
 */
router.get(
  '/admin/all',
  authenticate,
  authorize('ADMIN'),
  shippingMethodController.getAllShippingMethods
);

export default router;
