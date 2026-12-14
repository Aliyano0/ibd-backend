import { z } from "zod";

/**
 * `POST /orders/quote` (spec 057 §8). The browser sends what is in the cart; the server decides every price.
 * Bounded so the endpoint cannot be used to make the server price a huge basket.
 */
export const quoteItemSchema = z.object({
  productId: z.string().min(1, "Product ID is required").max(64),
  variantId: z.string().min(1).max(64).optional(),
  quantity: z.number().int("Quantity must be a whole number").min(1).max(1000),
  /** Wrap this line (spec 047). The fee comes from the server's settings. */
  giftWrap: z.boolean().optional(),
});

/**
 * A kit in a cart (spec 057 §6): `quantity` kits that share one set of `choices`, the option picked for each part the
 * shopper chooses, keyed by the part's id. At most 10 kits per line; to pick differently, send the kit again.
 */
export const kitRequestSchema = z.object({
  kitId: z.string().min(1, "Kit ID is required").max(64),
  quantity: z.number().int("Quantity must be a whole number").min(1).max(10),
  choices: z
    .record(z.string().min(1).max(64), z.string().min(1).max(64))
    .refine((choices) => Object.keys(choices).length <= 20, "Too many choices")
    .optional(),
});

export const quoteSchema = z.object({
  items: z.array(quoteItemSchema).max(50, "At most 50 lines in a quote"),
  kits: z.array(kitRequestSchema).max(20, "At most 20 kit lines in a quote").optional(),
  promoCode: z.string().trim().max(50).optional(),
  shippingMethodId: z.string().min(1).max(64).optional(),
  /** Where it goes (spec 063). Without a readable province, prices by region give no delivery charge yet. */
  destination: z
    .object({ state: z.string().max(100).optional(), city: z.string().max(100).optional() })
    .optional(),
});

export type QuoteInput = z.infer<typeof quoteSchema>;
