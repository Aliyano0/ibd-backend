import { Router } from "express";
import * as orderController from "@controllers/order.controller.js";
import * as quoteController from "@controllers/quote.controller.js";
import { authenticate, requireStaff, optionalAuthenticate } from "@middleware/auth.middleware.js";
import { optionalCsrfProtection } from "@middleware/csrf.middleware.js";
import { validateBody, validateQuery } from "@middleware/validate.middleware.js";
import {
  createOrderSchema,
  createManualOrderSchema,
  updateOrderStatusSchema,
  updateOrderPaymentStatusSchema,
  cancelOrderSchema,
  orderQuerySchema,
  trackOrderSchema,
  markItemWrappedSchema,
  upsertShipmentSchema,
} from "@validators/order.validator.js";
import { quoteSchema } from "@validators/quote.validator.js";
import {
  guestOrderTrackingLimiter,
  guestOrderTrackingEmailLimiter,
  guestOrderCreationLimiter,
  manualOrderLimiter,
  quoteLimiter,
  quotePromoGuessLimiter,
} from "@middleware/rateLimiter.js";

const router = Router();

// ============================================
// ORDER ROUTES
// ============================================

// User routes (authenticated or guest)
router.post(
  "/orders",
  guestOrderCreationLimiter, // Rate limit order creation
  optionalCsrfProtection, // CSRF protection (enforced for guest orders)
  optionalAuthenticate, // Allow both authenticated and guest orders
  validateBody(createOrderSchema),
  orderController.createOrder,
);

// Price quote (spec 057 §8): prices a cart without placing an order. Public; a signed-in customer's
// per-user promo limit is honoured. Declared before any `/orders/:orderId` route.
router.post(
  "/orders/quote",
  quoteLimiter,
  quotePromoGuessLimiter,
  optionalAuthenticate,
  validateBody(quoteSchema),
  quoteController.quote,
);

// Guest order tracking (public endpoint)
router.post(
  "/orders/track",
  guestOrderTrackingLimiter, // Rate limit tracking requests (per IP)
  validateBody(trackOrderSchema),
  guestOrderTrackingEmailLimiter, // …and failed lookups per email (spec 046); after validation so the key is a clean email
  orderController.trackGuestOrder,
);

router.get("/orders", authenticate, validateQuery(orderQuerySchema), orderController.getUserOrders);

router.get("/orders/:orderId", authenticate, orderController.getOrderById);

router.post(
  "/orders/:orderId/cancel",
  authenticate,
  validateBody(cancelOrderSchema),
  orderController.cancelOrder,
);

// Admin routes
// Spec 057 §9: the same quote for the manual order screen. Staff may price a hidden product or option.
router.post(
  "/admin/orders/quote",
  authenticate,
  requireStaff,
  quoteLimiter,
  validateBody(quoteSchema),
  quoteController.staffQuote,
);

// Spec 054 §4.3: staff manual order, required Idempotency-Key, per-user rate limit
router.post(
  "/admin/orders",
  authenticate,
  requireStaff,
  manualOrderLimiter,
  validateBody(createManualOrderSchema),
  orderController.createManualOrder,
);

router.get(
  "/admin/orders",
  authenticate,
  requireStaff,
  validateQuery(orderQuerySchema),
  orderController.getAllOrders,
);

// Spec 055 §3 — declared before any `/admin/orders/:orderId` route that could swallow it.
router.get(
  "/admin/orders/courier-names",
  authenticate,
  requireStaff,
  orderController.listCourierNames,
);

router.put(
  "/admin/orders/:orderId/status",
  authenticate,
  requireStaff,
  validateBody(updateOrderStatusSchema),
  orderController.updateOrderStatus,
);

// Spec 055 §5 — save/edit a shipment, or add a re-send with ?newShipment=true.
router.put(
  "/admin/orders/:orderId/shipment",
  authenticate,
  requireStaff,
  validateBody(upsertShipmentSchema),
  orderController.upsertShipment,
);

router.patch(
  "/admin/orders/:orderId/items/:itemId/wrapped",
  authenticate,
  requireStaff,
  validateBody(markItemWrappedSchema),
  orderController.setOrderItemWrapped,
);

router.put(
  "/admin/orders/:orderId/payment-status",
  authenticate,
  requireStaff,
  validateBody(updateOrderPaymentStatusSchema),
  orderController.updateOrderPaymentStatus,
);

export default router;
