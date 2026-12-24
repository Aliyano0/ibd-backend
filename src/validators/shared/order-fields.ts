/**
 * Fields that web orders, checkout drafts and manual orders read the same way (spec 061 B4).
 */
import { z } from "zod";
import { giftMessageSchema } from "@utils/gift-wrap.js";

/**
 * Normalize Pakistani phone number to E.164 format
 * Examples:
 *   03001234567 -> +923001234567
 *   +923001234567 -> +923001234567
 *   923001234567 -> +923001234567
 */
const normalizePhone = (phone: string): string => {
  // Remove all non-digit characters
  const digits = phone.replace(/\D/g, "");

  // Handle Pakistani numbers
  if (digits.startsWith("92")) {
    // Already has country code
    return `+${digits}`;
  } else if (digits.startsWith("0")) {
    // Remove leading 0, add country code
    return `+92${digits.substring(1)}`;
  } else if (digits.length === 10) {
    // Assume Pakistani number without country code or leading 0
    return `+92${digits}`;
  }

  return `+${digits}`;
};

/** A Pakistani phone number, stored as `+92…`. The courier calls it, so drafts follow it too (owner, 2026-12-06). */
export const pakistaniPhoneSchema = z
  .string()
  .transform(normalizePhone)
  .refine((val) => /^\+92[0-9]{10}$/.test(val), "Invalid Pakistani phone number");

/** A shipping or billing address at checkout */
export const checkoutAddressSchema = z.object({
  fullName: z.string().min(1, "Full name is required"),
  phoneNumber: pakistaniPhoneSchema,
  addressLine1: z.string().min(1, "Address line 1 is required"),
  addressLine2: z.string().optional(),
  city: z.string().min(1, "City is required"),
  state: z.string().min(1, "State is required"),
  postalCode: z.string().min(1, "Postal code is required"),
  country: z.string().default("Pakistan"),
});

/** A product line sent with the checkout (guests have no server cart) */
export const checkoutItemSchema = z.object({
  productId: z.string().min(1, "Product ID is required"),
  variantId: z.string().optional(),
  quantity: z.number().int().positive("Quantity must be positive"),
  // Optional gift wrap for this line (spec 047): the fee is the server's, and a resumed draft is checked again
  giftWrap: z.boolean().optional(),
  giftMessage: giftMessageSchema,
});

/**
 * In small letters, as the sign-up page stores it. An account made at checkout with a capital in its address could never
 * sign in, because signing in looks for small letters (spec 071 §5).
 */
export const guestEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email("Valid email is required")
  .optional();
