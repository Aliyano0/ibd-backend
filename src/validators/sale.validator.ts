import { z } from "zod";

/** Shared date fields: a start and an optional end. */
const dateFields = {
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date().optional().nullable(),
};

const endAfterStart = (data: { startsAt: Date; endsAt?: Date | null | undefined }) =>
  !data.endsAt || data.endsAt > data.startsAt;

// ════════════════════════════════════════════════════════════════════════════════
// Sale validators (spec 057)
// ════════════════════════════════════════════════════════════════════════════════

export const targetsSchema = z
  .object({
    products: z.array(z.string().min(1)).optional(),
    categories: z.array(z.string().min(1)).optional(),
    brands: z.array(z.string().min(1)).optional(),
  })
  .refine(
    (data) =>
      (data.products ?? []).length > 0 ||
      (data.categories ?? []).length > 0 ||
      (data.brands ?? []).length > 0,
    {
      message: "At least one target (product, category or brand) is required",
      path: ["targets"],
    },
  );

export const createSaleSchema = z
  .object({
    name: z.string().trim().min(1, "Sale name is required").max(120),
    discountType: z.enum(["PERCENTAGE", "FIXED_AMOUNT"]),
    value: z.number().positive("Discount value must be positive"),
    targets: targetsSchema,
    campaignId: z.string().optional().nullable(),
    ...dateFields,
  })
  .refine(endAfterStart, {
    message: "End date must be after start date",
    path: ["endsAt"],
  })
  .refine((data) => data.discountType !== "PERCENTAGE" || (data.value >= 1 && data.value <= 90), {
    message: "Percentage discount must be between 1 and 90",
    path: ["value"],
  });

export const updateSaleSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    discountType: z.enum(["PERCENTAGE", "FIXED_AMOUNT"]).optional(),
    value: z.number().positive("Discount value must be positive").optional(),
    targets: targetsSchema.optional(),
    campaignId: z.string().optional().nullable(),
    startsAt: z.coerce.date().optional(),
    endsAt: z.coerce.date().optional().nullable(),
  })
  .refine(
    (data) =>
      data.startsAt === undefined ||
      data.endsAt === undefined ||
      data.endsAt === null ||
      data.endsAt > data.startsAt,
    {
      message: "End date must be after start date",
      path: ["endsAt"],
    },
  );

export const switchSaleSchema = z.object({
  isActive: z.boolean(),
});

export const copySaleSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
});

// Type exports
export type CreateSaleData = z.infer<typeof createSaleSchema>;
export type UpdateSaleData = z.infer<typeof updateSaleSchema>;
export type SwitchSaleData = z.infer<typeof switchSaleSchema>;
export type CopySaleData = z.infer<typeof copySaleSchema>;
