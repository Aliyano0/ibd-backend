import { z } from "zod";

/**
 * Bulk-order / school-list inquiries (spec 045).
 */

/** Which button the customer used. Fixed list so the column can't be filled with arbitrary text. */
export const INQUIRY_SOURCES = [
  "hero-bulk",
  "hero-school",
  "home-band",
  "bulk-order-page",
] as const;

/**
 * Turn what a customer types into international digits, or `null` if it can't be a phone number.
 *   "0333 235 9864"   -> "923332359864"   (Pakistani national format)
 *   "+92 333 2359864" -> "923332359864"
 *   "0092-333-2359864"-> "923332359864"
 * The result is also exactly what a `https://wa.me/<digits>` link needs.
 */
export function normalizePhone(raw: string): string | null {
  const cleaned = raw.replace(/[\s\-().]/g, "");
  if (!/^\+?\d+$/.test(cleaned)) return null;

  let digits = cleaned.replace(/^\+/, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0") && digits.length === 11) digits = `92${digits.slice(1)}`;

  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}

export const createInquirySchema = z.object({
  type: z.enum(["BULK_ORDER", "SCHOOL_LIST"]),
  name: z.string().trim().min(2, "Please enter your name").max(100, "Name is too long"),
  phone: z
    .string()
    .trim()
    .refine((v) => normalizePhone(v) !== null, "Please enter a valid phone number")
    .transform((v) => normalizePhone(v) as string),
  email: z
    .union([z.literal(""), z.string().trim().email("Please enter a valid email address").max(254)])
    .optional()
    .transform((v) => (v ? v : undefined)),
  message: z
    .string()
    .trim()
    .min(10, "Please tell us a little more about what you need")
    .max(2000, "Message is too long"),
  quantity: z.string().trim().max(100, "Quantity is too long").optional(),
  deliveryArea: z.string().trim().max(150, "Delivery area is too long").optional(),
  source: z.enum(INQUIRY_SOURCES).optional(),
  /** Honeypot: a hidden field real visitors never fill. Any value means a bot. */
  website: z.string().max(500).optional(),
});

export type CreateInquiryInput = z.infer<typeof createInquirySchema>;
