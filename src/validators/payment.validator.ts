import { z } from 'zod';

// ═══════════════════════════════════════════════════════════════
// Bank/Wallet Transfer Payment Validators (Spec 023)
// ═══════════════════════════════════════════════════════════════

export const PAYMENT_ACCOUNTS = ['bank', 'easypaisa', 'jazzcash', 'nayapay'] as const;
export type PaymentAccount = (typeof PAYMENT_ACCOUNTS)[number];

/**
 * Re-upload receipt for an order (after payment rejection, or rare PENDING case).
 * Authenticated users prove ownership via JWT; guests via matching guestEmail.
 */
export const reUploadReceiptSchema = z
  .object({
    receiptToken: z.string().min(1, 'Receipt token is required'),
    guestEmail: z.string().email('Valid email is required').optional(), // required for guest ownership (enforced in controller)
    _honeypot: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data._honeypot) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['_honeypot'],
        message: 'Invalid submission',
      });
    }
  });

/**
 * Admin verify payment — rejectionReason required when approved = false
 */
export const verifyPaymentSchema = z
  .object({
    approved: z.boolean(),
    rejectionReason: z.string().min(1).max(1000).optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.approved && !data.rejectionReason) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rejectionReason'],
        message: 'Rejection reason is required when rejecting a payment',
      });
    }
  });

/**
 * Admin pending verification list query
 */
export const pendingVerificationQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
  sortBy: z.enum(['newest', 'oldest', 'amount']).optional().default('newest'),
  timeRange: z.enum(['today', 'week', 'month', 'all']).optional().default('all'),
});

/**
 * Admin verification history query
 */
export const verificationHistoryQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
  status: z.enum(['approved', 'rejected', 'all']).optional().default('all'),
  dateFrom: z.coerce.date().optional(),
  dateTo: z.coerce.date().optional(),
});

/**
 * Create/update draft order (abandoned checkout recovery)
 * Snapshot totals are advisory only — always re-validated server-side on resume.
 */
export const createDraftOrderSchema = z
  .object({
    guestEmail: z.string().email('Valid email is required').optional(),
    shippingAddress: z.object({
      fullName: z.string().min(1, 'Full name is required'),
      phoneNumber: z.string().min(1, 'Phone number is required'),
      addressLine1: z.string().min(1, 'Address line 1 is required'),
      addressLine2: z.string().optional(),
      city: z.string().min(1, 'City is required'),
      state: z.string().min(1, 'State is required'),
      postalCode: z.string().min(1, 'Postal code is required'),
      country: z.string().default('Pakistan'),
    }),
    billingAddress: z
      .object({
        fullName: z.string().min(1, 'Full name is required'),
        phoneNumber: z.string().min(1, 'Phone number is required'),
        addressLine1: z.string().min(1, 'Address line 1 is required'),
        addressLine2: z.string().optional(),
        city: z.string().min(1, 'City is required'),
        state: z.string().min(1, 'State is required'),
        postalCode: z.string().min(1, 'Postal code is required'),
        country: z.string().default('Pakistan'),
      })
      .optional(),
    sameAsShipping: z.boolean().optional().default(false),
    items: z
      .array(
        z.object({
          productId: z.string().min(1, 'Product ID is required'),
          variantId: z.string().optional(),
          quantity: z.number().int().positive('Quantity must be positive'),
        }),
      )
      .min(1, 'At least one item is required'),
    paymentMethod: z.enum(['COD', 'BANK_TRANSFER']),
    paymentAccountSelected: z.enum(PAYMENT_ACCOUNTS).optional(),
    subtotal: z.number().nonnegative(),
    shippingCost: z.number().nonnegative().optional().default(0),
    discountAmount: z.number().nonnegative().optional().default(0),
    total: z.number().nonnegative(),
    promoCode: z.string().max(50).optional(),
    shippingMethodId: z.string().optional(),
    _honeypot: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data._honeypot) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['_honeypot'],
        message: 'Invalid submission',
      });
    }
  });

// Note: guestEmail requirement is re-checked in the service against the JWT
// (authenticated users get their email from the session, not the body).

export type ReUploadReceiptData = z.infer<typeof reUploadReceiptSchema>;
export type VerifyPaymentData = z.infer<typeof verifyPaymentSchema>;
export type PendingVerificationQueryData = z.infer<typeof pendingVerificationQuerySchema>;
export type VerificationHistoryQueryData = z.infer<typeof verificationHistoryQuerySchema>;
export type CreateDraftOrderData = z.infer<typeof createDraftOrderSchema>;

/**
 * "Email me my saved checkout" (Spec 040 §7) — guest-initiated resume link.
 * The response is identical whether or not a draft exists, so the endpoint cannot
 * be used to probe which addresses have an active saved checkout.
 */
export const sendDraftLinkSchema = z.object({
  email: z.string().trim().email('A valid email address is required'),
  _honeypot: z.string().optional(),
});

export type SendDraftLinkData = z.infer<typeof sendDraftLinkSchema>;
