import { z } from "zod";

/**
 * Kit validators (spec 057 §6, §8). The server checks everything the admin screen shows and more: part rules that
 * need the database (an option that belongs to its product, a product with options being fixed or chosen) are
 * checked in the service.
 */

const name = z.string().trim().min(1, "Name is required").max(120);
const slug = z
  .string()
  .trim()
  .min(1, "Slug is required")
  .max(80, "Slug is too long")
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and hyphens only");

/** An image the admin uploaded: https only, so a stored value can never be a `javascript:` or `data:` address. */
const imageUrl = z
  .string()
  .trim()
  .max(500)
  .url("Image must be a valid URL")
  .refine((value) => value.startsWith("https://"), "Image must be an https URL");

export const kitItemSchema = z
  .object({
    productId: z.string().min(1, "Product is required").max(64),
    /** A fixed option of the product. Leave out for a product without options, or when the shopper chooses. */
    variantId: z.string().min(1).max(64).optional().nullable(),
    /** The shopper picks the size or colour from the product's active options */
    shopperChoosesOption: z.boolean().optional(),
    quantity: z.number().int("Quantity must be a whole number").min(1).max(100),
  })
  .refine((item) => !(item.variantId && item.shopperChoosesOption), {
    message: "A part is either a fixed option or chosen by the shopper, not both",
    path: ["shopperChoosesOption"],
  });

const items = z
  .array(kitItemSchema)
  .min(1, "A kit needs at least one part")
  .max(20, "At most 20 parts")
  .superRefine((parts, ctx) => {
    const seen = new Set<string>();
    for (const part of parts) {
      const key = `${part.productId}|${part.variantId ?? ""}|${part.shopperChoosesOption ? "c" : ""}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: "custom",
          message: "The same part is listed twice: raise its quantity instead",
        });
        return;
      }
      seen.add(key);
    }
  });

const windowFields = {
  /** Both optional: with neither, the kit is available whenever it is switched on */
  startsAt: z.coerce.date().optional().nullable(),
  endsAt: z.coerce.date().optional().nullable(),
};

const endAfterStart = (data: {
  startsAt?: Date | null | undefined;
  endsAt?: Date | null | undefined;
}) => !data.startsAt || !data.endsAt || data.endsAt > data.startsAt;

export const createKitSchema = z
  .object({
    name,
    slug,
    description: z.string().trim().max(2000).optional().nullable(),
    images: z.array(imageUrl).max(5, "At most 5 images").optional(),
    price: z.number().positive("Kit price must be above zero").max(99999999.99),
    items,
    isActive: z.boolean().optional(),
    campaignId: z.string().optional().nullable(),
    ...windowFields,
  })
  .refine(endAfterStart, { message: "End date must be after start date", path: ["endsAt"] });

export const updateKitSchema = z
  .object({
    name: name.optional(),
    slug: slug.optional(),
    description: z.string().trim().max(2000).optional().nullable(),
    images: z.array(imageUrl).max(5, "At most 5 images").optional(),
    price: z.number().positive("Kit price must be above zero").max(99999999.99).optional(),
    items: items.optional(),
    campaignId: z.string().optional().nullable(),
    ...windowFields,
  })
  .refine(endAfterStart, { message: "End date must be after start date", path: ["endsAt"] });

export const switchKitSchema = z.object({ isActive: z.boolean() });
export const copyKitSchema = z.object({ name, slug });

export type CreateKitData = z.infer<typeof createKitSchema>;
export type UpdateKitData = z.infer<typeof updateKitSchema>;
export type SwitchKitData = z.infer<typeof switchKitSchema>;
export type CopyKitData = z.infer<typeof copyKitSchema>;
