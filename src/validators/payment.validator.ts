import { z } from "zod";
import { giftMessageSchema } from "@utils/gift-wrap.js";
import { kitRequestSchema } from "./quote.validator.js";

// ═══════════════════════════════════════════════════════════════
// Bank/Wallet Transfer Payment Validators (Spec 023)
// ═══════════════════════════════════════════════════════════════

export const PAYMENT_ACCOUNTS = ["bank", "easypaisa", "jazzcash", "nayapay"] as const;
export type PaymentAccount = (typeof PAYMENT_ACCOUNTS)[number];

/**
 * Re-upload receipt for an order (after payment rejection, or rare PENDING case).
 * Authenticated users prove ownership via JWT; guests via matching guestEmail.
 */
export const reUploadReceiptSchema = z
  .object({
    receiptToken: z.string().min(1, "Receipt token is required"),
    guestEmail: z.string().email("Valid email is required").optional(), // required for guest ownership (enforced in controller)
    _honeypot: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data._honeypot) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["_honeypot"],
        message: "Invalid submission",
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
        path: ["rejectionReason"],
        message: "Rejection reason is required when rejecting a payment",
      });
    }
  });

/**
 * Admin pending verification list query
 */
export const pendingVerificationQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
  sortBy: z.enum(["newest", "oldest", "amount"]).optional().default("newest"),
  timeRange: z.enum(["today", "week", "month", "all"]).optional().default("all"),
});

/**
 * Admin verification history query
 */
export const verificationHistoryQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
  status: z.enum(["approved", "rejected", "all"]).optional().default("all"),
  dateFrom: z.coerce.date().optional(),
  dateTo: z.coerce.date().optional(),
});

/**
 * Create/update draft order (abandoned checkout recovery)
 * Snapshot totals are advisory only — always re-validated server-side on resume.
 */
export const createDraftOrderSchema = z
  .object({
    guestEmail: z.string().email("Valid email is required").optional(),
    shippingAddress: z.object({
      fullName: z.string().min(1, "Full name is required"),
      phoneNumber: z.string().min(1, "Phone number is required"),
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
        phoneNumber: z.string().min(1, "Phone number is required"),
        addressLine1: z.string().min(1, "Address line 1 is required"),
        addressLine2: z.string().optional(),
        city: z.string().min(1, "City is required"),
        state: z.string().min(1, "State is required"),
        postalCode: z.string().min(1, "Postal code is required"),
        country: z.string().default("Pakistan"),
      })
      .optional(),
    sameAsShipping: z.boolean().optional().default(false),
    items: z
      .array(
        z.object({
          productId: z.string().min(1, "Product ID is required"),
          variantId: z.string().optional(),
          quantity: z.number().int().positive("Quantity must be positive"),
          // Gift wrap choice (spec 047) — re-checked against the current switch and fee on resume
          giftWrap: z.boolean().optional(),
          giftMessage: giftMessageSchema,
        }),
      )
      .default([]),
    // Kits in the checkout (spec 057 §6); at least one item or kit is needed
    kits: z.array(kitRequestSchema).max(20).optional(),
    paymentMethod: z.enum(["COD", "BANK_TRANSFER"]),
    paymentAccountSelected: z.enum(PAYMENT_ACCOUNTS).optional(),
    subtotal: z.number().nonnegative(),
    shippingCost: z.number().nonnegative().optional().default(0),
    discountAmount: z.number().nonnegative().optional().default(0),
    total: z.number().nonnegative(),
    promoCode: z.string().max(50).optional(),
    shippingMethodId: z.string().optional(),
    // The resume link the shopper opened this checkout with. A save keeps it working (spec 058).
    resumeToken: z.string().max(128).optional(),
    _honeypot: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.items.length === 0 && (data.kits?.length ?? 0) === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items"],
        message: "At least one item is required",
      });
    }
    if (data._honeypot) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["_honeypot"],
        message: "Invalid submission",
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

// ═══════════════════════════════════════════════════════════════
// XPay Online Payment Validators (Spec 041)
// ═══════════════════════════════════════════════════════════════

/**
 * Create a PaymentIntent for an order (§5.1).
 *
 * `paymentMethod` is the **SDK-side** value the element uses (`card`,
 * `jazzcash`). The API value sent to XPay is resolved server-side from the
 * registry (`xpay.constants.ts`), so a client can never inject an arbitrary
 * provider string — and only methods that are embedded + enabled are accepted
 * (enforced in the service, which knows the registry).
 *
 * `guestEmail`/`orderNumber` are the guest ownership proof (§5.1). They are
 * optional here because authenticated callers prove ownership with their JWT;
 * the service enforces whichever applies, exactly as the receipt endpoints do.
 */
