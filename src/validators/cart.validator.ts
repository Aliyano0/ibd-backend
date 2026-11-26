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

// Type exports
export type AddToCartData = z.infer<typeof addToCartSchema>;
export type UpdateCartItemData = z.infer<typeof updateCartItemSchema>;
