import { Router } from 'express';
import * as orderController from '@controllers/order.controller.js';
import { authenticate, requireAdmin, optionalAuthenticate } from '@middleware/auth.middleware.js';
import { optionalCsrfProtection } from '@middleware/csrf.middleware.js';
import { validateBody, validateQuery } from '@middleware/validate.middleware.js';
import {
  createOrderSchema,
  updateOrderStatusSchema,
  updateOrderPaymentStatusSchema,
  cancelOrderSchema,
  orderQuerySchema,
  trackOrderSchema,
} from '@validators/order.validator.js';
import { guestOrderTrackingLimiter, guestOrderCreationLimiter } from '@middleware/rateLimiter.js';

const router = Router();

// ============================================
// ORDER ROUTES
// ============================================

// User routes (authenticated or guest)
router.post(
  '/orders',
  guestOrderCreationLimiter,  // Rate limit order creation
  optionalCsrfProtection,     // CSRF protection (enforced for guest orders)
  optionalAuthenticate,       // Allow both authenticated and guest orders
  validateBody(createOrderSchema),
  orderController.createOrder,
);

// Guest order tracking (public endpoint)
router.post(
  '/orders/track',
  guestOrderTrackingLimiter,  // Rate limit tracking requests
  validateBody(trackOrderSchema),
  orderController.trackGuestOrder,
);

router.get(
  '/orders',
  authenticate,
  validateQuery(orderQuerySchema),
  orderController.getUserOrders,
);

router.get('/orders/:orderId', authenticate, orderController.getOrderById);

router.post(
  '/orders/:orderId/cancel',
  authenticate,
  validateBody(cancelOrderSchema),
  orderController.cancelOrder,
);

// Admin routes
router.get(
  '/admin/orders',
  authenticate,
  requireAdmin,
  validateQuery(orderQuerySchema),
  orderController.getAllOrders,
);

router.put(
  '/admin/orders/:orderId/status',
  authenticate,
  requireAdmin,
  validateBody(updateOrderStatusSchema),
  orderController.updateOrderStatus,
);

router.put(
  '/admin/orders/:orderId/payment-status',
  authenticate,
  requireAdmin,
  validateBody(updateOrderPaymentStatusSchema),
  orderController.updateOrderPaymentStatus,
);

export default router;
