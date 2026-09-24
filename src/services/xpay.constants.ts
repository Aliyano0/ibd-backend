/**
 * XPay gateway constants (spec 041 §6.4).
 *
 * The single place where XPay's vocabulary and every PKR/unit decision live, so
 * no controller, component or service needs to hard-code a provider string.
 */

import { Prisma } from '@prisma/client';

type Decimal = Prisma.Decimal;

// ── Currency & units ─────────────────────────────────────────────────────────

/** The only currency we transact in; verified against the webhook (§7.5). */
export const XPAY_CURRENCY = 'PKR';

// ── Payment methods (G3) ─────────────────────────────────────────────────────

/**
 * How a method is completed. **Not every XPay method is embedded** — JazzCash
 * BNPL is server-to-server plus a redirect today, and future methods may add
 * saved-token flows. Recording the mode here prevents a later "assume it is an
 * element" mistake that would silently break the checkout.
 */
export type XPayIntegrationMode = 'embedded' | 'redirect' | 'server-to-server' | 'saved-token';

export interface XPayPaymentMethodConfig {
  /** Value sent as `payment_method_types` on the PaymentIntent (API) */
  apiValue: string;
  /** Value passed to the SDK element's `paymentMethods` option (UI) */
  sdkValue: string;
  /** How the customer completes this method */
  integrationMode: XPayIntegrationMode;
  /** Human label for the payment panel */
  label: string;
  /**
   * Merchant-account availability, flipped after XAP gateway configuration.
   * Only `enabled && integrationMode === 'embedded'` methods may be offered.
   */
  enabled: boolean;
}

/**
 * The method registry. `apiValue` and `sdkValue` are NOT interchangeable — the
 * docs use different spellings for the same method, which is a documented trap.
 */
export const XPAY_METHODS: Record<string, XPayPaymentMethodConfig> = {
  card: {
    apiValue: 'card',
    sdkValue: 'card',
    integrationMode: 'embedded',
    label: 'Card',
    enabled: true,
  },
  jazzcash: {
    apiValue: 'jazzcash-wallet',
    sdkValue: 'jazzcash',
    integrationMode: 'embedded',
    label: 'JazzCash',
    enabled: true,
  },
  easypaisa: {
    apiValue: 'easypaisa-wallet',
    sdkValue: 'easypaisa',
    integrationMode: 'embedded',
    label: 'Easypaisa',
    enabled: false,
  },
  googlepay: {
    apiValue: 'Google Pay',
    sdkValue: 'googlepay',
    integrationMode: 'embedded',
    label: 'Google Pay',
    enabled: false,
  },
  bnpl: {
    apiValue: 'baadmay',
    sdkValue: 'bnpl',
    integrationMode: 'embedded',
    label: 'Baadmay',
    enabled: false,
  },
  raast_rtp: {
    apiValue: 'rtp',
    sdkValue: 'rtp',
    integrationMode: 'embedded',
    label: 'Raast (request to pay)',
    enabled: false,
  },
  raast_dqr: {
    apiValue: 'dqr',
    sdkValue: 'dqr',
    integrationMode: 'embedded',
    label: 'Raast (QR)',
    enabled: false,
  },
  jazzcash_bnpl: {
    apiValue: 'jazzcash-bnpl',
    sdkValue: 'jazzcash-bnpl',
    integrationMode: 'server-to-server',
    label: 'JazzCash BNPL',
    enabled: false,
  },
};

/** Methods that may be offered in checkout today (embedded + enabled). */
export const getXPayCheckoutMethods = (): XPayPaymentMethodConfig[] =>
  Object.values(XPAY_METHODS).filter(
    (method) => method.enabled && method.integrationMode === 'embedded',
  );

/** Look up a registry entry by the SDK value the UI sends. */
export const getXPayMethodBySdkValue = (
  sdkValue: string,
): XPayPaymentMethodConfig | undefined => XPAY_METHODS[sdkValue];

// ── PaymentIntent statuses ───────────────────────────────────────────────────

