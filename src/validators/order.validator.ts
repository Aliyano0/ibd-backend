import { z } from "zod";
import { giftMessageSchema } from "@utils/gift-wrap.js";

// ═══════════════════════════════════════════════════════════════
// Phone Number Normalization
// ═══════════════════════════════════════════════════════════════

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

// Order Validators

const DELIVERY_REQUIRED = "Please select a delivery method";

export const createOrderSchema = z
  .object({
    shippingAddress: z.object({
      fullName: z.string().min(1, "Full name is required"),
      phoneNumber: z
        .string()
        .transform(normalizePhone)
        .refine((val) => /^\+92[0-9]{10}$/.test(val), "Invalid Pakistani phone number"),
      addressLine1: z.string().min(1, "Address line 1 is required"),
      addressLine2: z.string().optional(),
      city: z.string().min(1, "City is required"),
      state: z.string().min(1, "State is required"),
      postalCode: z.string().min(1, "Postal code is required"),
      country: z.string().default("Pakistan"),
    }),
    billingAddress: z
      .object({
        fullName: z.string().min(1, "Full name is required"),
        phoneNumber: z
          .string()
          .transform(normalizePhone)
          .refine((val) => /^\+92[0-9]{10}$/.test(val), "Invalid Pakistani phone number"),
        addressLine1: z.string().min(1, "Address line 1 is required"),
        addressLine2: z.string().optional(),
        city: z.string().min(1, "City is required"),
        state: z.string().min(1, "State is required"),
        postalCode: z.string().min(1, "Postal code is required"),
        country: z.string().default("Pakistan"),
      })
      .optional(),
    paymentMethod: z.enum(["COD", "BANK_TRANSFER", "XPAY_ONLINE"], {
      message: "Payment method must be COD, BANK_TRANSFER or XPAY_ONLINE",
    }),
    // Bank transfer fields (required when paymentMethod is BANK_TRANSFER — enforced via superRefine)
    paymentAccountSelected: z.enum(["bank", "easypaisa", "jazzcash", "nayapay"]).optional(),
    receiptToken: z.string().min(1, "Receipt token is required for bank transfer").optional(),
    notes: z.string().optional(),
    sameAsShipping: z.boolean().optional().default(false),

    // Guest checkout fields
    guestEmail: z.string().email("Valid email is required").optional(),
    guestPhone: z
      .string()
      .transform(normalizePhone)
      .refine((val) => /^\+92[0-9]{10}$/.test(val), "Invalid Pakistani phone number")
      .optional(),
    guestFullName: z.string().min(1, "Full name is required").optional(),

    // Cart items for guest orders (no DB cart)
    items: z
      .array(
        z.object({
          productId: z.string().min(1, "Product ID is required"),
          variantId: z.string().optional(),
          quantity: z.number().int().positive("Quantity must be positive"),
          // Optional gift wrap for this line (spec 047) — the fee is applied by the server
          giftWrap: z.boolean().optional(),
          giftMessage: giftMessageSchema,
        }),
      )
      .optional(),

    // Optional account creation during checkout
    createAccount: z.boolean().optional().default(false),
    password: z.string().min(8, "Password must be at least 8 characters").optional(),

    // Shipping and promo code (for security validation)
    // Required: the delivery cost comes from it, so an order without one used to be charged Rs. 0 (spec 051 §7.7)
    shippingMethodId: z.string({ message: DELIVERY_REQUIRED }).min(1, DELIVERY_REQUIRED),
    promoCode: z.string().max(50).optional(),
    expectedTotal: z.number().positive().optional(), // For price verification

    // Honeypot field for bot detection
    _honeypot: z.string().optional(),
  })
  // Bank transfer orders must carry an account selection and a pre-uploaded receipt token
  .superRefine((data, ctx) => {
    if (data.paymentMethod === "BANK_TRANSFER") {
      if (!data.paymentAccountSelected) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["paymentAccountSelected"],
          message:
            "Bank transfer requires selecting an account (bank, easypaisa, jazzcash, nayapay)",
        });
      }
      if (!data.receiptToken) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["receiptToken"],
          message: "Bank transfer requires an uploaded payment receipt",
        });
      }
    }
  });

export const updateOrderStatusSchema = z.object({
  status: z.enum(
    [
      "PENDING",
      "CONFIRMED",
      "PROCESSING",
      "SHIPPED",
      "DELIVERED",
      "CANCELLED",
      "REFUNDED",
      "PAYMENT_REJECTED",
    ],
    {
      message:
        "Status must be one of: PENDING, CONFIRMED, PROCESSING, SHIPPED, DELIVERED, CANCELLED, REFUNDED, PAYMENT_REJECTED",
    },
  ),
  notes: z.string().optional(),
});

/** Staff mark a gift-wrapped line as wrapped (or undo it) — spec 047 */
export const markItemWrappedSchema = z.object({
  wrapped: z.boolean(),
});

export const cancelOrderSchema = z.object({
  reason: z.string().min(1, "Cancellation reason is required"),
});

/**
 * Manual payment-status update (admin) — used to mark COD payment as
 * collected on delivery. Bank transfers verify through the payment
 * verification flow instead (spec 023).
 */
export const updateOrderPaymentStatusSchema = z.object({
  paymentStatus: z.enum(["PAID", "REFUNDED"], {
    message: "Payment status must be one of: PAID, REFUNDED",
  }),
});

export const orderQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(10),
  status: z
    .enum([
      "PENDING",
      "CONFIRMED",
      "PROCESSING",
      "SHIPPED",
      "DELIVERED",
      "CANCELLED",
      "REFUNDED",
      "PAYMENT_REJECTED",
    ])
    .optional(),
  userId: z.string().optional(),
  /** `pending` = a gift-wrapped line still to wrap; `any` = has gift wrap at all, done or not (spec 047) */
  giftWrap: z.enum(["pending", "any"]).optional(),
  startDate: z.coerce.date().optional(),
  endDate: z.coerce.date().optional(),
  sortBy: z.string().optional().default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).optional().default("desc"),
});

// Type exports
export type CreateOrderData = z.infer<typeof createOrderSchema>;
export type UpdateOrderStatusData = z.infer<typeof updateOrderStatusSchema>;
export type UpdateOrderPaymentStatusData = z.infer<typeof updateOrderPaymentStatusSchema>;
export type CancelOrderData = z.infer<typeof cancelOrderSchema>;
export type OrderQueryData = z.infer<typeof orderQuerySchema>;

export const trackOrderSchema = z.object({
  email: z.string().email("Valid email is required"),
  orderNumber: z.string().min(1, "Order number is required"),
});

export type TrackOrderData = z.infer<typeof trackOrderSchema>;
