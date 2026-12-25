import { generatePaginationMeta } from "@utils/pagination.js";
import { prisma } from "@config/database.js";
import { invalidateProductCache } from "@utils/cache.js";
import { BadRequestError, NotFoundError, ForbiddenError } from "@utils/errors.js";
import type { Prisma, ReviewStatus } from "@prisma/client";
import type {
  CreateReviewData,
  UpdateReviewData,
  ApproveReviewData,
  ReviewQueryData,
  AdminReviewQueryData,
} from "@validators/review.validator.js";

/**
 * Reviews (spec 056). Every new review is PENDING — guest or signed-in — and only APPROVED reviews
 * reach the product page or the product's rating. `isApproved` mirrors `status` for older readers.
 */

const STATUS_APPROVED: ReviewStatus = "APPROVED";

const displayNameFor = (review: {
  guestName: string | null;
  user: { fullName: string } | null;
}): string => review.guestName ?? review.user?.fullName ?? "Customer";

const publicReview = (review: {
  id: string;
  productId: string;
  rating: number;
  title: string | null;
  comment: string | null;
  isVerifiedPurchase: boolean;
  status: ReviewStatus;
  guestName: string | null;
  createdAt: Date;
  user: { fullName: string } | null;
}) => ({
  id: review.id,
  productId: review.productId,
  rating: review.rating,
  title: review.title,
  comment: review.comment,
  isVerifiedPurchase: review.isVerifiedPurchase,
  status: review.status,
  displayName: displayNameFor(review),
  createdAt: review.createdAt,
});

const REVIEW_INCLUDE = {
  user: { select: { id: true, fullName: true } },
  product: { select: { id: true, name: true, slug: true } },
} satisfies Prisma.ReviewInclude;

/** A signed-in customer may only review a product they have received (PRD FR-PROD-022). */
const hasDeliveredPurchase = async (userId: string, productId: string): Promise<boolean> =>
  (await prisma.orderItem.count({
    where: { productId, order: { userId, status: "DELIVERED" } },
  })) > 0;

/**
 * Create a review. Invited guests pass `inviteId`/`orderId`/`guestName`; signed-in reviews without
 * an invite must come from a delivered purchase. Everything starts PENDING (spec 056 §1/§3).
 */
export const createReview = async (
  userId: string | null,
  data: CreateReviewData,
  options: {
    inviteId?: string | undefined;
    orderId?: string | undefined;
    guestName?: string | undefined;
  } = {},
) => {
  const product = await prisma.product.findUnique({ where: { id: data.productId } });
  if (!product) throw new NotFoundError("Product not found");

  if (options.inviteId) {
    const duplicate = await prisma.review.findFirst({
      where: { inviteId: options.inviteId, productId: data.productId },
    });
    if (duplicate) throw new BadRequestError("You have already reviewed this product");
  }

  if (!userId && !options.inviteId) {
    throw new ForbiddenError("A review needs a delivered order or an invitation");
  }
  if (userId && !options.inviteId && !(await hasDeliveredPurchase(userId, data.productId))) {
    throw new ForbiddenError("You can only review products from delivered orders");
  }
  if (userId) {
    const existing = await prisma.review.findFirst({
      where: { userId, productId: data.productId },
    });
    if (existing) throw new BadRequestError("You have already reviewed this product");
  }

  const review = await prisma.review.create({
    data: {
      userId: userId ?? null,
      productId: data.productId,
      rating: data.rating,
      title: data.title ?? null,
      comment: data.comment ?? null,
      isVerifiedPurchase: true,
      status: "PENDING",
      isApproved: false,
      inviteId: options.inviteId ?? null,
      orderId: options.orderId ?? null,
      guestName: options.guestName ?? null,
    },
    include: REVIEW_INCLUDE,
  });

  await updateProductRating(data.productId);
  return publicReview(review);
};