/**
 * The statuses XPay documents. Held and compared **verbatim** (never translated)
 * so a provider-side change is visible in our own data; the mapping to our own
 * enums happens in exactly one place (`xpay.mapper.ts`).
 *
 * Q17: if support publishes a wider enum, extend this list rather than guessing.
 */
export const XPAY_PI_STATUS = {
  REQUIRES_PAYMENT_METHOD: 'requires_payment_method',
  REQUIRES_ACTION: 'requires_action',
  REQUIRES_CAPTURE: 'requires_capture',
  SUCCEEDED: 'succeeded',
} as const;

export type XPayPiStatus = (typeof XPAY_PI_STATUS)[keyof typeof XPAY_PI_STATUS];

/**
 * Statuses that may still change. `requires_action` in particular is NOT final:
 * a later notification for the same PaymentIntent must still be applied, which
 * is why the webhook ledger keys on the status transition (§7.4).
 */
export const XPAY_NON_TERMINAL_PI_STATUSES: readonly string[] = [
  XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD,
  XPAY_PI_STATUS.REQUIRES_ACTION,
  XPAY_PI_STATUS.REQUIRES_CAPTURE,
];

export const isNonTerminalPiStatus = (status: string | null | undefined): boolean =>
  typeof status === 'string' && XPAY_NON_TERMINAL_PI_STATUSES.includes(status);

export const isSucceededPiStatus = (status: string | null | undefined): boolean =>
  status === XPAY_PI_STATUS.SUCCEEDED;

// ── Webhook ──────────────────────────────────────────────────────────────────

/** Case-sensitive, per the docs. There is exactly one payment event. */
export const XPAY_WEBHOOK_EVENT_TYPE = 'PAYMENT_INTENT_NOTIFICATION';
export const XPAY_WEBHOOK_SIGNATURE_HEADER = 'x-signature';

/** Our correlation keys, sent in the PaymentIntent `metadata` (§2.3). */
export const XPAY_METADATA_KEYS = {
  ORDER_REFERENCE: 'order_reference',
  ORDER_ID: 'order_id',
  ATTEMPT: 'attempt',
} as const;

// ── API paths ────────────────────────────────────────────────────────────────

export const XPAY_API_PATHS = {
  CREATE_INTENT: '/public/v1/payment/intent',
  RETRIEVE_INTENT: (paymentIntentId: string): string =>
    `/public/v1/payment/intent/details/${paymentIntentId}`,
} as const;

// ── Amount conversion ────────────────────────────────────────────────────────

export interface XPayAmount {
  /** Whole PKR, as sent to XPay */
  amount: number;
  /** amount − order total. Zero for the common whole-rupee case. */
  roundingAdjustment: Decimal;
}

/**
 * `Order.total` (Decimal(10,2), PKR major units) → the integer `amount` we send.
 *
 * Per §2.3: `amount` is PKR in **whole rupees**, and a fractional total is
 * rounded **up** (product-owner decision). Ceiling never under-charges the
 * customer relative to the order total, and the adjustment is persisted
 * (`Payment.xpayRoundingAdjustment`) so the order is always reconcilable.
 *
 * Decimal arithmetic only (Prisma ships decimal.js) — no float multiplication,
 * so `1499.50 * 1` can never become `1499.4999999`.
 *
 * Zero and negative totals throw: they are invalid orders, and failing loudly
 * here is far better than sending a nonsense amount to a payment gateway.
 */
export const toXPayAmount = (total: Decimal | number | string): XPayAmount => {
  const value = new Prisma.Decimal(String(total));

  if (value.isNegative() || value.isZero()) {
    throw new RangeError(`XPay amount must be greater than zero (received ${String(total)})`);
  }

  const amount = value.ceil();
  return { amount: amount.toNumber(), roundingAdjustment: amount.minus(value) };
};

/** True when the total has paisa (so the ceiling round changes the figure). */
export const isFractionalTotal = (total: Decimal | number | string): boolean =>
  !new Prisma.Decimal(String(total)).isInteger();