export const xpayCreateIntentSchema = z
  .object({
    orderId: z.string().trim().min(1, "Order ID is required"),
    // SDK-side method naming, mapped to the API value server-side (§2.7). The
    // enum is the complete SDK vocabulary; which of them we *offer* is decided by
    // the registry (embedded + enabled), not by this schema.
    paymentMethod: z
      .enum(["card", "jazzcash", "easypaisa", "googlepay", "bnpl", "rtp", "dqr"])
      .default("card"),
    guestEmail: z.string().trim().email("A valid email address is required").optional(),
    orderNumber: z.string().trim().min(1, "Order number is required").max(64).optional(),
    _honeypot: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (data._honeypot) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["_honeypot"],
        message: "Invalid submission",
      });
    }

    // Guests must supply BOTH proof fields or neither — mirrors reUploadReceipt.
    // Sending only one is a client bug, and catching it here keeps a half-proof
    // from reaching the ownership check (where it would read as "no proof").
    if (data.guestEmail && !data.orderNumber) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["orderNumber"],
        message: "Order number is required for guest payments",
      });
    }
    if (data.orderNumber && !data.guestEmail) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["guestEmail"],
        message: "Email is required for guest payments",
      });
    }
  });

export const xpayIntentIdParamSchema = z.object({
  // Rejecting malformed PI ids at the edge keeps junk out of the attempt lookup
  // and out of the logs.
  paymentIntentId: z.string().regex(/^xpay_pi_[A-Za-z0-9_-]+$/, "Invalid payment intent id"),
});

export const xpayOrderIdParamSchema = z.object({
  orderId: z.string().trim().min(1, "Order ID is required"),
});

/**
 * `?refresh=1` opts into a live XPay retrieve (§5.2). Anything else keeps the
 * call a pure database read, which is what makes the status endpoints cheap and
 * immune to a gateway outage.
 */
const refreshFlag = z.enum(["1", "true", "0", "false"]).optional();

/** The guest ownership proof pair, worded identically in every schema that takes it. */
const guestEmailField = z.string().trim().email("A valid email address is required").optional();
const orderNumberField = z.string().trim().min(1, "Order number is required").max(64).optional();

/**
 * §5.2 — status by **PaymentIntent**. The email alone is the proof: the PI id this
 * route is addressed by only ever existed in the tab that created it (A5), so
 * `guestEmail` is the *second* factor rather than the only one.
 */
export const xpayStatusQuerySchema = z.object({
  refresh: refreshFlag,
  guestEmail: guestEmailField,
});

/**
 * §5.2b — status by **order**, the recovery path. Guests prove with the same pair
 * intent creation requires (`guestEmail` **and** `orderNumber`, §9.4): the order id
 * travels in URLs and support mail, whereas the PI id never leaves the tab — so on
 * this route the email alone is not enough (§9.4: "never by order id alone").
 *
 * Both-or-neither is enforced here (mirroring `xpayCreateIntentSchema`) so a
 * half-proof is a visible `422` client bug instead of an ownership check that reads
 * the missing half as "no proof" and answers a misleading `403`.
 */
export const xpayOrderStatusQuerySchema = z
  .object({
    refresh: refreshFlag,
    guestEmail: guestEmailField,
    orderNumber: orderNumberField,
  })
  .superRefine((data, ctx) => {
    if (data.guestEmail && !data.orderNumber) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["orderNumber"],
        message: "Order number is required for guest status requests",
      });
    }
    if (data.orderNumber && !data.guestEmail) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["guestEmail"],
        message: "Email is required for guest status requests",
      });
    }
  });

/** `refresh=1` / `refresh=true` mean "ask XPay now", everything else is DB-only. */
// (The predicate itself lives in xpay.service.ts, next to the code it gates.)

export type XPayCreateIntentData = z.infer<typeof xpayCreateIntentSchema>;
export type XPayStatusQueryData = z.infer<typeof xpayStatusQuerySchema>;
export type XPayOrderStatusQueryData = z.infer<typeof xpayOrderStatusQuerySchema>;
export type XPayIntentIdParamData = z.infer<typeof xpayIntentIdParamSchema>;
export type XPayOrderIdParamData = z.infer<typeof xpayOrderIdParamSchema>;

/**
 * "Email me my saved checkout" (Spec 040 §7) — guest-initiated resume link.
 * The response is identical whether or not a draft exists, so the endpoint cannot
 * be used to probe which addresses have an active saved checkout.
 */
export const sendDraftLinkSchema = z.object({
  email: z.string().trim().email("A valid email address is required"),
  _honeypot: z.string().optional(),
});

export type SendDraftLinkData = z.infer<typeof sendDraftLinkSchema>;
