import { generatePaginationMeta } from "@utils/pagination.js";
import { prisma } from "@config/database.js";
import type { Prisma } from "@prisma/client";
import { BadRequestError, NotFoundError } from "@utils/errors.js";
import logger from "@utils/logger.js";

// ============================================
// PROMO CODE VALIDATION
// ============================================

export interface PromoCodeValidationResult {
  valid: boolean;
  message?: string;
  /** Why a code failed, when a caller needs to word it differently (spec 057 §5.3) */
  reason?: "min_order";
  promoCodeId?: string;
  code?: string;
  discountType?: "PERCENTAGE" | "FIXED_AMOUNT";
  discountValue?: number;
  discountAmount?: number;
}

/**
 * Validate promo code and calculate discount
 */
export const validatePromoCode = async (
  code: string,
  subtotal: number,
  userId?: string,
): Promise<PromoCodeValidationResult> => {
  // Normalize code
  const normalizedCode = code.trim().toUpperCase();

  // Find promo code
  const promo = await prisma.promoCode.findUnique({
    where: {
      code: normalizedCode,
    },
  });

  if (!promo) {
    logger.warn("Promo code not found", { code: normalizedCode });
    return {
      valid: false,
      message: "Invalid promo code",
    };
  }

  // Check if active
  if (!promo.isActive) {
    logger.warn("Inactive promo code attempted", { code: normalizedCode });
    return {
      valid: false,
      message: "This promo code is no longer active",
    };
  }

  // Check date validity
  const now = new Date();
  if (now < promo.startDate) {
    logger.warn("Promo code not yet valid", {
      code: normalizedCode,
      startDate: promo.startDate,
    });
    return {
      valid: false,
      message: "This promo code is not yet valid",
    };
  }

  if (now > promo.endDate) {
    logger.warn("Expired promo code attempted", {
      code: normalizedCode,
      endDate: promo.endDate,
    });
    return {
      valid: false,
      message: "This promo code has expired",
    };
  }

  // Check total usage limit
  if (promo.usageLimit && promo.usageCount >= promo.usageLimit) {
    logger.warn("Promo code usage limit reached", {
      code: normalizedCode,
      usageCount: promo.usageCount,
      usageLimit: promo.usageLimit,
    });
    return {
      valid: false,
      message: "This promo code has reached its usage limit",
    };
  }

  // Check per-user limit (only for authenticated users)
  if (userId && promo.perUserLimit) {
    const userUsageCount = await prisma.order.count({
      where: {
        userId,
        promoCodeId: promo.id,
      },
    });

    if (userUsageCount >= promo.perUserLimit) {
      logger.warn("User exceeded promo code limit", {
        code: normalizedCode,
        userId,
        userUsageCount,
        perUserLimit: promo.perUserLimit,
      });
      return {
        valid: false,
        message: "You have already used this promo code the maximum number of times",
      };
    }
  }

  // Check minimum order value
  if (promo.minOrderValue && subtotal < Number(promo.minOrderValue)) {
    logger.info("Promo code min order value not met", {
      code: normalizedCode,
      subtotal,
      minOrderValue: Number(promo.minOrderValue),
    });
    return {
      valid: false,
      reason: "min_order",
      message: `Minimum order value of Rs. ${Number(promo.minOrderValue).toLocaleString()} required`,
    };
  }

  // Calculate discount amount
  let discountAmount = 0;

  if (promo.discountType === "PERCENTAGE") {
    discountAmount = (subtotal * Number(promo.discountValue)) / 100;

    // Apply max discount cap if exists
    if (promo.maxDiscount) {
      discountAmount = Math.min(discountAmount, Number(promo.maxDiscount));
    }
  } else if (promo.discountType === "FIXED_AMOUNT") {
    // Fixed amount discount cannot exceed subtotal
    discountAmount = Math.min(Number(promo.discountValue), subtotal);
  }

  // Round to 2 decimal places
  discountAmount = Math.round(discountAmount * 100) / 100;

  logger.info("Promo code validated successfully", {
    code: normalizedCode,
    discountAmount,
    subtotal,
    userId,
  });

  return {
    valid: true,
    promoCodeId: promo.id,
    code: promo.code,
    discountType: promo.discountType,
    discountValue: Number(promo.discountValue),
    discountAmount,
  };
};

/**
 * Get active promo codes (admin only)
 */
export const getPromoCodes = async (filters?: {
  isActive?: boolean;
  page?: number;
  limit?: number;
}) => {
  const { isActive, page = 1, limit = 20 } = filters || {};
  const skip = (page - 1) * limit;

  const where = isActive !== undefined ? { isActive } : {};

  const [promoCodes, total] = await Promise.all([
    prisma.promoCode.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
    prisma.promoCode.count({ where }),
  ]);

  return {
    promoCodes,
    pagination: generatePaginationMeta(page, limit, total),
  };
};

/**
 * Create promo code (admin only)
 */
