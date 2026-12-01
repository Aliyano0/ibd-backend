import type { Request, Response, NextFunction } from "express";
import * as reviewService from "@services/review.service.js";
import { lookupReviewInvite, submitInviteReview } from "@services/review-invite.service.js";
import { sendSuccess, sendCreated } from "@utils/response.js";
import { getStringParam } from "@utils/request.js";
import {
  adminReviewQuerySchema,
  type CreateReviewData,
  type UpdateReviewData,
  type ApproveReviewData,
  type ReviewQueryData,
  type ReviewStatusData,
  type ReviewInviteLookupData,
  type ReviewInviteSubmitData,
} from "@validators/review.validator.js";

// ============================================
// REVIEW CONTROLLERS
// ============================================

/**
 * Spec 056 §6 — signed-out lookup. The token is read only from the validated body,
 * never from a URL or a log field.
 */
export const lookupInvite = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const result = await lookupReviewInvite(req.body as ReviewInviteLookupData);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/** Spec 056 §6 — submit one invited review; it stays PENDING until an admin approves it. */
export const submitReview = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const review = await submitInviteReview(req.body as ReviewInviteSubmitData);
    sendCreated(res, review, "Review submitted");
  } catch (error) {
    next(error);
  }
};

/**
 * Create a review for a product
 */
export const createReview = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const data = req.body as CreateReviewData;

    const review = await reviewService.createReview(userId, data);

    sendCreated(res, review, "Review created successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Get reviews for a product
 */
export const getProductReviews = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const productId = getStringParam(req.params.productId, "product ID");
    const query = req.query as unknown as ReviewQueryData;

    const result = await reviewService.getProductReviews(productId, query);

    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/**
 * Get user's reviews
 */
export const getUserReviews = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const query = req.query as unknown as ReviewQueryData;

    const result = await reviewService.getUserReviews(userId, query);

    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/**
 * Get review by ID
 */
export const getReviewById = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const reviewId = getStringParam(req.params.reviewId, "review ID");
    const userId = req.user?.id;
    const isAdmin = req.user?.role === "ADMIN";

    const review = await reviewService.getReviewById(reviewId, userId, isAdmin);

    sendSuccess(res, review);
  } catch (error) {
    next(error);
  }
};

/**
 * Update review
 */
export const updateReview = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const reviewId = getStringParam(req.params.reviewId, "review ID");
    const userId = req.user!.id;
    const data = req.body as UpdateReviewData;

    const review = await reviewService.updateReview(reviewId, userId, data);

    sendSuccess(res, review, "Review updated successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Delete review
 */
export const deleteReview = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const reviewId = getStringParam(req.params.reviewId, "review ID");
    const userId = req.user!.id;
    const isAdmin = req.user!.role === "ADMIN";

    const result = await reviewService.deleteReview(reviewId, userId, isAdmin);

    sendSuccess(res, null, result.message);
  } catch (error) {
    next(error);
  }
};

/**
 * Approve/reject review (admin only)
 */
export const approveReview = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const reviewId = getStringParam(req.params.reviewId, "review ID");
    const data = req.body as ApproveReviewData;

    const review = await reviewService.approveReview(reviewId, data, req.user?.id);

    sendSuccess(res, review, "Review approval status updated successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Spec 056 §7 — moderation queue. Parsed here because `validateQuery` leaves raw strings.
 */
export const listReviewsForModeration = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    // The route already ran validateQuery; re-parsing here gets the coerced values the
    // middleware deliberately does not pass on to handlers.
    const query = adminReviewQuerySchema.parse(req.query);
    const result = await reviewService.listReviewsForModeration(query);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/** Spec 056 §7 — approve or reject a review (admin only at the route). */
export const setReviewStatus = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const reviewId = getStringParam(req.params.reviewId, "review ID");
    const data = req.body as ReviewStatusData;
    const review = await reviewService.setReviewStatus(reviewId, data, req.user?.id);
    sendSuccess(res, review, "Review status updated successfully");
  } catch (error) {
    next(error);
  }
};
