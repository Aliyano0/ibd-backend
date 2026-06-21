import { Router } from 'express';
import * as reviewController from '@controllers/review.controller.js';
import { authenticate, requireAdmin } from '@middleware/auth.middleware.js';
import { validateBody, validateQuery } from '@middleware/validate.middleware.js';
import {
  createReviewSchema,
  updateReviewSchema,
  approveReviewSchema,
  reviewQuerySchema,
} from '@validators/review.validator.js';

const router = Router();

// ============================================
// REVIEW ROUTES
// ============================================

// User routes (authenticated)
router.post(
  '/reviews',
  authenticate,
  validateBody(createReviewSchema),
  reviewController.createReview,
);

router.get(
  '/reviews/my-reviews',
  authenticate,
  validateQuery(reviewQuerySchema),
  reviewController.getUserReviews,
);

router.get(
  '/reviews/:reviewId',
  authenticate,
  reviewController.getReviewById,
);

router.put(
  '/reviews/:reviewId',
  authenticate,
  validateBody(updateReviewSchema),
  reviewController.updateReview,
);

router.delete(
  '/reviews/:reviewId',
  authenticate,
  reviewController.deleteReview,
);

// Public route (no auth required)
router.get(
  '/products/:productId/reviews',
  validateQuery(reviewQuerySchema),
  reviewController.getProductReviews,
);

// Admin routes
router.put(
  '/admin/reviews/:reviewId/approve',
  authenticate,
  requireAdmin,
  validateBody(approveReviewSchema),
  reviewController.approveReview,
);

export default router;
