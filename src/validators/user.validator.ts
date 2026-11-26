import { z } from "zod";

// ============================================
// USER PROFILE SCHEMAS
// ============================================

export const updateProfileSchema = z.object({
  fullName: z.string().min(2, "Full name must be at least 2 characters").optional(),
  phoneNumber: z
    .string()
    .regex(/^\+?[1-9]\d{1,14}$/, "Invalid phone number format")
    .optional(),
});

export const updatePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .regex(
      /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]/,
      "Password must contain at least one uppercase letter, one lowercase letter, one number, and one special character",
    ),
});

// ============================================
// ADDRESS SCHEMAS
// ============================================

export const createAddressSchema = z.object({
  fullName: z.string().min(2, "Full name must be at least 2 characters"),
  phoneNumber: z.string().regex(/^\+?[1-9]\d{1,14}$/, "Invalid phone number format"),
  addressLine1: z.string().min(5, "Address line 1 must be at least 5 characters"),
  addressLine2: z.string().optional(),
  city: z.string().min(2, "City must be at least 2 characters"),
  state: z.string().min(2, "State must be at least 2 characters"),
  postalCode: z.string().min(3, "Postal code must be at least 3 characters"),
  country: z.string().min(2, "Country must be at least 2 characters"),
  isDefault: z.boolean().optional().default(false),
});

export const updateAddressSchema = z.object({
  fullName: z.string().min(2, "Full name must be at least 2 characters").optional(),
  phoneNumber: z
    .string()
    .regex(/^\+?[1-9]\d{1,14}$/, "Invalid phone number format")
    .optional(),
  addressLine1: z.string().min(5, "Address line 1 must be at least 5 characters").optional(),
  addressLine2: z.string().optional(),
  city: z.string().min(2, "City must be at least 2 characters").optional(),
  state: z.string().min(2, "State must be at least 2 characters").optional(),
  postalCode: z.string().min(3, "Postal code must be at least 3 characters").optional(),
  country: z.string().min(2, "Country must be at least 2 characters").optional(),
  isDefault: z.boolean().optional(),
});

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type UpdatePasswordInput = z.infer<typeof updatePasswordSchema>;
export type CreateAddressInput = z.infer<typeof createAddressSchema>;
export type UpdateAddressInput = z.infer<typeof updateAddressSchema>;

// ============================================
// WISHLIST SCHEMAS (Spec 040 §4)
// ============================================

export const addWishlistItemSchema = z.object({
  productId: z.string().min(1, "Product ID is required"),
});

/** Guest local wishlist → account merge on login (frontend spec 040 §7) */
export const mergeWishlistSchema = z.object({
  productIds: z.array(z.string().min(1)).max(200, "Too many items to merge at once").default([]),
});

export type AddWishlistItemInput = z.infer<typeof addWishlistItemSchema>;
export type MergeWishlistInput = z.infer<typeof mergeWishlistSchema>;
