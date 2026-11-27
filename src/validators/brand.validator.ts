import { z } from "zod";
import { canMakeBrandSlug, cleanBrandName } from "../utils/brand-name.js";

export const BRAND_NAME_MAX = 60;

const brandName = z
  .string()
  .transform(cleanBrandName)
  .pipe(
    z
      .string()
      .min(1, "Brand name is required")
      .max(BRAND_NAME_MAX, `Brand name can be at most ${BRAND_NAME_MAX} characters`)
      .refine(canMakeBrandSlug, "Brand name needs at least one English letter or number"),
  );

const brandType = z.enum(["BRAND", "PUBLISHER"]);

export const createBrandSchema = z.object({
  name: brandName,
  type: brandType.default("BRAND"),
});

// No defaults here: a field that is not sent must stay unchanged. The slug is never accepted.
export const updateBrandSchema = z
  .object({
    name: brandName.optional(),
    type: brandType.optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: "Send a name, type or visibility to change",
  });

export const reorderBrandsSchema = z.object({
  order: z
    .array(
      z.object({
        id: z.string().min(1),
        displayOrder: z.number().int().min(0).max(100_000),
      }),
    )
    .min(1, "Order array is required")
    .max(500)
    .refine((items) => new Set(items.map((item) => item.id)).size === items.length, {
      message: "Each brand can appear only once",
    }),
});

export type CreateBrandData = z.infer<typeof createBrandSchema>;
export type UpdateBrandData = z.infer<typeof updateBrandSchema>;
export type ReorderBrandsData = z.infer<typeof reorderBrandsSchema>;