/** Public product reviews: APPROVED only, whatever the caller asks for (spec 056 §2/§8). */
export const getProductReviews = async (productId: string, query: ReviewQueryData) => {
  const {
    page = 1,
    limit = 10,
    rating,
    isVerifiedPurchase,
    sortBy = "createdAt",
    sortOrder = "desc",
  } = query;
  const pageNum = Number(page);
  const limitNum = Number(limit);
  const skip = (pageNum - 1) * limitNum;

  const where: Prisma.ReviewWhereInput = { productId, status: STATUS_APPROVED };
  if (rating !== undefined) where.rating = rating;
  if (isVerifiedPurchase !== undefined) where.isVerifiedPurchase = isVerifiedPurchase;

  const [rows, total, grouped] = await Promise.all([
    prisma.review.findMany({
      where,
      include: { user: { select: { fullName: true } } },
      orderBy: { [sortBy]: sortOrder },
      skip,
      take: limitNum,
    }),
    prisma.review.count({ where }),
    prisma.review.groupBy({
      by: ["rating"],
      where: { productId, status: STATUS_APPROVED },
      _count: { _all: true },
    }),
  ]);

  const counts = new Map(grouped.map((row) => [row.rating, row._count._all]));

  return {
    reviews: rows.map(publicReview),
    ratings: [1, 2, 3, 4, 5].map((stars) => ({ rating: stars, count: counts.get(stars) ?? 0 })),
    pagination: generatePaginationMeta(pageNum, limitNum, total),
  };
};

/** Where a review came from, for the admin who approves it (spec 072 §5). Never in a public answer. */
export type ReviewSource = "ORDER" | "EMAIL_LINK" | "STAFF_LINK" | "QUICK_LINK";

const reviewSource = (review: {
  createdAt: Date;
  invite: {
    orderId: string | null;
    channel: "EMAIL" | "STAFF";
    sentAt: Date | null;
    createdBy: { fullName: string } | null;
  } | null;
}): { source: ReviewSource; linkCreatedBy: string | null } => {
  const { invite } = review;
  // No link; or a new link was made for the order after this review, and the row now describes that one
  if (!invite || (invite.sentAt && review.createdAt < invite.sentAt)) {
    return { source: "ORDER", linkCreatedBy: null };
  }
  if (invite.channel === "EMAIL") return { source: "EMAIL_LINK", linkCreatedBy: null };
  return {
    source: invite.orderId ? "STAFF_LINK" : "QUICK_LINK",
    linkCreatedBy: invite.createdBy?.fullName ?? null,
  };
};

