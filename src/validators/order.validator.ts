import { z } from "zod";
import { kitRequestSchema } from "./quote.validator.js";
import {
  checkoutAddressSchema,
  checkoutItemSchema,
  guestEmailSchema,
  pakistaniPhoneSchema,
} from "./shared/order-fields.js";
import { reportDate } from "./shared/report-date.js";

// Order Validators

const DELIVERY_REQUIRED = "Please select a delivery method";

export const createOrderSchema = z
  .object({
    shippingAddress: checkoutAddressSchema,
    billingAddress: checkoutAddressSchema.optional(),
    paymentMethod: z.enum(["COD", "BANK_TRANSFER", "XPAY_ONLINE"], {
      message: "Payment method must be COD, BANK_TRANSFER or XPAY_ONLINE",
    }),
    // Bank transfer fields (required when paymentMethod is BANK_TRANSFER — enforced via superRefine)
    paymentAccountSelected: z.enum(["bank", "easypaisa", "jazzcash", "nayapay"]).optional(),
    receiptToken: z.string().min(1, "Receipt token is required for bank transfer").optional(),
    notes: z.string().optional(),
    sameAsShipping: z.boolean().optional().default(false),

    // Guest checkout fields
    guestEmail: guestEmailSchema,
    guestPhone: pakistaniPhoneSchema.optional(),
    guestFullName: z.string().min(1, "Full name is required").optional(),

    // Cart items for guest orders (no DB cart)
    items: z.array(checkoutItemSchema).optional(),

    // Kits in the cart (spec 057 §6): optional, so the old storefront works. A guest sends them here; a signed-in
    // customer's kits come from the cart, as their items do.
    kits: z.array(kitRequestSchema).max(20).optional(),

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

// ═══════════════════════════════════════════════════════════════
// Courier tracking (spec 055 §5)
// ═══════════════════════════════════════════════════════════════

/**
 * The same shipment fields are used by PUT /admin/orders/:id/shipment and by the
 * SHIPPED step of the status update, so the two paths cannot validate differently.
 */
export const shipmentFieldsSchema = z.object({
  courierName: z
    .string()
    .trim()
    .min(1, "Courier name is required")
    .max(60, "Courier name is too long"),
  trackingNumber: z
    .string()
    .trim()
    .min(1, "Tracking number is required")
    .max(80, "Tracking number is too long")
    .regex(/^[A-Za-z0-9 /-]+$/, "Use letters, numbers, spaces, '-' and '/' only"),
  trackingUrl: z
    .string()
    .trim()
    .max(2048, "Tracking link is too long")
    .url("Tracking link must be a valid URL")
    .refine((url) => /^https:\/\/\S+$/i.test(url), "Tracking link must be an https:// URL")
    .optional(),
});

export const upsertShipmentSchema = shipmentFieldsSchema;

export const updateOrderStatusSchema = z
  .object({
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
    /** Spec 055 §5 — optional on the SHIPPED step; "ship without tracking" stays allowed. */
    shipment: shipmentFieldsSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.shipment && data.status !== "SHIPPED") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["shipment"],
        message: "Shipment details can only be saved when the status is SHIPPED",
      });
    }
  });

/** Staff mark a gift-wrapped line as wrapped (or undo it) — spec 047 */
export const markItemWrappedSchema = z.object({
  wrapped: z.boolean(),
});

export type MarkItemWrappedData = z.infer<typeof markItemWrappedSchema>;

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
  /** A plain day means that whole Karachi day, as in the reports (spec 061 D5); a date with a time is taken as written */
  startDate: reportDate("00:00:00.000"),
  endDate: reportDate("23:59:59.999"),
  sortBy: z.string().optional().default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).optional().default("desc"),
});

// Type exports
export type CreateOrderData = z.infer<typeof createOrderSchema>;
export type UpdateOrderStatusData = z.infer<typeof updateOrderStatusSchema>;
export type UpsertShipmentData = z.infer<typeof upsertShipmentSchema>;
export type UpdateOrderPaymentStatusData = z.infer<typeof updateOrderPaymentStatusSchema>;
export type CancelOrderData = z.infer<typeof cancelOrderSchema>;
export type OrderQueryData = z.infer<typeof orderQuerySchema>;

