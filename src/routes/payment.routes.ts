import { Router } from 'express';
import * as paymentController from '@controllers/payment.controller.js';
import * as draftOrderController from '@controllers/draft-order.controller.js';
import { authenticate, requireAdmin, optionalAuthenticate } from '@middleware/auth.middleware.js';
import { optionalCsrfProtection } from '@middleware/csrf.middleware.js';
import { validateBody, validateQuery } from '@middleware/validate.middleware.js';
import { uploadReceipt } from '@middleware/upload.middleware.js';
import {
  receiptUploadLimiter,
  receiptReUploadLimiter,
  draftOrderLimiter,
  draftLinkLimiter,
} from '@middleware/rateLimiter.js';
import {
  reUploadReceiptSchema,
  verifyPaymentSchema,
  pendingVerificationQuerySchema,
  verificationHistoryQuerySchema,
  createDraftOrderSchema,
  sendDraftLinkSchema,
} from '@validators/payment.validator.js';

const router = Router();

// ============================================
// PAYMENT ROUTES (Spec 023 — Bank Transfer)
// ============================================

// Draft orders — must be registered before /orders/:orderId pattern matches
// `optionalAuthenticate` must run before the limiter so its `skip` can see
// `req.user` (same ordering rule as `guestOrderCreationLimiter`).
router.post(
  '/orders/draft',
  optionalCsrfProtection,
  optionalAuthenticate,
  draftOrderLimiter,
  validateBody(createDraftOrderSchema),
  draftOrderController.saveDraftOrder,
);

router.get('/orders/draft/:token', draftOrderController.getDraftOrder);

// Guest-initiated "email me my saved checkout" link (Spec 040 §7).
// Public + honeypot-guarded; answers generically whether or not a draft exists.
router.post(
  '/orders/draft/send-link',
  draftLinkLimiter,
  validateBody(sendDraftLinkSchema),
  draftOrderController.sendDraftLink,
);

// Public: bank/wallet account details for checkout
router.get('/payment/bank-details', paymentController.getBankDetails);

// Pre-upload receipt before order placement (guests allowed)
router.post(
  '/payment/receipts',
  receiptUploadLimiter,
  optionalCsrfProtection,
  optionalAuthenticate,
  uploadReceipt,
  paymentController.preUploadReceipt,
);

// Re-upload receipt after payment rejection (guests: guestEmail ownership)
router.post(
  '/orders/:orderId/receipt',
  receiptReUploadLimiter,
  optionalCsrfProtection,
  optionalAuthenticate,
  validateBody(reUploadReceiptSchema),
  paymentController.reUploadReceipt,
);

// Customer's own receipt preview (ownership-checked; guests pass ?guestEmail=)
router.get(
  '/orders/:orderId/receipt/thumbnail',
  optionalAuthenticate,
  paymentController.getReceiptThumbnail,
);

// ============================================
// ADMIN PAYMENT VERIFICATION
// ============================================

router.get(
  '/admin/orders/pending-verification',
  authenticate,
  requireAdmin,
  validateQuery(pendingVerificationQuerySchema),
  paymentController.getPendingVerificationOrders,
);

router.post(
  '/admin/orders/:orderId/verify-payment',
  authenticate,
  requireAdmin,
  validateBody(verifyPaymentSchema),
  paymentController.verifyPaymentController,
);

router.get(
  '/admin/orders/verification-history',
  authenticate,
  requireAdmin,
  validateQuery(verificationHistoryQuerySchema),
  paymentController.getVerificationHistoryController,
);

export default router;
