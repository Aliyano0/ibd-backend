import type { Request, Response, NextFunction } from "express";
import * as reviewService from "@services/review.service.js";
import { sendSuccess, sendCreated } from "@utils/response.js";
import { getStringParam } from "@utils/request.js";
import type {
  CreateReviewData,
  UpdateReviewData,
  ApproveReviewData,
  ReviewQueryData,
} from "@validators/review.validator.js";

// ============================================
// REVIEW CONTROLLERS
// ============================================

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

    const review = await reviewService.approveReview(reviewId, data);

    sendSuccess(res, review, "Review approval status updated successfully");
  } catch (error) {
    next(error);
  }
};