export const trackOrderSchema = z.object({
  email: z.string().email("Valid email is required"),
  orderNumber: z.string().min(1, "Order number is required"),
});

export type TrackOrderData = z.infer<typeof trackOrderSchema>;

// ============================================================
// Manual order API (spec 054 §4.3) — staff enters orders from WhatsApp, phone, etc.
// ============================================================

export const MANUAL_CHANNELS = ["WHATSAPP", "MESSENGER", "PHONE", "IN_STORE", "OTHER"] as const;

export type ManualOrderChannel = (typeof MANUAL_CHANNELS)[number];

export const createManualOrderSchema = z
  .object({
    channel: z.enum(MANUAL_CHANNELS, {
      message: "Channel must be one of: WHATSAPP, MESSENGER, PHONE, IN_STORE, OTHER",
    }),

    // Customer — email is optional; emails only sent when present
    fullName: z.string().min(1, "Full name is required"),
    phoneNumber: pakistaniPhoneSchema,
    email: z.string().email("Invalid email").optional(),

    // Address — postal code optional (spec 054 §4.3)
    addressLine1: z.string().min(1, "Address line 1 is required"),
    addressLine2: z.string().optional(),
    city: z.string().min(1, "City is required"),
    // Never guessed here: with prices by region on, an order without a province is refused (spec 063)
    state: z.string().trim().min(1, "State is required").optional(),
    postalCode: z.string().optional(),

    // Lines — from catalogue, admin may override unitPrice via checkbox
    items: z
      .array(
        z.object({
          productId: z.string().min(1, "Product ID is required"),
          variantId: z.string().optional(),
          quantity: z.number().int().positive("Quantity must be positive"),
          unitPrice: z.number().min(0, "Unit price must be 0 or more").max(99999999.99).optional(),
          giftWrap: z.boolean().optional(),
          giftMessage: z.string().max(120).optional(),
        }),
      )
      .default([]),

    // Kits (spec 057 §6): at their set price, never hand-priced. At least one item or kit is needed.
    kits: z.array(kitRequestSchema).max(20).optional(),

    // Delivery — required (spec 051 §7.7)
    shippingMethodId: z.string({ message: DELIVERY_REQUIRED }).min(1, DELIVERY_REQUIRED),
    // Admin override: must match server-computed cost unless admin
    shippingCost: z.number().min(0).max(99999999.99).optional(),

    // Discount — admin only, up to goods subtotal, requires reason when > 0
    discountAmount: z.number().min(0).max(99999999.99).optional(),
    discountReason: z.string().max(255).optional(),

    // Payment — COD or BANK_TRANSFER only (no XPAY_ONLINE for manual)
    paymentMethod: z.enum(["COD", "BANK_TRANSFER"], {
      message: "Payment method must be COD or BANK_TRANSFER",
    }),
    // Bank transfer received: which account, and mark as received now
    paymentReceived: z.boolean().optional().default(false),
    paymentAccountSelected: z.enum(["bank", "easypaisa", "jazzcash", "nayapay"]).optional(),

    // Notes
    notes: z.string().optional(),

    // Idempotency — required by spec 053/054; key is a UUID
    expectedTotal: z.number().nonnegative("Expected total must be 0 or more"),
  })
  .superRefine((data, ctx) => {
    if (data.items.length === 0 && (data.kits?.length ?? 0) === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items"],
        message: "At least one item is required",
      });
    }
    // Admin discount requires reason when > 0
    if ((data.discountAmount ?? 0) > 0 && !data.discountReason) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["discountReason"],
        message: "Discount reason is required when discount amount is greater than 0",
      });
    }

    // Bank transfer received requires account selection
    if (data.paymentMethod === "BANK_TRANSFER" && data.paymentReceived) {
      if (!data.paymentAccountSelected) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["paymentAccountSelected"],
          message: "Received bank transfer requires an account selection",
        });
      }
    }

    // Bank transfer not yet received: no receipt token needed (spec 054 §4.4)
    // — but no account required either; verification happens later
  });

export type CreateManualOrderData = z.infer<typeof createManualOrderSchema>;
