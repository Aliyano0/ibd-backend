import { z } from "zod";
import { targetsSchema } from "./sale.validator.js";

/**
 * Quantity-deal and spend-and-save validators (spec 057 §5.2, §5.3, §8).
 * The server checks everything: percentages 1–90, fixed amounts above zero, end after start.
 */

const discountType = z.enum(["PERCENTAGE", "FIXED_AMOUNT"]);

const endAfterStart = (data: { startsAt: Date; endsAt?: Date | null | undefined }) =>
  !data.endsAt || data.endsAt > data.startsAt;

const valueInRange = (data: { type: "PERCENTAGE" | "FIXED_AMOUNT"; value: number }) =>
  data.type !== "PERCENTAGE" || (data.value >= 1 && data.value <= 90);

export const tierSchema = z
  .object({
    minQuantity: z.number().int("Minimum quantity must be a whole number").min(2).max(1000),
    type: discountType,
    value: z.number().positive("Discount value must be positive"),
  })
  .refine(valueInRange, {
    message: "Percentage discount must be between 1 and 90",
    path: ["value"],
  });

/**
 * Tiers: 1–10, each with its own minimum. A higher tier may not give a smaller discount than a lower tier of the
 * same type (almost certainly a typing slip, and the lowest price would win anyway).
 */
export const tiersSchema = z
  .array(tierSchema)
  .min(1, "At least one tier is required")
  .max(10, "At most 10 tiers")
  .superRefine((tiers, ctx) => {
    const sorted = [...tiers].sort((a, b) => a.minQuantity - b.minQuantity);
    for (let i = 1; i < sorted.length; i++) {
      const lower = sorted[i - 1]!;
      const higher = sorted[i]!;
      if (lower.minQuantity === higher.minQuantity) {
        ctx.addIssue({ code: "custom", message: "Two tiers have the same minimum quantity" });
        return;
      }
      if (lower.type === higher.type && higher.value < lower.value) {
        ctx.addIssue({
          code: "custom",
          message: "A higher tier must not give a smaller discount than a lower tier",
        });
        return;
      }
    }
  });

const name = z.string().trim().min(1, "Name is required").max(120);

// ───────────────────────── Quantity deals ─────────────────────────

export const createQuantityDealSchema = z
  .object({
    name,
    scope: z.enum(["SAME_PRODUCT", "MIXED_GROUP"]),
    targets: targetsSchema,
    tiers: tiersSchema,
    campaignId: z.string().optional().nullable(),
    isActive: z.boolean().optional(),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date().optional().nullable(),
  })
  .refine(endAfterStart, { message: "End date must be after start date", path: ["endsAt"] });

export const updateQuantityDealSchema = z
  .object({
    name: name.optional(),
    scope: z.enum(["SAME_PRODUCT", "MIXED_GROUP"]).optional(),
    targets: targetsSchema.optional(),
    tiers: tiersSchema.optional(),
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
    { message: "End date must be after start date", path: ["endsAt"] },
  );

// ───────────────────────── Spend and save ─────────────────────────

const spendFields = {
  name,
  minimum: z.number().positive("Minimum spend must be above zero").max(10_000_000),
  discountType,
  value: z.number().positive("Discount value must be positive").max(10_000_000),
  maximum: z
    .number()
    .positive("Maximum saving must be above zero")
    .max(10_000_000)
    .optional()
    .nullable(),
};

type SpendShape = {
  discountType?: "PERCENTAGE" | "FIXED_AMOUNT" | undefined;
  value?: number | undefined;
  maximum?: number | null | undefined;
};

const spendRules = (data: SpendShape): string | null => {
  if (data.discountType === "PERCENTAGE" && data.value !== undefined) {
    if (data.value < 1 || data.value > 90) return "Percentage discount must be between 1 and 90";
  }
  if (data.discountType === "FIXED_AMOUNT" && data.maximum != null) {
    return "A maximum saving only makes sense for a percentage deal";
  }
  return null;
};

export const createSpendDealSchema = z
  .object({
    ...spendFields,
    campaignId: z.string().optional().nullable(),
    isActive: z.boolean().optional(),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date().optional().nullable(),
  })
  .refine(endAfterStart, { message: "End date must be after start date", path: ["endsAt"] })
  .superRefine((data, ctx) => {
    const problem = spendRules(data);
    if (problem) ctx.addIssue({ code: "custom", message: problem, path: ["value"] });
  });

export const updateSpendDealSchema = z
  .object({
    name: name.optional(),
    minimum: spendFields.minimum.optional(),
    discountType: discountType.optional(),
    value: spendFields.value.optional(),
    maximum: spendFields.maximum,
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
    { message: "End date must be after start date", path: ["endsAt"] },
  );

// ───────────────────────── Shared ─────────────────────────

export const switchDealSchema = z.object({ isActive: z.boolean() });
export const copyDealSchema = z.object({ name });

export type CreateQuantityDealData = z.infer<typeof createQuantityDealSchema>;
export type UpdateQuantityDealData = z.infer<typeof updateQuantityDealSchema>;
export type CreateSpendDealData = z.infer<typeof createSpendDealSchema>;
export type UpdateSpendDealData = z.infer<typeof updateSpendDealSchema>;
export type SwitchDealData = z.infer<typeof switchDealSchema>;
export type CopyDealData = z.infer<typeof copyDealSchema>;
