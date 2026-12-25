import { z } from "zod";

// Review Validators (spec 056)

/** Spec 056 §6 — reviews are plain text; angle brackets are refused, not stripped. */
const plainText = (message: string) => z.string().refine((value) => !/[<>]/.test(value), message);

const titleField = plainText("Title cannot contain HTML")
  .min(1, "Title is required")
  .max(100, "Title must be at most 100 characters")
  .optional();

const commentField = plainText("Comment cannot contain HTML")
  .min(10, "Comment must be at least 10 characters")
  .max(1000, "Comment must be at most 1000 characters")
  .optional();

export const createReviewSchema = z.object({
  productId: z.string().cuid("Invalid product ID"),
  rating: z.number().int().min(1, "Rating must be at least 1").max(5, "Rating must be at most 5"),
  title: titleField,
  comment: commentField,
});

export const updateReviewSchema = z.object({
  rating: z
    .number()
    .int()
    .min(1, "Rating must be at least 1")
    .max(5, "Rating must be at most 5")
    .optional(),
  title: titleField,
  comment: commentField,
});

export const approveReviewSchema = z.object({
  isApproved: z.boolean(),
});

/** Spec 056 §7 — new moderation route (admin only). */
export const reviewStatusSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED"]),
});

/** Public reads must never be able to ask for unapproved reviews (spec 056 §2/§8). */
export const reviewQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(10),
  rating: z.coerce.number().int().min(1).max(5).optional(),
  isVerifiedPurchase: z.coerce.boolean().optional(),
  sortBy: z.enum(["createdAt", "rating"]).optional().default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).optional().default("desc"),
});

/** Spec 056 §7 — staff moderation list. Parsed by the controller (validateQuery leaves raw strings). */
export const adminReviewQuerySchema = z.object({
  status: z.enum(["PENDING", "APPROVED", "REJECTED"]).optional(),
  productId: z.string().min(1).optional(),
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(10),
});

/** Spec 056 §6 — the token travels in the body, never in a URL or API log. */
export const reviewInviteLookupSchema = z.object({
  token: z.string().min(1, "Token is required"),
});

export const reviewInviteSubmitSchema = z.object({
  token: z.string().min(1, "Token is required"),
  productId: z.string().cuid("Invalid product ID"),
  rating: z.number().int().min(1, "Rating must be at least 1").max(5, "Rating must be at most 5"),
  title: titleField,
  comment: commentField,
  displayName: plainText("Display name cannot contain HTML")
    .trim()
    .min(2, "Display name must be 2–40 characters")
    .max(40, "Display name must be 2–40 characters"),
});

/** Spec 072 §4.4: a quick link for a sale that was never entered as an order. */
export const createQuickLinkSchema = z.object({
  customerName: plainText("Name cannot contain HTML")
    .trim()
    .min(2, "Name must be 2–40 characters")
    .max(40, "Name must be 2–40 characters"),
  productIds: z
    .array(z.string().cuid("Invalid product ID"))
    .min(1, "Choose at least one product")
    .max(20, "Choose at most 20 products")
    .refine((ids) => new Set(ids).size === ids.length, "Each product can be chosen once"),
});

/** Parsed by the controller, like `adminReviewQuerySchema`. */
export const reviewLinkQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
});

// Type exports
export type CreateQuickLinkData = z.infer<typeof createQuickLinkSchema>;
export type ReviewLinkQueryData = z.infer<typeof reviewLinkQuerySchema>;
export type CreateReviewData = z.infer<typeof createReviewSchema>;
export type UpdateReviewData = z.infer<typeof updateReviewSchema>;
export type ApproveReviewData = z.infer<typeof approveReviewSchema>;
export type ReviewQueryData = z.infer<typeof reviewQuerySchema>;
export type AdminReviewQueryData = z.infer<typeof adminReviewQuerySchema>;
export type ReviewStatusData = z.infer<typeof reviewStatusSchema>;
export type ReviewInviteLookupData = z.infer<typeof reviewInviteLookupSchema>;
export type ReviewInviteSubmitData = z.infer<typeof reviewInviteSubmitSchema>;