export const createPromoCode = async (data: {
  code: string;
  discountType: "PERCENTAGE" | "FIXED_AMOUNT";
  discountValue: number;
  minOrderValue?: number | undefined;
  maxDiscount?: number | undefined;
  usageLimit?: number | undefined;
  perUserLimit?: number | undefined;
  startDate: Date;
  endDate: Date;
}) => {
  // Normalize code
  const normalizedCode = data.code.trim().toUpperCase();

  // Check if code already exists
  const existing = await prisma.promoCode.findUnique({
    where: { code: normalizedCode },
  });

  if (existing) {
    throw new BadRequestError("Promo code already exists");
  }

  // Validate dates
  if (data.endDate <= data.startDate) {
    throw new BadRequestError("End date must be after start date");
  }

  // Validate discount value
  if (data.discountType === "PERCENTAGE" && data.discountValue > 100) {
    throw new BadRequestError("Percentage discount cannot exceed 100%");
  }

  if (data.discountValue <= 0) {
    throw new BadRequestError("Discount value must be positive");
  }

  const promoCode = await prisma.promoCode.create({
    data: {
      code: normalizedCode,
      discountType: data.discountType,
      discountValue: data.discountValue,
      minOrderValue: data.minOrderValue ?? null,
      maxDiscount: data.maxDiscount ?? null,
      usageLimit: data.usageLimit ?? null,
      perUserLimit: data.perUserLimit ?? null,
      startDate: data.startDate,
      endDate: data.endDate,
    },
  });

  logger.info("Promo code created", {
    code: promoCode.code,
    id: promoCode.id,
  });

  return promoCode;
};

/**
 * Update promo code (admin only)
 */
export const updatePromoCode = async (
  id: string,
  data: {
    discountType?: "PERCENTAGE" | "FIXED_AMOUNT" | undefined;
    discountValue?: number | undefined;
    minOrderValue?: number | null | undefined;
    maxDiscount?: number | null | undefined;
    usageLimit?: number | null | undefined;
    perUserLimit?: number | null | undefined;
    startDate?: Date | undefined;
    endDate?: Date | undefined;
    isActive?: boolean | undefined;
  },
) => {
  const promoCode = await prisma.promoCode.findUnique({
    where: { id },
  });

  if (!promoCode) {
    throw new NotFoundError("Promo code not found");
  }

  // Validate dates if provided
  const startDate = data.startDate || promoCode.startDate;
  const endDate = data.endDate || promoCode.endDate;

  if (endDate <= startDate) {
    throw new BadRequestError("End date must be after start date");
  }

  // Validate discount value if changed
  if (data.discountValue !== undefined) {
    if (data.discountValue <= 0) {
      throw new BadRequestError("Discount value must be positive");
    }

    const discountType = data.discountType || promoCode.discountType;
    if (discountType === "PERCENTAGE" && data.discountValue > 100) {
      throw new BadRequestError("Percentage discount cannot exceed 100%");
    }
  }

  const updated = await prisma.promoCode.update({
    where: { id },
    // Optional fields may be typed `| undefined`, which Prisma's types refuse; Prisma ignores such a field.
    data: data as Prisma.PromoCodeUpdateInput,
  });

  logger.info("Promo code updated", {
    code: updated.code,
    id: updated.id,
  });

  return updated;
};

/**
 * Delete promo code (admin only)
 */
export const deletePromoCode = async (id: string) => {
  const promoCode = await prisma.promoCode.findUnique({
    where: { id },
    include: {
      _count: {
        select: { orders: true },
      },
    },
  });

  if (!promoCode) {
    throw new NotFoundError("Promo code not found");
  }

  // Check if any orders used this promo code
  if (promoCode._count.orders > 0) {
    throw new BadRequestError(
      `Cannot delete promo code. ${promoCode._count.orders} orders have used this code. Set to inactive instead.`,
    );
  }

  await prisma.promoCode.delete({
    where: { id },
  });

  logger.info("Promo code deleted", {
    code: promoCode.code,
    id,
  });

  return { success: true };
};

/**
 * Get promo code statistics (admin only)
 */
export const getPromoCodeStats = async (id: string) => {
  const promoCode = await prisma.promoCode.findUnique({
    where: { id },
    include: {
      orders: {
        select: {
          id: true,
          orderNumber: true,
          displayNumber: true,
          discountAmount: true,
          total: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: 10,
      },
      _count: {
        select: { orders: true },
      },
    },
  });

  if (!promoCode) {
    throw new NotFoundError("Promo code not found");
  }

  // Calculate total discount given
  const totalDiscountGiven = await prisma.order.aggregate({
    where: { promoCodeId: id },
    _sum: {
      discountAmount: true,
    },
  });

  return {
    promoCode: {
      id: promoCode.id,
      code: promoCode.code,
      discountType: promoCode.discountType,
      discountValue: Number(promoCode.discountValue),
      usageCount: promoCode.usageCount,
      usageLimit: promoCode.usageLimit,
      isActive: promoCode.isActive,
      startDate: promoCode.startDate,
      endDate: promoCode.endDate,
    },
    stats: {
      totalOrders: promoCode._count.orders,
      totalDiscountGiven: Number(totalDiscountGiven._sum.discountAmount || 0),
      remainingUses: promoCode.usageLimit ? promoCode.usageLimit - promoCode.usageCount : null,
    },
    recentOrders: promoCode.orders.map((order) => ({
      orderNumber: order.orderNumber,
      displayNumber: order.displayNumber,
      discountAmount: Number(order.discountAmount),
      total: Number(order.total),
      createdAt: order.createdAt,
    })),
  };
};
