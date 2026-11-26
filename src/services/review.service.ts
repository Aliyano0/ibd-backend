import { prisma } from "@config/database.js";
import { BadRequestError, NotFoundError, ForbiddenError } from "@utils/errors.js";
import type { Prisma } from "@prisma/client";
import type {
  CreateReviewData,
  UpdateReviewData,
  ApproveReviewData,
  ReviewQueryData,
} from "@validators/review.validator.js";

// ============================================
// REVIEW SERVICES
// ============================================

/**
 * Create a review for a product
 */
export const createReview = async (userId: string, data: CreateReviewData) => {
  // Check if product exists
  const product = await prisma.product.findUnique({
    where: { id: data.productId },
  });

  if (!product) {
    throw new NotFoundError("Product not found");
  }

  // Check if user already reviewed this product
  const existingReview = await prisma.review.findFirst({
    where: {
      userId,
      productId: data.productId,
    },
  });

  if (existingReview) {
    throw new BadRequestError("You have already reviewed this product");
  }

  // Check if this is a verified purchase
  const verifiedPurchase = await prisma.orderItem.findFirst({
    where: {
      productId: data.productId,
      order: {
        userId,
        status: "DELIVERED",
      },
    },
  });

  const isVerifiedPurchase = !!verifiedPurchase;

  // Create review
  const review = await prisma.review.create({
    data: {
      userId,
      productId: data.productId,
      rating: data.rating,
      title: data.title ?? null,
      comment: data.comment ?? null,
      isVerifiedPurchase,
    },
    include: {
      user: {
        select: {
          id: true,
          fullName: true,
        },
      },
    },
  });

  // Update product average rating and total reviews
  await updateProductRating(data.productId);

  return review;
};

/**
 * Get reviews for a product
 */
export const getProductReviews = async (productId: string, query: ReviewQueryData) => {
  const {
    page = 1,
    limit = 10,
    rating,
    isApproved,
    isVerifiedPurchase,
    sortBy = "createdAt",
    sortOrder = "desc",
  } = query;
  const pageNum = Number(page);
  const limitNum = Number(limit);
  const skip = (pageNum - 1) * limitNum;

  const where: Prisma.ReviewWhereInput = { productId };

  // Only show approved reviews to non-admin users (admin filter is applied at controller level)
  if (isApproved !== undefined) {
    where.isApproved = isApproved;
  } else {
    where.isApproved = true; // Default: only show approved reviews
  }

  if (rating !== undefined) {
    where.rating = rating;
  }

  if (isVerifiedPurchase !== undefined) {
    where.isVerifiedPurchase = isVerifiedPurchase;
  }

  const [reviews, total] = await Promise.all([
    prisma.review.findMany({
      where,
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
          },
        },
      },
      orderBy: { [sortBy]: sortOrder },
      skip,
      take: limitNum,
    }),
    prisma.review.count({ where }),
  ]);

  return {
    reviews,
    pagination: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    },
  };
};

/**
 * Get user's reviews
 */
export const getUserReviews = async (userId: string, query: ReviewQueryData) => {
  const { page = 1, limit = 10, sortBy = "createdAt", sortOrder = "desc" } = query;
  const pageNum = Number(page);
  const limitNum = Number(limit);
  const skip = (pageNum - 1) * limitNum;

  const where: Prisma.ReviewWhereInput = { userId };

  const [reviews, total] = await Promise.all([
    prisma.review.findMany({
      where,
      include: {
        product: {
          select: {
            id: true,
            name: true,
            slug: true,
            images: {
              take: 1,
              orderBy: { displayOrder: "asc" },
            },
          },
        },
      },
      orderBy: { [sortBy]: sortOrder },
      skip,
      take: limitNum,
    }),
    prisma.review.count({ where }),
  ]);

  return {
    reviews,
    pagination: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    },
  };
};

/**
 * Get review by ID
 */
export const getReviewById = async (reviewId: string, userId?: string, isAdmin = false) => {
  const review = await prisma.review.findUnique({
    where: { id: reviewId },
    include: {
      user: {
        select: {
          id: true,
          fullName: true,
        },
      },
      product: {
        select: {
          id: true,
          name: true,
          slug: true,
        },
      },
    },
  });

  if (!review) {
    throw new NotFoundError("Review not found");
  }

  // Check authorization (users can only view their own reviews if not approved)
  if (!isAdmin && !review.isApproved && review.userId !== userId) {
    throw new ForbiddenError("You do not have permission to view this review");
  }

  return review;
};

/**
 * Update review
 */
export const updateReview = async (reviewId: string, userId: string, data: UpdateReviewData) => {
  const review = await prisma.review.findUnique({
    where: { id: reviewId },
  });

  if (!review) {
    throw new NotFoundError("Review not found");
  }

  // Check authorization
  if (review.userId !== userId) {
    throw new ForbiddenError("You do not have permission to update this review");
  }

  // Build update data with only defined fields
  const updateData: Prisma.ReviewUpdateInput = {};
  if (data.rating !== undefined) updateData.rating = data.rating;
  if (data.title !== undefined) updateData.title = data.title;
  if (data.comment !== undefined) updateData.comment = data.comment;

  const updatedReview = await prisma.review.update({
    where: { id: reviewId },
    data: updateData,
    include: {
      user: {
        select: {
          id: true,
          fullName: true,
        },
      },
    },
  });

  // Update product rating if rating changed
  if (data.rating !== undefined && data.rating !== review.rating) {
    await updateProductRating(review.productId);
  }

  return updatedReview;
};

/**
 * Delete review
 */
export const deleteReview = async (reviewId: string, userId: string, isAdmin = false) => {
  const review = await prisma.review.findUnique({
    where: { id: reviewId },
  });

  if (!review) {
    throw new NotFoundError("Review not found");
  }

  // Check authorization
  if (!isAdmin && review.userId !== userId) {
    throw new ForbiddenError("You do not have permission to delete this review");
  }

  await prisma.review.delete({
    where: { id: reviewId },
  });

  // Update product rating
  await updateProductRating(review.productId);

  return { message: "Review deleted successfully" };
};

/**
 * Approve/reject review (admin only)
 */
export const approveReview = async (reviewId: string, data: ApproveReviewData) => {
  const review = await prisma.review.findUnique({
    where: { id: reviewId },
  });

  if (!review) {
    throw new NotFoundError("Review not found");
  }

  const updatedReview = await prisma.review.update({
    where: { id: reviewId },
    data: {
      isApproved: data.isApproved,
    },
    include: {
      user: {
        select: {
          id: true,
          fullName: true,
        },
      },
      product: {
        select: {
          id: true,
          name: true,
          slug: true,
        },
      },
    },
  });

  // Update product rating based on approval status
  await updateProductRating(review.productId);

  return updatedReview;
};

/**
 * Helper: Update product average rating and total reviews
 */
async function updateProductRating(productId: string) {
  // Calculate average rating from approved reviews only
  const stats = await prisma.review.aggregate({
    where: {
      productId,
      isApproved: true,
    },
    _avg: {
      rating: true,
    },
    _count: {
      rating: true,
    },
  });

  await prisma.product.update({
    where: { id: productId },
    data: {
      averageRating: stats._avg.rating || null,
      totalReviews: stats._count.rating,
    },
  });
}
