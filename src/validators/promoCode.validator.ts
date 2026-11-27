import { z } from "zod";

// ============================================
// PROMO CODE VALIDATORS
// ============================================

export const validatePromoCodeSchema = z.object({
  code: z.string().min(1, "Promo code is required").max(50, "Promo code too long"),
  subtotal: z.number().positive("Subtotal must be positive"),
});

export const createPromoCodeSchema = z
  .object({
    code: z
      .string()
      .min(3, "Code must be at least 3 characters")
      .max(50, "Code must not exceed 50 characters")
      .regex(/^[A-Z0-9]+$/, "Code must contain only uppercase letters and numbers"),
    discountType: z.enum(["PERCENTAGE", "FIXED_AMOUNT"], {
      message: "Discount type must be PERCENTAGE or FIXED_AMOUNT",
    }),
    discountValue: z.number().positive("Discount value must be positive"),
    minOrderValue: z.number().positive().optional(),
    maxDiscount: z.number().positive().optional(),
    usageLimit: z.number().int().positive().optional(),
    perUserLimit: z.number().int().positive().optional(),
    startDate: z.coerce.date(),
    endDate: z.coerce.date(),
  })
  .refine(
    (data) => {
      if (data.discountType === "PERCENTAGE" && data.discountValue > 100) {
        return false;
      }
      return true;
    },
    {
      message: "Percentage discount cannot exceed 100%",
      path: ["discountValue"],
    },
  )
  .refine((data) => data.endDate > data.startDate, {
    message: "End date must be after start date",
    path: ["endDate"],
  });

export const updatePromoCodeSchema = z
  .object({
    discountType: z.enum(["PERCENTAGE", "FIXED_AMOUNT"]).optional(),
    discountValue: z.number().positive().optional(),
    minOrderValue: z.number().positive().nullable().optional(),
    maxDiscount: z.number().positive().nullable().optional(),
    usageLimit: z.number().int().positive().nullable().optional(),
    perUserLimit: z.number().int().positive().nullable().optional(),
    startDate: z.coerce.date().optional(),
    endDate: z.coerce.date().optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (data) => {
      if (data.discountType === "PERCENTAGE" && data.discountValue && data.discountValue > 100) {
        return false;
      }
      return true;
    },
    {
      message: "Percentage discount cannot exceed 100%",
      path: ["discountValue"],
    },
  );

export const promoCodeQuerySchema = z.object({
  isActive: z.enum(["true", "false"]).optional(),
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
});

// Type exports
export type ValidatePromoCodeInput = z.infer<typeof validatePromoCodeSchema>;
export type CreatePromoCodeInput = z.infer<typeof createPromoCodeSchema>;
export type UpdatePromoCodeInput = z.infer<typeof updatePromoCodeSchema>;
export type PromoCodeQueryInput = z.infer<typeof promoCodeQuerySchema>;
