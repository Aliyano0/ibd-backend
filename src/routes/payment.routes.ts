import { Router } from "express";
import * as paymentController from "@controllers/payment.controller.js";
import * as draftOrderController from "@controllers/draft-order.controller.js";
import { authenticate, requireStaff, optionalAuthenticate } from "@middleware/auth.middleware.js";
import { optionalCsrfProtection } from "@middleware/csrf.middleware.js";
import { validateBody, validateQuery, validateParams } from "@middleware/validate.middleware.js";
import { uploadReceipt } from "@middleware/upload.middleware.js";
import {
  receiptUploadLimiter,
  receiptReUploadLimiter,
  draftOrderLimiter,
  draftLinkLimiter,
  draftReadLimiter,
  xpayIntentLimiter,
  xpayStatusLimiter,
} from "@middleware/rateLimiter.js";
import {
  reUploadReceiptSchema,
  verifyPaymentSchema,
  pendingVerificationQuerySchema,
  verificationHistoryQuerySchema,
  createDraftOrderSchema,
  sendDraftLinkSchema,
  xpayCreateIntentSchema,
  xpayIntentIdParamSchema,
  xpayOrderIdParamSchema,
  xpayOrderStatusQuerySchema,
  xpayStatusQuerySchema,
} from "@validators/payment.validator.js";
import * as xpayController from "@controllers/xpay.controller.js";

const router = Router();

// ============================================
// PAYMENT ROUTES (Spec 023 — Bank Transfer)
// ============================================

// Draft orders — must be registered before /orders/:orderId pattern matches
// `optionalAuthenticate` must run before the limiter so its `skip` can see
// `req.user` (same ordering rule as `guestOrderCreationLimiter`).
router.post(
  "/orders/draft",
  optionalCsrfProtection,
  optionalAuthenticate,
  draftOrderLimiter,
  validateBody(createDraftOrderSchema),
  draftOrderController.saveDraftOrder,
);

router.get("/orders/draft/:token", draftReadLimiter, draftOrderController.getDraftOrder);

// "Continue as guest" on an account's saved checkout (spec 058). The link token is the proof; no cookie is involved.
router.post(
  "/orders/draft/:token/continue-as-guest",
  draftReadLimiter,
  draftOrderController.continueAsGuest,
);

// Guest-initiated "email me my saved checkout" link (Spec 040 §7).
// Public + honeypot-guarded; answers generically whether or not a draft exists.
router.post(
  "/orders/draft/send-link",
  draftLinkLimiter,
  validateBody(sendDraftLinkSchema),
  draftOrderController.sendDraftLink,
);

// Public: bank/wallet account details for checkout
router.get("/payment/bank-details", paymentController.getBankDetails);

// Pre-upload receipt before order placement (guests allowed)
router.post(
  "/payment/receipts",
  receiptUploadLimiter,
  optionalCsrfProtection,
  optionalAuthenticate,
  uploadReceipt,
  paymentController.preUploadReceipt,
);

// Re-upload receipt after payment rejection (guests: guestEmail ownership)
router.post(
  "/orders/:orderId/receipt",
  receiptReUploadLimiter,
  optionalCsrfProtection,
  optionalAuthenticate,
  validateBody(reUploadReceiptSchema),
  paymentController.reUploadReceipt,
);

// Customer's own receipt preview (ownership-checked; guests pass ?guestEmail=)
router.get(
  "/orders/:orderId/receipt/thumbnail",
  optionalAuthenticate,
  paymentController.getReceiptThumbnail,
);

// ============================================
// ADMIN PAYMENT VERIFICATION
// ============================================

router.get(
  "/admin/orders/pending-verification",
  authenticate,
  requireStaff,
  validateQuery(pendingVerificationQuerySchema),
  paymentController.getPendingVerificationOrders,
);

router.post(
  "/admin/orders/:orderId/verify-payment",
  authenticate,
  requireStaff,
  validateBody(verifyPaymentSchema),
  paymentController.verifyPaymentController,
);

router.get(
  "/admin/orders/verification-history",
  authenticate,
  requireStaff,
  validateQuery(verificationHistoryQuerySchema),
  paymentController.getVerificationHistoryController,
);

// ============================================
// XPAY ONLINE PAYMENT ROUTES (Spec 041)
// ============================================

/**
 * Public: publishable configuration for the checkout element (§5.8).
 * Registered first — it must never be matched by a `:param` route.
 */
router.get("/payments/xpay/config", xpayController.getConfig);

/**
 * Order-scoped status (A5/C1). Registered before the PI-keyed route so the two
 * can never be confused — this is the path that survives a page refresh, when the
 * PaymentIntent id is gone.
 *
 * Guests prove ownership with **both** `guestEmail` and `orderNumber` here (§5.2b,
 * §9.4) — the stricter of the two status proofs, because the order id is the one
 * that leaves our systems (URLs, support mail). The schema answers `422` to a
 * half-proof so a client bug is visible rather than reading as a failed ownership
 * check.
 */
router.get(
  "/payments/xpay/order/:orderId/status",
  optionalAuthenticate,
  xpayStatusLimiter,
  validateParams(xpayOrderIdParamSchema),
  validateQuery(xpayOrderStatusQuerySchema),
  xpayController.getOrderStatus,
);

/**
 * Create a PaymentIntent — the only request that starts a payment.
 *
 * `optionalAuthenticate` must run **before** the limiter so its `skip` can see
 * `req.user` (guests are the throttle's target). CSRF is optional for the same
 * reason as the other guest write paths.
 */
router.post(
  "/payments/xpay/intent",
  optionalCsrfProtection,
  optionalAuthenticate,
  xpayIntentLimiter,
  validateBody(xpayCreateIntentSchema),
  xpayController.createIntent,
);

/**
 * Status by PaymentIntent id — a DB read unless `?refresh=1` (§5.2).
 *
 * The email alone is the guest proof on this route (§5.2): the PI id it is addressed
 * by never leaves the tab that created it (A5), so `guestEmail` is a second factor.
 */
router.get(
  "/payments/xpay/:paymentIntentId/status",
  optionalAuthenticate,
  xpayStatusLimiter,
  validateParams(xpayIntentIdParamSchema),
  validateQuery(xpayStatusQuerySchema),
  xpayController.getIntentStatus,
);

export default router;