/** Spec 056 §7 — moderation queue (admin only at the route). */
export const listReviewsForModeration = async (query: AdminReviewQueryData) => {
  const { status, productId, page = 1, limit = 10 } = query;
  const pageNum = Number(page);
  const limitNum = Number(limit);
  const where: Prisma.ReviewWhereInput = {
    ...(status ? { status } : {}),
    ...(productId ? { productId } : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.review.findMany({
      where,
      include: {
        ...REVIEW_INCLUDE,
        invite: {
          select: {
            orderId: true,
            channel: true,
            sentAt: true,
            createdBy: { select: { fullName: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      skip: (pageNum - 1) * limitNum,
      take: limitNum,
    }),
    prisma.review.count({ where }),
  ]);

  return {
    reviews: rows.map((row) => ({
      ...publicReview(row),
      product: row.product,
      ...reviewSource(row),
    })),
    pagination: generatePaginationMeta(pageNum, limitNum, total),
  };
};

export const getUserReviews = async (userId: string, query: ReviewQueryData) => {
  const { page = 1, limit = 10, sortBy = "createdAt", sortOrder = "desc" } = query;
  const pageNum = Number(page);
  const limitNum = Number(limit);

  const [rows, total] = await Promise.all([
    prisma.review.findMany({
      where: { userId },
      include: {
        user: { select: { fullName: true } },
        product: {
          select: {
            id: true,
            name: true,
            slug: true,
            images: { take: 1, orderBy: { displayOrder: "asc" } },
          },
        },
      },
      orderBy: { [sortBy]: sortOrder },
      skip: (pageNum - 1) * limitNum,
      take: limitNum,
    }),
    prisma.review.count({ where: { userId } }),
  ]);

  return {
    reviews: rows.map((review) => ({
      ...publicReview(review),
      product: review.product,
    })),
    pagination: generatePaginationMeta(pageNum, limitNum, total),
  };
};

export const getReviewById = async (reviewId: string, userId?: string, isAdmin = false) => {
  const review = await prisma.review.findUnique({
    where: { id: reviewId },
    include: REVIEW_INCLUDE,
  });
  if (!review) throw new NotFoundError("Review not found");

  // Spec 056 §6 — guest reviews have no id-based read path for customers.
  if (!isAdmin && (!review.userId || review.userId !== userId)) {
    throw new ForbiddenError("You do not have permission to view this review");
  }

  return { ...publicReview(review), product: review.product };
};

export const updateReview = async (reviewId: string, userId: string, data: UpdateReviewData) => {
  const review = await prisma.review.findUnique({ where: { id: reviewId } });
  if (!review) throw new NotFoundError("Review not found");
  if (!review.userId || review.userId !== userId) {
    throw new ForbiddenError("You do not have permission to update this review");
  }
  if (!review.inviteId && !(await hasDeliveredPurchase(userId, review.productId))) {
    throw new ForbiddenError("You can only edit reviews of delivered purchases");
  }

  // Editing an approved (or rejected) review sends it back to the waiting queue (spec 056 §7).
  const reset = review.status !== "PENDING";
  const updated = await prisma.review.update({
    where: { id: reviewId },
    data: {
      ...(data.rating !== undefined ? { rating: data.rating } : {}),
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.comment !== undefined ? { comment: data.comment } : {}),
      ...(reset ? { status: "PENDING" as const, isApproved: false } : {}),
    },
    include: REVIEW_INCLUDE,
  });

  await updateProductRating(review.productId);
  return publicReview(updated);
};

export const deleteReview = async (reviewId: string, userId: string, isAdmin = false) => {
  const review = await prisma.review.findUnique({ where: { id: reviewId } });
  if (!review) throw new NotFoundError("Review not found");
  if (!isAdmin && (!review.userId || review.userId !== userId)) {
    throw new ForbiddenError("You do not have permission to delete this review");
  }

  await prisma.review.delete({ where: { id: reviewId } });
  await updateProductRating(review.productId);
  return { message: "Review deleted successfully" };
};

/** Legacy route: `isApproved:false` means "back to the waiting queue", not REJECTED. */
export const approveReview = async (
  reviewId: string,
  data: ApproveReviewData,
  moderatorId?: string,
) => {
  const status: ReviewStatus = data.isApproved ? "APPROVED" : "PENDING";
  return setReviewStatus(reviewId, { status }, moderatorId);
};

/** Spec 056 §7 — the new moderation status route. */
export const setReviewStatus = async (
  reviewId: string,
  data: { status: ReviewStatus },
  moderatorId?: string,
) => {
  const review = await prisma.review.findUnique({ where: { id: reviewId } });
  if (!review) throw new NotFoundError("Review not found");

  const updated = await prisma.review.update({
    where: { id: reviewId },
    data: {
      status: data.status,
      isApproved: data.status === STATUS_APPROVED,
      moderatedAt: new Date(),
      moderatedBy: moderatorId ?? null,
    },
    include: REVIEW_INCLUDE,
  });

  await updateProductRating(review.productId);
  return { ...publicReview(updated), product: updated.product };
};

/** Recalculate the product's rating and count from APPROVED reviews, then clear cached reads. */
export async function updateProductRating(productId: string): Promise<void> {
  const stats = await prisma.review.aggregate({
    where: { productId, status: STATUS_APPROVED },
    _avg: { rating: true },
    _count: { rating: true },
  });

  await prisma.product.update({
    where: { id: productId },
    data: {
      averageRating: stats._avg.rating || null,
      totalReviews: stats._count.rating,
    },
  });

  invalidateProductCache(productId);
}
