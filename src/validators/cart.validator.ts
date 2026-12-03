import { z } from "zod";
import { giftMessageSchema } from "@utils/gift-wrap.js";

// Cart Item Validators
export const addToCartSchema = z.object({
  productId: z.string().min(1, "Product ID is required"),
  variantId: z.string().optional(),
  quantity: z.number().int().min(1, "Quantity must be at least 1").default(1),
  // Optional gift wrap for this line (spec 047) — one fee per line whatever the quantity
  giftWrap: z.boolean().optional(),
  giftMessage: giftMessageSchema,
});

export const updateCartItemSchema = z
  .object({
    quantity: z.number().int().min(1, "Quantity must be at least 1").optional(),
    giftWrap: z.boolean().optional(),
    giftMessage: giftMessageSchema,
  })
  .refine(
    (v) => v.quantity !== undefined || v.giftWrap !== undefined || v.giftMessage !== undefined,
    {
      message: "Provide a quantity and/or a gift wrap choice",
    },
  );

// Kits in the cart (spec 057 §6): up to 10 per line; `choices` maps a part's id to the option picked for it
export const addKitToCartSchema = z.object({
  kitId: z.string().min(1, "Kit ID is required").max(64),
  quantity: z.number().int().min(1, "Quantity must be at least 1").max(10).default(1),
  choices: z.record(z.string().min(1).max(64), z.string().min(1).max(64)).optional(),
});

export const updateCartKitSchema = z.object({
  quantity: z.number().int().min(1, "Quantity must be at least 1").max(10),
});

// Type exports
export type AddToCartData = z.infer<typeof addToCartSchema>;
export type UpdateCartItemData = z.infer<typeof updateCartItemSchema>;
export type AddKitToCartData = z.infer<typeof addKitToCartSchema>;
export type UpdateCartKitData = z.infer<typeof updateCartKitSchema>;
