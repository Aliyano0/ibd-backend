import { Router } from "express";
import * as reviewController from "@controllers/review.controller.js";
import { authenticate, requireAdmin } from "@middleware/auth.middleware.js";
import { validateBody, validateQuery } from "@middleware/validate.middleware.js";
import { optionalCsrfProtection } from "@middleware/csrf.middleware.js";
import { reviewInviteLimiter } from "@middleware/rateLimiter.js";
import {
  createReviewSchema,
  updateReviewSchema,
  approveReviewSchema,
  reviewQuerySchema,
  adminReviewQuerySchema,
  reviewStatusSchema,
  reviewInviteLookupSchema,
  reviewInviteSubmitSchema,
} from "@validators/review.validator.js";

const router = Router();

// ============================================
// REVIEW ROUTES
// ============================================

// Spec 056 §6 — public invite endpoints. The token lives in the body; CSRF protects
// guests like other writes, and a per-IP limiter caps both lookups and submissions.
router.post(
  "/review-invites/lookup",
  reviewInviteLimiter,
  optionalCsrfProtection,
  validateBody(reviewInviteLookupSchema),
  reviewController.lookupInvite,
);

router.post(
  "/review-invites/reviews",
  reviewInviteLimiter,
  optionalCsrfProtection,
  validateBody(reviewInviteSubmitSchema),
  reviewController.submitReview,
);

// User routes (authenticated)
router.post(
  "/reviews",
  authenticate,
  validateBody(createReviewSchema),
  reviewController.createReview,
);

router.get(
  "/reviews/my-reviews",
  authenticate,
  validateQuery(reviewQuerySchema),
  reviewController.getUserReviews,
);

router.get("/reviews/:reviewId", authenticate, reviewController.getReviewById);

router.put(
  "/reviews/:reviewId",
  authenticate,
  validateBody(updateReviewSchema),
  reviewController.updateReview,
);

router.delete("/reviews/:reviewId", authenticate, reviewController.deleteReview);

// Public route (no auth required)
router.get(
  "/products/:productId/reviews",
  validateQuery(reviewQuerySchema),
  reviewController.getProductReviews,
);

// Admin routes
// Spec 056 §7 — moderation list and status change, admin only.
router.get(
  "/admin/reviews",
  authenticate,
  requireAdmin,
  validateQuery(adminReviewQuerySchema),
  reviewController.listReviewsForModeration,
);

router.put(
  "/admin/reviews/:reviewId/status",
  authenticate,
  requireAdmin,
  validateBody(reviewStatusSchema),
  reviewController.setReviewStatus,
);

router.put(
  "/admin/reviews/:reviewId/approve",
  authenticate,
  requireAdmin,
  validateBody(approveReviewSchema),
  reviewController.approveReview,
);

export default router;
