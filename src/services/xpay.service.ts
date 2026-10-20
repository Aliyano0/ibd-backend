/**
 * XPay orchestration (spec 041 §5.1, §5.2, §6.3).
 *
 * **Single-writer rule (§6.3):** every state transition in this feature goes
 * through this module — the intent endpoint, the status `refresh` path and the
 * reconciliation job all call the same functions. One code path is one place to
 * reason about idempotency.
 *
 * Phase 3 scope: intent creation, both status endpoints, pre-intent
 * reconciliation (A6/C2), the in-flight lock (B2) and the attempt cap (B1).
 * Fulfilment (`applySucceededIntent`) and the webhook land in Phase 4 and reuse
 * these same primitives.
 */

import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@config/database.js";
import { XPAY_CONFIG } from "@config/xpay.js";
import { getSigned, postSigned, xpayBreaker } from "@services/xpay.client.js";
import {
  XPAY_API_PATHS,
  XPAY_INTENT_METHOD_TYPES,
  XPAY_METADATA_KEYS,
  getXPayCheckoutMethods,
  getXPayMethodBySdkValue,
  isNonTerminalPiStatus,
  isSucceededPiStatus,
  isXPayIntentMethodType,
  toXPayAmount,
  type XPayIntentMethodType,
  type XPayPaymentMethodConfig,
} from "@services/xpay.constants.js";
import {
  classifyProviderFailure,
  deriveIntentVerdict,
  type XPayFailureClassification,
  type XPayIntentVerdict,
} from "@services/xpay.mapper.js";
import {
  NON_TERMINAL_STATUSES,
  assertTransition,
  predecessorsOf,
  type InternalPaymentStatus,
} from "@services/payment.state-machine.js";
import { sendPaidOrderEmails } from "@services/order-email.service.js";
import {
  notifyAmountMismatch,
  notifyPaymentFailed,
} from "@services/xpay-notifications.service.js";
import { alertOps } from "@services/ops-alert.service.js";
import { ERROR_CODES, HTTP_STATUS } from "@utils/constants.js";
import { describeError } from "@utils/describe-error.js";
import { runDetached } from "@utils/detached.js";
import {
  ForbiddenError,
  InternalServerError,
  NotFoundError,
} from "@utils/errors.js";
import { xpayMetrics, funnelMetrics } from "@utils/metrics.js";
import { markXPayWork } from "@utils/xpay-work.js";
import logger from "@utils/logger.js";
import {
  AlreadyPaidError,
  AttemptLimitReachedError,
  IntentInProgressError,
  InvalidPaymentMethodError,
  OrderNotPayableError,
  PaymentConfigurationError,
  PaymentGatewayDisabledError,
  PaymentGatewayUnavailableError,
  PaymentProviderError,
  UnsupportedPaymentMethodError,
} from "@utils/payment-errors.js";

// ── Provider transport seam ──────────────────────────────────────────────────

/**
 * The provider transport, as an injectable seam.
 *
 * `xpay.service` decides *whether* a PaymentIntent may be created; `xpay.client` is what talks to the
 * network. They are separated here for one concrete reason: the guards that stop a customer being charged
 * twice (A6/C2, B1, B2, C3) cannot be verified without controlling what the provider answers — and this
 * Jest ESM setup cannot stub a `@services/*` alias (`jest.mock` does not intercept one; see the note in
 * `tests/integration/xpay-fulfilment.db.test.ts`).
 *
 * **Production behaviour is untouched**: the default is the real client, nothing outside a test ever calls
 * the setter, and the setter *refuses to run* unless `NODE_ENV === 'test'`. Typed as the real functions, so
 * a fake cannot silently drift in shape.
 */
export interface XPayTransport {
  getSigned: typeof getSigned;
  postSigned: typeof postSigned;
}

const realTransport: XPayTransport = { getSigned, postSigned };
let transport: XPayTransport = realTransport;

/**
 * Swaps the provider transport **for the current test process only**.
 *
 * The `NODE_ENV` guard is deliberate: this module handles money, and a stray call from production code
 * must fail loudly rather than silently route payments somewhere else.
 */
export const setXPayTransportForTests = (
  override: Partial<XPayTransport>,
): void => {
  if (process.env.NODE_ENV !== "test") {
    throw new Error(
      "setXPayTransportForTests() is test-only and was called outside a test process",
    );
  }
  transport = { ...realTransport, ...override };
};

/** Restores the real client. Call from `afterEach` so one test cannot leak into the next. */
export const resetXPayTransportForTests = (): void => {
  transport = realTransport;
};

// ── Types ────────────────────────────────────────────────────────────────────

export interface XPayCreateIntentInput {
  orderId: string;
  /** SDK-side value ('card' | 'jazzcash' | …) — the API value is resolved here */
  paymentMethodSdkValue: string;
  /** Explicit `| undefined`: callers forward optional request fields directly,
   *  which `exactOptionalPropertyTypes` otherwise rejects. */
  guestEmail?: string | undefined;
  orderNumber?: string | undefined;
  /** From the JWT, when the caller is signed in */
  actorUserId?: string | undefined;
}

export interface XPayCreateIntentResult {
  paymentIntentId: string;
  clientSecret: string;
  encryptionKey: string;
  piStatus: string;
  paymentMethod: string;
  amount: number;
  currency: string;
  attempt: number;
}

export interface XPayPaymentStatusView {
  orderId: string;
  orderNumber: string;
  /** Short customer-facing number (spec 046); `orderNumber` stays the long secret reference. */
  displayNumber: string | null;
  orderStatus: string;
  paymentStatus: string;
  piStatus: string | null;
  paidAt: Date | null;
  failureCode: string | null;
  failureMessage: string | null;
  attempts: number;
  /** A6/C1 recovery affordances — these power "Resume payment" in the panel */
  hasLiveAttempt: boolean;
  canRetry: boolean;
  attemptsRemaining: number;
}

/** How reconciliation classified an attempt's real state (A6/C2). */
export type XPayReconciliationOutcome = "succeeded" | "pending" | "failed";

/**
 * `?refresh=1|true` means "ask XPay now"; anything else keeps a status call a
 * pure database read. Defined here rather than in the validator because it is
 * behaviour, not input shape — and it must have exactly one definition.
 */
export const isRefreshRequested = (refresh: string | undefined): boolean =>
  refresh === "1" || refresh === "true";

export interface OrderForPayment {
  id: string;
  orderNumber: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  /** Prisma Decimal — passed straight to `toXPayAmount`, which needs exactness */
  total: Prisma.Decimal;
  guestEmail: string | null;
  guestPhone: string | null;
  userId: string | null;
  shippingAddress: unknown;
  billingAddress: unknown;
  user: {
    id: string;
    email: string;
    fullName: string;
    phoneNumber: string | null;
  } | null;
  payment: {
    id: string;
    xpayAttemptCount: number;
    xpayPaymentIntentId: string | null;
  } | null;
}

// ── Ownership & preconditions ────────────────────────────────────────────────

/**
 * Loads the order and proves the caller may pay it.
 *
 * Same trust model as the receipt endpoints (§5.1): a signed-in caller proves
 * ownership with their JWT; a guest proves it with BOTH the order's email and its
 * order number — neither alone is a secret worth trusting.
 */
export const loadOrderForPayment = async (
  input: Pick<
    XPayCreateIntentInput,
    "orderId" | "guestEmail" | "orderNumber" | "actorUserId"
  >,
): Promise<OrderForPayment> => {
  const order = await prisma.order.findUnique({
    where: { id: input.orderId },
    include: {
      payment: {
        select: { id: true, xpayAttemptCount: true, xpayPaymentIntentId: true },
      },
      user: {
        select: { id: true, email: true, fullName: true, phoneNumber: true },
      },
    },
  });

  if (!order) throw new NotFoundError("Order not found");

  if (input.actorUserId) {
    if (order.userId !== input.actorUserId) {
      throw new ForbiddenError("You do not have access to this order");
    }
    return order as OrderForPayment;
  }

  const suppliedEmail = (input.guestEmail ?? "").trim().toLowerCase();
  if (
    !suppliedEmail ||
    suppliedEmail !== (order.guestEmail ?? "").toLowerCase()
  ) {
    throw new ForbiddenError("Guest email does not match this order");
  }
  if (!input.orderNumber || input.orderNumber.trim() !== order.orderNumber) {
    throw new ForbiddenError("Order number does not match this order");
  }

  return order as OrderForPayment;
};

/** Order-level preconditions from §5.1. */
export const assertOrderPayable = (order: OrderForPayment): void => {
  if (order.paymentMethod !== "XPAY_ONLINE")
    throw new InvalidPaymentMethodError();
  if (order.paymentStatus === "PAID") throw new AlreadyPaidError();
  if (order.status === "CANCELLED" || order.status === "REFUNDED")
    throw new OrderNotPayableError();
};

/**
 * A registry entry whose intent type is settled — the only shape `createIntentForOrder`
 * is allowed to send. The narrowing is the type system's half of the §6.14 guard: the
 * service cannot build a `payment_method_types` value that the endpoint would reject.
 */
export type ResolvedXPayMethod = XPayPaymentMethodConfig & { apiValue: XPayIntentMethodType };

/** Resolves the SDK value to a registry entry we are allowed to offer (G3). */
export const resolveCheckoutMethod = (
  sdkValue: string,
): ResolvedXPayMethod => {
  const method = getXPayMethodBySdkValue(sdkValue);

  if (!method || !method.enabled || method.integrationMode !== "embedded") {
    throw new UnsupportedPaymentMethodError();
  }

  // §6.14 — the value must be one the Payments API actually accepts. This is checked here,
  // *before* the call, because the provider's own 400 for a bad value says "payment method",
  // so it maps to `PROVIDER_METHOD_NOT_ENABLED` and reaches the customer as "that payment
  // method is not available right now" — a statement about their choice for what is our
  // configuration fault, and one nobody investigates. Refusing here keeps the blame and the
  // diagnosis on our side: MISCONFIGURED → COD fallback + alert, with the detail logged.
  if (!isXPayIntentMethodType(method.apiValue)) {
    logger.error("[xpay] Checkout method has no valid PaymentIntent type — refusing to send it", {
      sdkValue,
      apiValue: method.apiValue,
      accepted: XPAY_INTENT_METHOD_TYPES.join(" | "),
    });
    xpayMetrics.intentCreate.inc({ result: "misconfigured_method" });
    throw new PaymentConfigurationError();
  }

  return method as ResolvedXPayMethod;
};

/** Gateway availability: the kill switch, then the breaker (§8.2). */
export const assertGatewayAvailable = (): void => {
  if (!XPAY_CONFIG.enabled) throw new PaymentGatewayDisabledError();

  const snapshot = xpayBreaker.snapshot();
  if (snapshot.state === "OPEN") {
    throw new PaymentGatewayUnavailableError(
      undefined,
      Math.max(1, Math.ceil(snapshot.retryAfterMs / 1000)),
    );
  }
};

// ── B2 — in-flight lock ──────────────────────────────────────────────────────

/**
 * Acquires the per-order intent lock.
 *
 * A **conditional UPDATE** is the mutex: `count === 0` means another request
 * holds an unexpired lock, so this one must not proceed. This is what stops a
 * double-click, a retried request after a timeout, or two open tabs from creating
 * two PaymentIntents — all of which bypass a disabled button. No Redis, no
 * distributed lock: the database row is the lock (§5.1).
 */
export const acquireIntentLock = async (paymentId: string): Promise<void> => {
  const staleBefore = new Date(
    Date.now() - XPAY_CONFIG.intentLockTtlSeconds * 1000,
  );

  const { count } = await prisma.payment.updateMany({
    where: {
      id: paymentId,
      OR: [
        { xpayIntentLockedAt: null },
        { xpayIntentLockedAt: { lt: staleBefore } },
      ],
    },
    data: { xpayIntentLockedAt: new Date() },
  });

  if (count === 0) {
    // §13 `xpay.intent.lock_contention` (B2) — the request that lost the race. One is
    // normal (a double-click), which is why §13 alerts on a *rate*: a sustained one means
    // something is retrying hard enough to matter, or a tab is polling aggressively.
    xpayMetrics.lockContention.inc();

    // 409 (not an error to the customer): the UI treats this as "already
    // preparing" and keeps waiting for the request holding the lock.
    throw new IntentInProgressError();
  }
};

/**
 * Releases the lock. Called on every failure path so a gateway blip cannot block
 * the customer's retry for the full TTL.
 */
/**
 * Releases the lock. Called on every failure path so a gateway blip cannot block
 * the customer's retry for the full TTL.
 */
export const releaseIntentLock = async (paymentId: string): Promise<void> => {
  try {
    await prisma.payment.updateMany({
      where: { id: paymentId, xpayIntentLockedAt: { not: null } },
      data: { xpayIntentLockedAt: null },
    });
  } catch (error) {
    logger.warn("Failed to release XPay intent lock (the TTL will cover it)", {
      paymentId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

// ── Pre-intent guards (B1 cap + A6/C2 reconciliation) ────────────────────────

/**
 * True when an attempt carries a failure verdict we have already recorded.
 *
 * The minimum needed from the field is that a failure code exists — every path that
 * records one (`markIntentFailed`, the sweeps) also leaves the attempt's `piStatus`
 * at whatever XPay last said, which for a failed wallet payment is
 * `requires_payment_method`. That combination is the one §6.15 exists for: a PI
 * string that reads "live" beside a verdict that says otherwise.
 */
const hasRecordedFailure = (attempt: { failureCode: string | null }): boolean =>
  attempt.failureCode !== null && attempt.failureCode !== "";

/**
 * Refuses to create a new PaymentIntent while an existing attempt is unresolved.
 *
 * Returns normally when it is safe to create; throws when it is not:
 *  · previous attempt **succeeded** → `ALREADY_PAID` (money has moved)
 *  · previous attempt still **pending** and fresh → `INTENT_IN_PROGRESS`
 *  · gateway **unreachable** → propagates 503, because "unknown" must never
 *    become "create a second intent"
 *  · previous attempt **failed** (including a failure recorded while its PI status
 *    still reads `requires_payment_method` — §6.15), or pending but stale (C3)
 *    → safe to proceed
 *
 * @param orderId  used for logging only
 */
export const assertNoConflictingAttempt = async (
  orderId: string,
  paymentId: string,
): Promise<void> => {
  const latest = await findLatestAttempt(paymentId);
  if (!latest || !isNonTerminalPiStatus(latest.piStatus)) return;

  // §6.15 — a failure we have already **recorded** is not a live attempt, however the
  // provider's PI string reads. Without this, the attempt left behind by a failed
  // JazzCash payment (`piStatus: requires_payment_method`, `failureCode` set) would be
  // reconciled as `pending` whenever the retrieve is unavailable, and a retry inside
  // the staleness window would be refused with "a payment for this order is still
  // being completed" — for a payment the provider has already told us failed.
  //
  // Note this checks our *recorded verdict*, not the absence of one: the reconcile
  // below still runs for every attempt that carries no failure, so the double-charge
  // window A6/C2 exists to close stays closed for genuinely unresolved attempts.
  if (hasRecordedFailure(latest)) return;

  const { outcome, piStatus } = await reconcileAttemptWithXPay(latest);

  if (outcome === "succeeded") {
    logger.error(
      "Refusing to create an XPay intent: the previous attempt succeeded",
      {
        orderId,
        paymentIntentId: latest.xpayPaymentIntentId,
        piStatus,
      },
    );
    throw new AlreadyPaidError(
      "This order has already been paid. Please check your orders page.",
    );
  }

  if (outcome === "pending") {
    const ageMinutes = (Date.now() - latest.createdAt.getTime()) / 60_000;

    if (ageMinutes < XPAY_CONFIG.intentStaleMinutes) {
      // Fresh and unresolved: the customer may still complete this attempt in the
      // element, so creating a competitor would be the double-charge bug.
      throw new IntentInProgressError(
        "A payment for this order is still being completed. Please wait a moment.",
      );
    }

    // C3 — stale. The order total, promo or stock may have changed since, so a
    // fresh intent is correct rather than an open-ended wait.
    logger.warn("Stale non-terminal XPay attempt — creating a fresh intent", {
      orderId,
      paymentIntentId: latest.xpayPaymentIntentId,
      ageMinutes: Math.round(ageMinutes),
    });
  }

  // Record what the gateway just told us. For a failed attempt this is also what
  // makes creating a new one correct.
  await prisma.xPayPaymentAttempt.update({
    where: { id: latest.id },
    data: { piStatus },
  });
};

// ── A6/C2 — pre-intent reconciliation ────────────────────────────────────────

/**
 * Asks XPay for an attempt's **real** state and classifies it.
 *
 * This closes the double-charge window. The `ALREADY_PAID` check only trips once
 * a webhook has landed, so in that gap a second Pay Now click could otherwise
 * mint a second PaymentIntent — and both could be paid.
 *
 * Throws when the gateway cannot be reached, and callers MUST treat that as
 * "refuse to create" rather than "safe to create": an unknown outcome is exactly
 * the case where creating a second intent risks charging the customer twice.
 */
export const reconcileAttemptWithXPay = async (attempt: {
  xpayPaymentIntentId: string;
  orderId: string;
}): Promise<{
  outcome: XPayReconciliationOutcome;
  piStatus: string;
  /** Amount the provider reports — NOT our stored figure (see note below) */
  amount?: number | undefined;
  currency?: string | undefined;
  /**
   * The curated failure code (§6.15), present only when the outcome is `failed`.
   *
   * Returned rather than re-derived by each caller so the sweep, the pre-intent
   * guard and the `?refresh=1` path all record the *same* reason for the same
   * attempt — the reason a customer sees must not depend on which path noticed.
   */
  failureCode?: string | undefined;
  failureMessage?: string | undefined;
  /**
   * The retrieve's `transaction_details`, passed through untouched.
   *
   * Callers hand it to {@link syntheticPayloadFromRetrieve} so a failure the sweeps
   * or the `?refresh=1` path discovers is recorded with the same reason the webhook
   * would have recorded (§6.15).
   */
  transactionDetails?: XPayWebhookPayload["transaction_details"] | undefined;
}> => {
  // §6.15: `transaction_details` is read here for the same reason the webhook reads
  // it. A retrieve of a failed bank/wallet attempt answers `pi_status:
  // requires_payment_method` — indistinguishable from an attempt still in progress —
  // and puts the actual verdict in `transaction_details.status`. Without this the
  // sweeps and the pre-intent guard would keep treating a dead attempt as live.
  const details = await transport.getSigned<{
    pi_status?: string;
    amount?: number;
    currency?: string;
    transaction_details?: {
      status?: string;
      gateway?: string;
      status_code_from_bank?: string;
      response_from_bank?: string;
    } | null;
  }>(XPAY_API_PATHS.RETRIEVE_INTENT(attempt.xpayPaymentIntentId), {
    orderId: attempt.orderId,
    paymentIntentId: attempt.xpayPaymentIntentId,
  });

  const piStatus = details?.pi_status ?? "";
  const transactionStatus = details?.transaction_details?.status ?? null;
  const transactionDetails = details?.transaction_details ?? undefined;
  const verdict: XPayIntentVerdict = deriveIntentVerdict({ piStatus, transactionStatus });

  // The retrieved amount/currency are returned so callers can run the X2 check
  // against what the PROVIDER says was charged. Feeding our own stored amount
  // back in would make that check vacuous on every reconciliation path.
  const amount =
    typeof details?.amount === "number" ? details.amount : undefined;
  const currency =
    typeof details?.currency === "string" ? details.currency : undefined;

  if (verdict.unrecognised) {
    // Never guess. Report it as still-pending so the caller refuses to create a
    // new intent while the real state is unknown.
    logger.error("Unrecognised PaymentIntent status from XPay", {
      paymentIntentId: attempt.xpayPaymentIntentId,
      orderId: attempt.orderId,
      piStatus,
      transactionStatus,
    });

    // §13 `xpay.indeterminate` (D1): the provider returned a status we do not recognise, so the
    // outcome cannot be determined — nothing is guessed, and reporting it as still-pending makes
    // the caller refuse to create a second intent (A6/C2). Read it as a **rate**: the sweeps
    // re-observe the same unresolved attempt every cycle, so this counts observations, not
    // distinct payments.
    xpayMetrics.indeterminate.inc();

    return { outcome: "pending", piStatus, amount, currency, transactionDetails };
  }

  if (verdict.internalStatus === "PAID")
    return { outcome: "succeeded", piStatus, amount, currency, transactionDetails };

  if (verdict.internalStatus === "FAILED") {
    // §6.15: the failure may have been declared by the transaction rather than by the
    // PI status. When it was, the PI status is unrecognised vocabulary — the D1 signal
    // — while the verdict itself is the provider's own, so it is applied and counted.
    if (verdict.unrecognisedPiStatus) {
      xpayMetrics.indeterminate.inc();
      logger.warn(
        "XPay retrieve reports a transaction failure with an unrecognised PI status",
        {
          paymentIntentId: attempt.xpayPaymentIntentId,
          orderId: attempt.orderId,
          piStatus,
          transactionStatus,
        },
      );
    }

    const failure = classifyProviderFailure({
      piStatus,
      transactionStatus,
      gateway: details?.transaction_details?.gateway ?? null,
      statusCodeFromBank: details?.transaction_details?.status_code_from_bank ?? null,
      responseFromBank: details?.transaction_details?.response_from_bank ?? null,
    });

    logger.info("XPay retrieve classified the attempt as failed", {
      paymentIntentId: attempt.xpayPaymentIntentId,
      orderId: attempt.orderId,
      piStatus,
      transactionStatus,
      failureCode: failure.code,
      failureSource: verdict.source,
      // §8.3b: logged, never recorded on a row or returned by an endpoint.
      responseFromBank: details?.transaction_details?.response_from_bank ?? null,
    });

    return {
      outcome: "failed",
      piStatus,
      amount,
      currency,
      failureCode: failure.code,
      failureMessage: failure.detail,
      transactionDetails,
    };
  }

  return { outcome: "pending", piStatus, amount, currency, transactionDetails };
};

/** The most recent attempt for a payment, if any. */
export const findLatestAttempt = async (paymentId: string) =>
  prisma.xPayPaymentAttempt.findFirst({
    where: { paymentId },
    orderBy: { createdAt: "desc" },
  });

// ── Customer details for the provider payload ────────────────────────────────

interface AddressShape {
  fullName?: string;
  phoneNumber?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
}

/** `Order.shippingAddress` is stored as a JSON string in this codebase. */
const parseAddress = (value: unknown): AddressShape => {
  if (!value) return {};
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as AddressShape;
    } catch {
      return {};
    }
  }
  return value as AddressShape;
};

export interface XPayCustomerDetails {
  name: string;
  email: string;
  phone: string;
  shipping: {
    address1: string;
    city: string;
    country: string;
    province: string;
    zip: string;
  };
}

/**
 * Builds the `customer`/`shipping` blocks. XPay **requires** all three customer
 * fields, so if the order genuinely lacks one we must fail with a clear message
 * rather than send an invalid payload and get an opaque 400 back.
 */
export const buildCustomerDetails = (
  order: OrderForPayment,
): XPayCustomerDetails => {
  const shipping = parseAddress(order.shippingAddress);
  const billing = parseAddress(order.billingAddress);

  const email = order.user?.email ?? order.guestEmail ?? "";
  const phone =
    order.user?.phoneNumber ?? order.guestPhone ?? shipping.phoneNumber ?? "";
  const name =
    order.user?.fullName ?? shipping.fullName ?? billing.fullName ?? "";

  if (!email || !phone || !name) {
    throw new OrderNotPayableError(
      "This order is missing contact details required for online payment. Please choose Cash on Delivery or update your details.",
    );
  }

  return {
    name,
    email,
    phone,
    shipping: {
      address1: shipping.addressLine1 ?? billing.addressLine1 ?? "",
      city: shipping.city ?? "",
      country: shipping.country ?? "Pakistan",
      province: shipping.state ?? "",
      zip: shipping.postalCode ?? "",
    },
  };
};

// ── §5.3/§6.5 — webhook payload + shared guards ──────────────────────────────

/**
 * The fields we act on in a `PAYMENT_INTENT_NOTIFICATION`.
 *
 * Everything else in the payload is **ignored, never persisted and never
 * echoed** (§5.3) — a public unauthenticated endpoint must not let a sender
 * choose what lands in our database.
 *
 * `transaction_details.activity` and `token` are documented as conditional, so
 * nothing here may *require* them before the core notification is accepted.
 */
export interface XPayWebhookPayload {
  type?: string;
  payment_intent_id?: string;
  refund_id?: string | null;
  amount?: number;
  currency?: string;
  status?: string;
  mode?: string;
  metadata?: {
    order_reference?: string;
    order_id?: string;
    attempt?: string;
  } | null;
  transaction_details?: {
    _id?: string;
    status?: string;
    activity?: unknown;
    /** The rail that actually handled the attempt, e.g. `jazzcash-wallet`, `bank-alfalah` */
    gateway?: string;
    /** `3DS2` when the attempt was challenged (§6.15 reads this as auth evidence) */
    secure?: string | null;
    /** The acquirer's own outcome code — `156` is JazzCash's "wallet details do not match" */
    status_code_from_bank?: string;
    /** The acquirer's outcome in one word, e.g. `FAILED`, `PAYMENT_CAPTURED` */
    status_message_from_bank?: string;
    /**
     * The provider's own explanation, in prose.
     *
     * Read for **classification only** (§6.15): it is never stored on a row and never
     * returned by an endpoint, because §8.3b rule 1 forbids rendering gateway text to
     * a customer and §7.7 forbids putting provider wording where a browser can read
     * it. It is logged, where it is the most useful line an operator can have.
     */
    response_from_bank?: string;
  } | null;
  /**
   * The method **rail** the notification was processed under.
   *
   * Note this is *not* the create-intent vocabulary (§2.7: `card | bank | token`) —
   * a JazzCash wallet payment is reported here as `wallet`, which is why the webhook
   * is the one place that can name the rail directly.
   */
  payment_method_types?: string;
  transaction_reference?: string;
  customer?: { id?: string } | null;
  /** Provider event id — name is unconfirmed (Q6), so the common spellings are accepted */
  event_id?: string;
  eventId?: string;
  [key: string]: unknown;
}

/**
 * What a **rejected** webhook request actually looked like — names, counts and the
 * non-secret envelope enums, never a header value and never the body (§7.7/M1).
 *
 * `xpay.webhook.invalid_signature` fires for two opposite causes, and they need
 * opposite responses: a signing misconfiguration on XPay's side (rotate/inspect the
 * secret, chase the portal) versus a stranger probing a public URL (do nothing). The
 * alert used to describe both with the same two lines, so telling them apart meant
 * opening `http.log` and reading the request line — which is exactly what had to
 * happen when a `curl -d '{}'` reachability probe raised a page-worthy email about a
 * webhook that was, in fact, working perfectly.
 *
 * These fields answer the question in the email itself: a real delivery carries the
 * XPay envelope (`type`, `mode`, `payment_intent_id`) in a multi-KB JSON body; a probe
 * carries none of them in two bytes. Header **names** are included because the other
 * failure mode is a real event signed under a name we do not read.
 */
export interface UnverifiedWebhookFingerprint {
  userAgent: string | null;
  contentType: string | null;
  contentLength: number;
  /** Received header names, lower-cased and sorted — never their values. */
  headerNames: string[];
  /** True when the body carries the XPay envelope fields (§5.3). */
  looksLikeXPayEvent: boolean;
  /** The envelope's non-secret enums, when present. */
  eventType: string | null;
  mode: string | null;
}

export const describeUnverifiedWebhookRequest = (input: {
  headers?: Record<string, unknown> | undefined;
  rawBody?: Buffer | undefined;
  payload?: unknown;
}): UnverifiedWebhookFingerprint => {
  const headers = input.headers ?? {};

  const single = (name: string): string | null => {
    const value = headers[name];
    if (typeof value === "string") return value;
    if (Array.isArray(value) && typeof value[0] === "string") return value[0];
    return null;
  };

  const payload =
    input.payload && typeof input.payload === "object"
      ? (input.payload as Record<string, unknown>)
      : undefined;
  const asString = (value: unknown): string | null =>
    typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

  const declaredLength = Number(single("content-length") ?? "");
  const contentLength =
    input.rawBody?.length ?? (Number.isFinite(declaredLength) ? declaredLength : 0);

  const eventType = asString(payload?.type);
  const mode = asString(payload?.mode);
  const paymentIntentId = asString(payload?.payment_intent_id);

  return {
    userAgent: single("user-agent"),
    contentType: single("content-type"),
    contentLength,
    headerNames: Object.keys(headers)
      .map((name) => name.toLowerCase())
      .sort(),
    // Both halves are needed: `type` alone is in every XPay event, and the id or the
    // mode is what proves the sender built an XPay envelope rather than guessing the
    // word. `eventType`/`mode` are documented enums, not customer data.
    looksLikeXPayEvent: Boolean(eventType && (paymentIntentId || mode)),
    eventType,
    mode,
  };
};

/**
 * The A1 terminal guard, used by **every** mutating path.
 *
 * XPay guarantees no event ordering, so a `failed` notification can arrive after
 * a `succeeded` one. Without this check a late failure would re-mark a paid,
 * fulfilled order as rejected — money-critical, and very hard to diagnose.
 */
export const isPaymentAlreadyPaid = (
  paymentStatus: string | null | undefined,
): boolean => paymentStatus === "PAID" || paymentStatus === "REFUNDED";

/** Prisma's unique-constraint violation — here, "this event was already recorded". */
export const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === "P2002";

/**
 * Builds the dedupe key (§4.4).
 *
 * XPay may omit an event id, so when none is present we compose one from the
 * fields that identify *this* notification. `status` is deliberately part of the
 * input: a genuine transition (`requires_action` → `succeeded`) must produce a
 * **different** key so it is still applied, while a byte-identical replay
 * collapses onto the same key. Deduping on the PI id alone would silently drop
 * the success notification that follows a `requires_action` one.
 */
export const buildEventKey = (payload: XPayWebhookPayload): string => {
  const providerEventId =
    typeof payload.event_id === "string" && payload.event_id.trim() !== ""
      ? payload.event_id.trim()
      : typeof payload.eventId === "string" && payload.eventId.trim() !== ""
        ? payload.eventId.trim()
        : null;

  if (providerEventId) return `xpay:event:${providerEventId}`;

  const identifying = [
    "xpay",
    String(payload.type ?? ""),
    String(payload.payment_intent_id ?? ""),
    String(payload.status ?? ""),
    String(payload.refund_id ?? ""),
    String(payload.transaction_details?._id ?? ""),
    String(payload.amount ?? ""),
    String(payload.currency ?? ""),
  ].join("|");

  const digest = createHash("sha256").update(identifying).digest("hex");
  return `xpay:composed:${digest}`;
};

/** Reads the provider event id, if one was supplied under any accepted spelling. */
export const extractProviderEventId = (
  payload: XPayWebhookPayload,
): string | null => {
  const candidates = [payload.event_id, payload.eventId];
  for (const value of candidates) {
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return null;
};

// ── §5.1 — create a PaymentIntent ────────────────────────────────────────────

/** The fields we need out of XPay's `data` envelope. */
interface CreateIntentResponse {
  _id?: string;
  pi_client_secret?: string;
  pi_status?: string;
  encryptionKey?: string;
}

/**
 * Creates a PaymentIntent for an order. Called on **Pay Now**, never on page load.
 *
 * Guard order matters: cheap local checks first, then the two guards that prevent
 * charging a customer twice (B1 cap, A6 reconciliation, B2 lock) before any
 * outbound call is made.
 */
export const createIntentForOrder = async (
  input: XPayCreateIntentInput,
): Promise<XPayCreateIntentResult> => {
  const order = await loadOrderForPayment(input);
  assertOrderPayable(order);

  const method = resolveCheckoutMethod(input.paymentMethodSdkValue);
  assertGatewayAvailable();

  const payment = order.payment;
  if (!payment) {
    // Every XPAY_ONLINE order gets a Payment row at placement, so a missing one is
    // a data defect — loud, and not something to explain to a customer.
    throw new InternalServerError("Payment record missing for this order");
  }

  // B1 — per-order attempt cap (carding defence, §5.1)
  if (payment.xpayAttemptCount >= XPAY_CONFIG.maxAttemptsPerOrder) {
    // §13 (B1): a spike is the carding signal, and this refusal is invisible in the
    // intent-create counters (no gateway attempt was made), so it needs its own series.
    xpayMetrics.attemptCapHit.inc();
    throw new AttemptLimitReachedError(undefined, 3600);
  }

  // A6/C2 — reconcile any unresolved attempt before creating another
  await assertNoConflictingAttempt(order.id, payment.id);

  // B2 — in-flight lock; the database row is the mutex
  await acquireIntentLock(payment.id);

  // §13 times the *attempt*, not the whole request: the refusals above (attempt cap, lock
  // contention, unpayable order) have their own counters, and folding a lock wait into the
  // gateway's latency would misattribute which one is slow. Declared outside the `try`
  // because the `catch` below observes the duration of a *failure* too — a `const` declared
  // inside `try` is not in scope in `catch`.
  const attemptStartedAt = Date.now();

  try {
    // Amount: PKR whole rupees, fractional totals rounded UP (§2.3). A zero or
    // negative total is an invalid order, not a gateway problem.
    let amountInfo: { amount: number; roundingAdjustment: Prisma.Decimal };
    try {
      amountInfo = toXPayAmount(order.total);
    } catch {
      throw new OrderNotPayableError("This order total cannot be paid online.");
    }

    const customer = buildCustomerDetails(order);
    const attemptNumber = payment.xpayAttemptCount + 1;

    // serialize-once-sign-once happens inside postSigned
    const response = await transport.postSigned<CreateIntentResponse>(
      XPAY_API_PATHS.CREATE_INTENT,
      {
        amount: amountInfo.amount,
        currency: XPAY_CONFIG.currency,
        payment_method_types: method.apiValue,
        customer: {
          name: customer.name,
          email: customer.email,
          phone: customer.phone,
        },
        shipping: customer.shipping,
        metadata: {
          [XPAY_METADATA_KEYS.ORDER_REFERENCE]: order.orderNumber,
          [XPAY_METADATA_KEYS.ORDER_ID]: order.id,
          [XPAY_METADATA_KEYS.ATTEMPT]: String(attemptNumber),
        },
      },
      { orderId: order.id },
    );

    const paymentIntentId = response?._id ?? "";
    const clientSecret = response?.pi_client_secret ?? "";
    const encryptionKey = response?.encryptionKey ?? "";
    const piStatus = response?.pi_status ?? "";

    // The envelope said success. If the fields we must hand the client are
    // missing, the response is malformed — fail rather than return half an intent.
    if (!paymentIntentId || !clientSecret || !encryptionKey) {
      throw new PaymentProviderError(
        ERROR_CODES.PROVIDER_RESPONSE_MALFORMED,
        "The payment gateway returned an incomplete response.",
        HTTP_STATUS.BAD_GATEWAY,
        { operation: "create_intent", orderId: order.id },
      );
    }

    // Persistence, one transaction: the attempt row is the audit trail and the
    // webhook correlation key; the Payment row holds the latest pointer plus the
    // B1/B2 controls. Clearing the lock here ends the in-flight window.
    await prisma.$transaction([
      prisma.payment.update({
        where: { id: payment.id },
        data: {
          xpayPaymentIntentId: paymentIntentId,
          xpayPiStatus: piStatus,
          xpayPaymentMethod: method.apiValue,
          xpayAmountSent: amountInfo.amount,
          xpayRoundingAdjustment: amountInfo.roundingAdjustment.isZero()
            ? null
            : amountInfo.roundingAdjustment,
          xpayAttemptCount: { increment: 1 },
          xpayIntentLockedAt: null,
          xpayFailureCode: null,
          xpayFailureMessage: null,
        },
      }),
      prisma.xPayPaymentAttempt.create({
        data: {
          orderId: order.id,
          paymentId: payment.id,
          xpayPaymentIntentId: paymentIntentId,
          paymentMethod: method.apiValue,
          amountSent: amountInfo.amount,
          currency: XPAY_CONFIG.currency,
          piStatus,
        },
      }),
    ]);

    // Never the signature, the keys, or the raw response (§7.7).
    logger.info("XPay PaymentIntent created", {
      orderId: order.id,
      paymentIntentId,
      amount: amountInfo.amount,
      currency: XPAY_CONFIG.currency,
      paymentMethod: method.apiValue,
      attempt: attemptNumber,
      mode: XPAY_CONFIG.mode,
      rounded: !amountInfo.roundingAdjustment.isZero(),
    });

    xpayMetrics.intentCreate.inc({ result: "success" });
    markXPayWork();

    // Spec 043 §6.2 — the funnel's *started* leg, placed on the successful intent path rather
    // than at order creation. That is deliberate: a checkout that never reached a payment intent
    // (an abandoned cart, a shipping-form error) did not really "start checkout" in the sense
    // `IBDCheckoutFunnelDrop` cares about, and counting it here would make the completion ratio
    // pessimistic in a way that sends people chasing a cart-abandonment problem.
    funnelMetrics.checkoutStarted.inc();
    xpayMetrics.intentCreateDuration.observe(
      (Date.now() - attemptStartedAt) / 1000,
    );

    return {
      paymentIntentId,
      clientSecret,
      encryptionKey,
      piStatus,
      paymentMethod: method.sdkValue,
      amount: amountInfo.amount,
      currency: XPAY_CONFIG.currency,
      attempt: attemptNumber,
    };
  } catch (error) {
    // Failure counter and duration observation sit together, here, so the §13 p95 also
    // covers the slow failures — the outcome a waiting customer feels most.
    xpayMetrics.intentCreate.inc({ result: "failure" });
    markXPayWork(); // an attempt row may exist even though the call failed
    xpayMetrics.intentCreateDuration.observe(
      (Date.now() - attemptStartedAt) / 1000,
    );

    // Release on every failure so the customer's retry is not blocked for the TTL
    // — a gateway timeout is exactly when they will retry.
    await releaseIntentLock(payment.id);
    throw error;
  }
};

// ── §5.2 — status endpoints ──────────────────────────────────────────────────

/**
 * How a guest must prove ownership — the two status routes differ, so the calling
 * route states which check it wants rather than a default silently weakening one.
 *
 * - `email` (§5.2, addressed by **PaymentIntent**): the PI id is itself a capability —
 *   it only ever existed in the tab that created it (A5) — so the email is a *second*
 *   factor on top of an already-unguessable key.
 * - `email_and_order_number` (§5.2b, addressed by **order**): the order id is the one
 *   that leaves our systems (URLs, support mail), so guests identify exactly as they
 *   do at intent creation (§5.1/§9.4: "never by order id alone").
 */
export type XPayStatusGuestProof = "email" | "email_and_order_number";

/**
 * Read-only ownership check for the status endpoints (§5.2/§5.2b).
 */
const loadOrderForStatus = async (params: {
  orderId: string;
  actorUserId?: string | undefined;
  guestEmail?: string | undefined;
  orderNumber?: string | undefined;
  guestProof: XPayStatusGuestProof;
}) => {
  const order = await prisma.order.findUnique({
    where: { id: params.orderId },
    include: {
      payment: true,
      xpayAttempts: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });

  if (!order) throw new NotFoundError("Order not found");

  if (params.actorUserId) {
    if (order.userId !== params.actorUserId) {
      throw new ForbiddenError("You do not have access to this order");
    }
    return order;
  }

  const suppliedEmail = (params.guestEmail ?? "").trim().toLowerCase();
  const emailMatches =
    Boolean(suppliedEmail) && suppliedEmail === (order.guestEmail ?? "").toLowerCase();

  if (params.guestProof === "email_and_order_number") {
    // §5.2b/§9.4. The order number is compared exactly — it is the human-quotable
    // identifier, so it is not normalised the way the email is. The validator has
    // already rejected a half-proof with 422; this is the check that the *values* are
    // this order's, and both halves must hold.
    const suppliedNumber = (params.orderNumber ?? "").trim();
    if (!emailMatches || !suppliedNumber || suppliedNumber !== order.orderNumber) {
      // One message for either half: the guest learns their details do not match this
      // order, never which one was wrong.
      throw new ForbiddenError("Guest email or order number does not match this order");
    }
    return order;
  }

  if (!emailMatches) {
    throw new ForbiddenError("Guest email does not match this order");
  }

  return order;
};

const buildStatusView = (
  order: {
    id: string;
    orderNumber: string;
    displayNumber?: string | null;
    status: string;
    paymentStatus: string;
  },
  payment: {
    xpayPiStatus: string | null;
    xpayPaymentIntentId: string | null;
    xpayAttemptCount: number;
    xpayFailureCode: string | null;
    xpayFailureMessage: string | null;
    paidAt: Date | null;
    /**
     * Our own status for the payment, not the provider's.
     *
     * §6.15 needs it here because the provider's PI string cannot distinguish a live
     * attempt from one that failed on a bank/wallet rail: both read
     * `requires_payment_method`. Our terminal states are the tie-breaker.
     */
    paymentStatus: string;
  } | null,
  latestAttempt: { piStatus: string } | undefined,
): XPayPaymentStatusView => {
  const attempts = payment?.xpayAttemptCount ?? 0;
  const attemptsRemaining = Math.max(
    0,
    XPAY_CONFIG.maxAttemptsPerOrder - attempts,
  );
  const piStatus = payment?.xpayPiStatus ?? latestAttempt?.piStatus ?? null;

  /**
   * §6.15 — a **recorded failure is not a live attempt**, even when the provider's PI
   * status still reads like one.
   *
   * `requires_payment_method` is what XPay leaves behind after a failed bank/wallet
   * attempt, and it is also what a genuinely in-progress attempt reads. Deriving
   * "live" from that string alone therefore had two visible consequences on the live
   * JazzCash failure: `canRetry` was `false`, so the panel suppressed the customer's
   * only way forward, and the order looked permanently mid-payment.
   *
   * Our own row is the better authority where the provider's string is ambiguous: if
   * the Payment is `FAILED`, no attempt of its is still live. A `PAID` payment is
   * excluded by the same reasoning (its PI is already terminal, so this changes
   * nothing there) — the check is stated as "not terminal" rather than "not FAILED"
   * so a future terminal status cannot reintroduce the bug.
   */
  const paymentIsTerminal =
    payment?.paymentStatus === "FAILED" || payment?.paymentStatus === "PAID";
  const hasLiveAttempt = !paymentIsTerminal && isNonTerminalPiStatus(piStatus);
  const payable =
    order.paymentStatus !== "PAID" &&
    !["CANCELLED", "REFUNDED"].includes(order.status);

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    displayNumber: order.displayNumber ?? null,
    orderStatus: order.status,
    paymentStatus: order.paymentStatus,
    piStatus,
    paidAt: payment?.paidAt ?? null,
    failureCode: payment?.xpayFailureCode ?? null,
    failureMessage: payment?.xpayFailureMessage ?? null,
    attempts,
    hasLiveAttempt,
    // A5/C1: the panel offers "Try payment again" iff a new intent is both
    // allowed and likely to succeed.
    canRetry: payable && !hasLiveAttempt && attemptsRemaining > 0,
    attemptsRemaining,
  };
};

/**
 * Order-scoped status (A5/C1).
 *
 * This is the recovery path that makes a page refresh survivable: the PI id only
 * ever lived in the customer's memory, so after a reload the panel resolves state
 * by **order** instead.
 */
export const getOrderPaymentStatus = async (params: {
  orderId: string;
  actorUserId?: string | undefined;
  guestEmail?: string | undefined;
  orderNumber?: string | undefined;
  /**
   * Required, not defaulted: §5.2b's order-keyed route must never be able to inherit
   * §5.2's weaker email-only proof by omission.
   */
  guestProof: XPayStatusGuestProof;
  refresh?: string | undefined;
}): Promise<XPayPaymentStatusView> => {
  const proof = {
    orderId: params.orderId,
    actorUserId: params.actorUserId,
    guestEmail: params.guestEmail,
    orderNumber: params.orderNumber,
    guestProof: params.guestProof,
  };

  const order = await loadOrderForStatus(proof);
  const payment = order.payment;
  let latestAttempt = order.xpayAttempts[0];

  // ── A success we already recorded but never applied ─────────────────────────
  //
  // `piStatus = 'succeeded'` while the Payment is still non-terminal is a payment whose
  // fulfilment never completed: the notification was lost (an unregistered or unreachable
  // webhook URL, a dropped delivery, a deploy that died mid-write), or the process died
  // between recording the status and applying it. Serving that shape as-is is not neutral —
  // `buildStatusView` reports `canRetry: true` for it, because a terminal status is not a
  // *live* attempt and attempts remain — so the panel would invite a customer who has already
  // paid to pay a second time. Repairing before the view is built is what stops that at the
  // source, and it is what makes a refresh settle an order whose notification never arrived
  // instead of reporting `PENDING` about money the provider has already captured.
  //
  // Deliberately provider-free: the stored success was itself provider-verified when it was
  // recorded (written by the verified webhook or by a retrieve), and a repair must not depend
  // on the gateway being reachable — a lost notification is most likely *because* of an
  // outage, which is exactly when the customer is polling this endpoint. Repair is not a
  // second writer: it runs the same `applySucceededIntent` handler the webhook uses, so A1
  // (idempotence), X2 (amount vs `amountSent`), A7 (`paid_after_cancel`) and C4 (total
  // changed) still decide the outcome; this path only decides *when* it is attempted.
  if (
    latestAttempt &&
    isSucceededPiStatus(latestAttempt.piStatus) &&
    payment &&
    !isPaymentAlreadyPaid(payment.paymentStatus)
  ) {
    try {
      await repairStrandedSuccess(latestAttempt, "status_read");

      // Read the answer back rather than returning the pre-repair snapshot — otherwise this
      // response would report "still confirming" (and offer a retry) about a payment we have
      // just settled. Unconditional, not `if (applied)`: a repair that was *refused* — an
      // amount mismatch, or stock already released — has also changed state, and that state is
      // the honest answer. Both the repair and this re-read are inside the `try`, so a database
      // hiccup degrades to the stored view instead of handing the customer a 5xx (§8.2).
      const settled = await loadOrderForStatus({ ...proof, orderId: order.id });

      return buildStatusView(settled, settled.payment, settled.xpayAttempts[0]);
    } catch (error) {
      logger.error("XPay status read could not repair a recorded success", {
        orderId: order.id,
        paymentIntentId: latestAttempt.xpayPaymentIntentId,
        error: describeError(error),
      });
    }
  }

  // `?refresh=1` asks XPay directly — the sanctioned "retrieve the current
  // resource before making a decision" path (§5.2). Breaker-guarded, and the only
  // branch here that touches the network.
  if (
    isRefreshRequested(params.refresh) &&
    latestAttempt &&
    isNonTerminalPiStatus(latestAttempt.piStatus)
  ) {
    let providerReport: Awaited<ReturnType<typeof reconcileAttemptWithXPay>>;

    try {
      providerReport = await reconcileAttemptWithXPay(latestAttempt);
    } catch (error) {
      // §8.2/§8.3: a *read* must survive a gateway outage. The panel polls this endpoint
      // while the customer watches, so letting the retrieve throw would hand them a 5xx —
      // which the UI can only render as "payment not completed" plus a support reference,
      // for a payment that may well have succeeded. Answer from what we already hold and
      // let the next poll, the reconciler or the webhook settle it.
      logger.warn(
        "XPay status refresh could not reach the gateway — serving stored state",
        {
          orderId: order.id,
          paymentIntentId: latestAttempt.xpayPaymentIntentId,
          error: describeError(error),
        },
      );

      return buildStatusView(order, payment, latestAttempt);
    }

    const { outcome, piStatus, amount, currency, transactionDetails } = providerReport;

    latestAttempt = await prisma.xPayPaymentAttempt.update({
      where: { id: latestAttempt.id },
      data: { piStatus },
    });

    if (payment) {
      await prisma.payment.update({
        where: { id: payment.id },
        data: {
          xpayPiStatus: piStatus,
          xpayPaymentIntentId: latestAttempt.xpayPaymentIntentId,
        },
      });
      payment.xpayPiStatus = piStatus;
    }

    if (outcome === "succeeded") {
      // Money has moved, and the customer is **waiting on this very call**. Applying the
      // success here — rather than logging "awaiting fulfilment" and leaving it to the
      // webhook and the sweeps — is what turns a verified success into a PAID order when
      // the notification never arrives: a webhook URL the gateway cannot reach, a lost
      // delivery, a deploy that died mid-write. §5.2 documents this path as applying "the
      // **same handler** used by webhooks", so this is the spec'd behaviour, not a new
      // division of labour.
      //
      // `applySucceededIntent` is that shared handler, and it is idempotent by
      // construction, which is what makes it safe on a polled endpoint: A1's terminal
      // guard makes every later poll a no-op, X2 compares the provider's amount against
      // what we actually sent, and A7 refuses to fulfil an order whose stock we already
      // released.
      const correlation = await correlateXPayEvent({
        payment_intent_id: latestAttempt.xpayPaymentIntentId,
      });

      if (!correlation) {
        // An attempt row with no order/payment behind it: nothing the sweeps can repair
        // either, so it is logged loudly rather than silently dropped.
        logger.error(
          "XPay reports the intent succeeded on refresh but nothing correlates to it",
          {
            orderId: order.id,
            paymentIntentId: latestAttempt.xpayPaymentIntentId,
            piStatus,
          },
        );
      } else {
        const result = await applySucceededIntent(
          correlation,
          syntheticPayloadFromRetrieve(
            latestAttempt.xpayPaymentIntentId,
            piStatus,
            amount,
            currency,
            transactionDetails,
          ),
        );

        logger.info("XPay success applied from the ?refresh=1 status path", {
          orderId: order.id,
          paymentIntentId: latestAttempt.xpayPaymentIntentId,
          applied: result.applied,
          reason: result.reason ?? null,
        });
      }

      // Fulfilment moved the order out of `PENDING`, so the view is read back rather than
      // built from the pre-refresh snapshot — otherwise this very response would tell the
      // customer "still confirming" about the payment it just made, and the panel (which
      // settles on `PAID`) would keep polling a settled order.
      const settled = await loadOrderForStatus({ ...proof, orderId: order.id });

      return buildStatusView(settled, settled.payment, settled.xpayAttempts[0]);
    }

    if (outcome === "failed") {
      // §6.15 — the failure counterpart of the branch above, and the reason a customer
      // who never receives a webhook can still be told the truth. Before this, a
      // failed retrieve only rewrote `xpayPiStatus` and fell through to a view built
      // from a still-`PENDING` payment: the panel had nothing to settle on and stayed
      // on "still confirming" — the live JazzCash symptom, reached by a second route.
      //
      // The shared handler is used rather than a hand-written UPDATE so the A1 terminal
      // guard, the attempt ledger write and the §10 failure notification behave here
      // exactly as they do for a webhook.
      const correlation = await correlateXPayEvent({
        payment_intent_id: latestAttempt.xpayPaymentIntentId,
      });

      if (correlation) {
        const result = await markIntentFailed(
          correlation,
          syntheticPayloadFromRetrieve(
            latestAttempt.xpayPaymentIntentId,
            piStatus,
            amount,
            currency,
            transactionDetails,
          ),
        );

        logger.info("XPay failure applied from the ?refresh=1 status path", {
          orderId: order.id,
          paymentIntentId: latestAttempt.xpayPaymentIntentId,
          applied: result.applied,
          failureCode: providerReport.failureCode ?? null,
        });
      }

      // Read back for the same reason the success branch does: the notification and the
      // attempt update above have moved the rows this view reports on, and a stale
      // snapshot would answer the customer's own refresh with the state they already
      // knew was wrong.
      const settled = await loadOrderForStatus({ ...proof, orderId: order.id });

      return buildStatusView(settled, settled.payment, settled.xpayAttempts[0]);
    }
  }

  return buildStatusView(order, payment, latestAttempt);
};

/**
 * PI-keyed status (§5.2) — resolves the order through the attempt ledger, then
 * reuses the same view, so both endpoints agree by construction.
 */
export const getIntentStatusForOrder = async (params: {
  paymentIntentId: string;
  actorUserId?: string | undefined;
  guestEmail?: string | undefined;
  refresh?: string | undefined;
}): Promise<XPayPaymentStatusView> => {
  const attempt = await prisma.xPayPaymentAttempt.findUnique({
    where: { xpayPaymentIntentId: params.paymentIntentId },
    select: { orderId: true },
  });

  if (!attempt) throw new NotFoundError("Payment attempt not found");

  return getOrderPaymentStatus({
    orderId: attempt.orderId,
    actorUserId: params.actorUserId,
    guestEmail: params.guestEmail,
    // §5.2: the PI id is the capability here, so the guest email is the second factor
    // and the order number is not part of this route's contract.
    guestProof: "email",
    refresh: params.refresh,
  });
};

// ── §5.8 — public client configuration ───────────────────────────────────────

/**
 * Publishable configuration for the checkout element.
 *
 * Contains **no** secret — every value here is publishable by design. The
 * `unavailable` flag reflects the breaker so the frontend can *hide* the online
 * option during an outage rather than letting shoppers submit a dead payment
 * form. Caching is applied at the route (B5: `Cache-Control: private, max-age=60`).
 */
export const getXPayPublicConfig = () => ({
  enabled: XPAY_CONFIG.enabled,
  unavailable: xpayBreaker.snapshot().state === "OPEN",
  // Blank while the kill switch is off: nothing about the gateway is advertised, and the
  // frontend (which hides XPay on `enabled: false`) never needs these in that state.
  publishableKey: XPAY_CONFIG.enabled ? XPAY_CONFIG.publishableKey : "",
  accountId: XPAY_CONFIG.enabled ? XPAY_CONFIG.accountId : "",
  sdkUrl: XPAY_CONFIG.enabled ? XPAY_CONFIG.sdkUrl : "",
  mode: XPAY_CONFIG.mode,
  methods: getXPayCheckoutMethods().map((method) => method.sdkValue),
  currency: XPAY_CONFIG.currency,
});

export type XPayPublicConfig = ReturnType<typeof getXPayPublicConfig>;

// ── §6.5 — correlation, fulfilment and failure ───────────────────────────────

interface CorrelatedOrder {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  total: Prisma.Decimal;
  items: Array<{
    productId: string;
    variantId: string | null;
    quantity: number;
  }>;
}

interface CorrelatedPayment {
  id: string;
  paymentStatus: string;
  xpayAmountSent: number | null;
  xpayReviewFlag: string | null;
}

interface CorrelatedAttempt {
  id: string;
  xpayPaymentIntentId: string;
  amountSent: number;
  currency: string;
  piStatus: string;
}

export interface CorrelatedXPayEvent {
  order: CorrelatedOrder;
  payment: CorrelatedPayment | null;
  attempt: CorrelatedAttempt | null;
  /** How we found it — recorded so an unexpected path is visible in logs */
  correlation: "attempt" | "order_reference";
}

const mapCorrelatedOrder = (order: {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  total: Prisma.Decimal;
  items: Array<{
    productId: string;
    variantId: string | null;
    quantity: number;
  }>;
}): CorrelatedOrder => ({
  id: order.id,
  orderNumber: order.orderNumber,
  status: order.status,
  paymentStatus: order.paymentStatus,
  total: order.total,
  items: order.items.map((item) => ({
    productId: item.productId,
    variantId: item.variantId,
    quantity: item.quantity,
  })),
});

/**
 * Resolves which order/payment/attempt a notification refers to (§6.5).
 *
 * 1. `payment_intent_id` → the attempt ledger (the precise link)
 * 2. else `metadata.order_reference` → the order, then its latest attempt
 * 3. else `null` → the caller **accepts and stores** it rather than 5xx-ing
 *    something we can never apply (§12.3)
 */
export const correlateXPayEvent = async (
  payload: XPayWebhookPayload,
): Promise<CorrelatedXPayEvent | null> => {
  const paymentIntentId =
    typeof payload.payment_intent_id === "string"
      ? payload.payment_intent_id.trim()
      : "";

  if (paymentIntentId) {
    const attempt = await prisma.xPayPaymentAttempt.findUnique({
      where: { xpayPaymentIntentId: paymentIntentId },
      include: { payment: true, order: { include: { items: true } } },
    });

    if (attempt) {
      return {
        order: mapCorrelatedOrder(attempt.order),
        payment: {
          id: attempt.payment.id,
          paymentStatus: attempt.payment.paymentStatus,
          xpayAmountSent: attempt.payment.xpayAmountSent,
          xpayReviewFlag: attempt.payment.xpayReviewFlag,
        },
        attempt: {
          id: attempt.id,
          xpayPaymentIntentId: attempt.xpayPaymentIntentId,
          amountSent: attempt.amountSent,
          currency: attempt.currency,
          piStatus: attempt.piStatus,
        },
        correlation: "attempt",
      };
    }
  }

  const reference =
    typeof payload.metadata?.order_reference === "string"
      ? payload.metadata.order_reference.trim()
      : "";

  if (reference) {
    const order = await prisma.order.findUnique({
      where: { orderNumber: reference },
      include: {
        payment: true,
        items: true,
        xpayAttempts: { orderBy: { createdAt: "desc" }, take: 1 },
      },
    });

    if (order) {
      const latest = order.xpayAttempts[0];
      return {
        order: mapCorrelatedOrder(order),
        payment: order.payment
          ? {
              id: order.payment.id,
              paymentStatus: order.payment.paymentStatus,
              xpayAmountSent: order.payment.xpayAmountSent,
              xpayReviewFlag: order.payment.xpayReviewFlag,
            }
          : null,
        attempt: latest
          ? {
              id: latest.id,
              xpayPaymentIntentId: latest.xpayPaymentIntentId,
              amountSent: latest.amountSent,
              currency: latest.currency,
              piStatus: latest.piStatus,
            }
          : null,
        correlation: "order_reference",
      };
    }
  }

  // §13 `xpay.webhook.unknown_order_ref` (G5) — the event passed verification and names an
  // order we do not have. It is still accepted and stored rather than 5xx-ed (§12.3), so the
  // log is the only place this used to surface; a *rate* here means the reference XPay echoes
  // has drifted from the one we send, or another shop's events are reaching our endpoint.
  // Counted only when a reference was actually supplied: an event carrying neither a known
  // PaymentIntent id nor a reference is a different, equally harmless case.
  if (reference) {
    xpayMetrics.unknownOrderRef.inc();
  }

  return null;
};

/**
 * Records the verified payload + transaction details on the attempt.
 *
 * Called on every dispatch path, including the ones that deliberately change no
 * payment state — the attempt ledger is the audit trail, and "we saw this event
 * and chose not to act" must be visible afterwards.
 */
export const recordAttemptPayload = async (
  attemptId: string,
  payload: XPayWebhookPayload,
  extra: {
    piStatus?: string;
    failureCode?: string | null;
    failureMessage?: string | null;
  } = {},
): Promise<void> => {
  await prisma.xPayPaymentAttempt.update({
    where: { id: attemptId },
    data: {
      lastWebhookPayload: payload as unknown as Prisma.InputJsonValue,
      lastWebhookAt: new Date(),
      // Conditional spreads, not `?? undefined`: Prisma's update input rejects an
      // explicit `undefined` under `exactOptionalPropertyTypes`, and *omitting* a
      // conditional field must leave any previously recorded value intact.
      ...(payload.transaction_details?._id !== undefined
        ? { transactionId: payload.transaction_details._id }
        : {}),
      ...(payload.transaction_details?.status !== undefined
        ? { transactionStatus: payload.transaction_details.status }
        : {}),
      ...(extra.piStatus ? { piStatus: extra.piStatus } : {}),
      ...(extra.failureCode !== undefined
        ? { failureCode: extra.failureCode }
        : {}),
      ...(extra.failureMessage !== undefined
        ? { failureMessage: extra.failureMessage }
        : {}),
    },
  });
};

// ── applySucceededIntent — the only fulfilment path ──────────────────────────

export type FulfilmentReason =
  | "already_paid"
  | "paid_after_cancel"
  | "amount_mismatch"
  | "race_lost"
  | "no_payment_row"
  | "flagged_total_changed"
  /**
   * A verified success superseded an attempt we had recorded as failed.
   *
   * XPay guarantees no event ordering, so `failed` then `succeeded` for the *same*
   * PaymentIntent is expected rather than exotic. The state machine allows
   * `FAILED → PAID` precisely so this money is not left unaccounted for.
   */
  | "recovered_after_failure";

export interface FulfilmentResult {
  applied: boolean;
  reason?: FulfilmentReason | undefined;
  /**
   * True when this call marked an already-FAILED payment as paid.
   *
   * Orthogonal to `reason`: a recovery can also carry the C4 total-changed flag, and
   * an operator wants both facts. Reported so an unexpected rate of recoveries is
   * visible (it means failures and successes are arriving out of order often).
   */
  recoveredFromFailure?: boolean | undefined;
}

/**
 * Builds a payload for a fulfilment driven by the **retrieve API** rather than a
 * webhook.
 *
 * `amount`/`currency` come from the provider's own response and never from our
 * stored figures — otherwise the X2 amount check would trivially pass on exactly
 * the path where a lost webhook is most likely.
 *
 * Moved here from `xpay-reconciliation.job.ts` when the `?refresh=1` status path
 * gained the same job (§5.2: "applies the **same handler** used by webhooks"): the
 * webhook, the refresh path and the sweeps now build this payload in one place, so
 * the callers cannot drift apart.
 *
 * One caller passes a figure **we** hold rather than one the provider just returned:
 * `repairStrandedSuccess` re-applies a success that was already provider-verified when it
 * was recorded, and passes `amountSent`. For that caller the X2 amount comparison is
 * satisfied by construction — deliberately, because the repair must work while the gateway
 * is unreachable, which is exactly when a lost notification is most likely. The checks that
 * still do independent work there are the currency match, A1 (idempotence), A7
 * (`paid_after_cancel`) and C4 (order total changed).
 */
export const syntheticPayloadFromRetrieve = (
  paymentIntentId: string,
  piStatus: string,
  amount: number | undefined,
  currency: string | undefined,
  /**
   * The retrieve's `transaction_details`, when it sent one.
   *
   * §6.15: this is what carries the *money verdict* for a bank/wallet attempt, and
   * `markIntentFailed` classifies the customer-facing reason from the payload it is
   * handed — so omitting it here would make a sweep-discovered failure report the
   * unactionable `PAYMENT_FAILED` while the identical webhook-reported failure
   * reported `JAZZCASH_DETAILS_MISMATCH`. Same event, same reason, whichever path
   * noticed it.
   */
  transactionDetails?: XPayWebhookPayload["transaction_details"] | undefined,
): XPayWebhookPayload => {
  const payload: XPayWebhookPayload = {
    type: "PAYMENT_INTENT_NOTIFICATION",
    payment_intent_id: paymentIntentId,
    status: piStatus,
    currency: currency ?? XPAY_CONFIG.currency,
    mode: XPAY_CONFIG.mode,
  };

  // Assigned conditionally rather than set to `undefined`: the project runs with
  // `exactOptionalPropertyTypes`, where "absent" and "explicitly undefined" are
  // different types. An absent amount must stay absent so the X2 check can tell
  // "the provider reported no amount" from "the provider reported 0".
  if (typeof amount === "number") payload.amount = amount;
  if (transactionDetails) payload.transaction_details = transactionDetails;

  return payload;
};

/**
 * Repairs a **stranded success**: `XPayPaymentAttempt.piStatus = 'succeeded'` while its
 * Payment is still non-terminal — a provider-verified payment whose fulfilment never
 * completed (the notification was lost or misrouted, the process died between recording the
 * status and applying it, or the webhook URL was never reachable at all).
 *
 * One implementation for both callers, because they answer the same question:
 *
 *  · `sweepAbandonedOrders` — before this existed, that combination looked *terminal* to the
 *    sweep, so an order that had been **paid** was cancelled and its stock released: the one
 *    outcome §9.2 forbids outright ("never restock when we cannot prove no money moved", and
 *    here we can prove money *did* move).
 *  · the order status read — the stranded shape makes `buildStatusView` report
 *    `canRetry: true` (the status is terminal, so it is not a *live* attempt, and attempts
 *    remain), so a panel reading that view would invite a customer who has already paid to
 *    pay again. Repairing before the view is built stops the double charge at its source.
 *
 * The amount comes from `amountSent` — what we actually transmitted to XPay — rather than
 * from a fresh retrieve, for two reasons: the money decision was already verified from the
 * provider when the status was recorded, and a repair must not depend on the gateway being
 * reachable (a lost notification is most likely *because* of an outage, which is exactly when
 * this is needed). X2 therefore compares the payload against the same figure; the guards that
 * still do independent work are the currency match, A1 (idempotence), A7
 * (`paid_after_cancel` — the order's stock is already gone) and C4 (the order total no longer
 * matching what was sent).
 *
 * Returns `true` only when fulfilment actually applied, so an idempotent caller (every poll of
 * a repaired order, every sweep cycle) reports nothing to do.
 */
export const repairStrandedSuccess = async (
  attempt: {
    xpayPaymentIntentId: string;
    amountSent: number;
    currency: string;
  },
  /** Which caller found it — the two paths are watched separately (§13.1). */
  origin: "sweep" | "status_read",
): Promise<boolean> => {
  const correlation = await correlateXPayEvent({
    payment_intent_id: attempt.xpayPaymentIntentId,
  });

  if (!correlation) {
    // Nothing to fulfil and nothing to correlate — the same dead end the ledger replay would
    // hit, so it is worth a human's attention rather than a silent skip.
    logger.error("XPay stranded success cannot be correlated to an order", {
      paymentIntentId: attempt.xpayPaymentIntentId,
      origin,
    });
    return false;
  }

  const result = await applySucceededIntent(
    correlation,
    syntheticPayloadFromRetrieve(
      attempt.xpayPaymentIntentId,
      "succeeded",
      attempt.amountSent,
      attempt.currency,
    ),
  );

  logger.warn("XPay stranded success repaired — order fulfilled, stock untouched", {
    orderId: correlation.order.id,
    paymentIntentId: attempt.xpayPaymentIntentId,
    origin,
    applied: result.applied,
    reason: result.reason ?? null,
    metric: "xpay.fulfilment.stranded_repaired",
  });

  return result.applied;
};

/**
 * The **only** path that marks an order paid (§6.3 single-writer rule).
 *
 * Shared by the webhook, the `?refresh=1` status path and the reconciliation job,
 * so there is exactly one place where "money has moved" is decided. The guard
 * order is deliberate — terminal guard (A1), amount check (X2), order-state guard
 * (A7), review flag (C4) — because each one, done wrong, means either fulfilling
 * something we cannot ship or refunding something we could have shipped.
 *
 * The environment (`payload.mode`) is verified by the caller before dispatch, so a
 * test-mode notification can never reach this function.
 */
export const applySucceededIntent = async (
  event: CorrelatedXPayEvent,
  payload: XPayWebhookPayload,
): Promise<FulfilmentResult> => {
  const { order, payment, attempt } = event;
  const piStatus = "succeeded";
  const transactionId = payload.transaction_details?._id ?? null;
  const transactionStatus = payload.transaction_details?.status ?? null;
  const customerId = payload.customer?.id ?? null;

  if (!payment) {
    logger.error(
      "XPay success event has no Payment row — accepting without state change",
      {
        orderId: order.id,
        paymentIntentId: attempt?.xpayPaymentIntentId,
      },
    );
    return { applied: false, reason: "no_payment_row" };
  }

  // ── A1 — terminal guard: already paid is an idempotent no-op ───────────────
  if (isPaymentAlreadyPaid(payment.paymentStatus)) {
    if (attempt) await recordAttemptPayload(attempt.id, payload, { piStatus });
    logger.info("XPay success event for an already-paid order — no-op", {
      orderId: order.id,
      paymentIntentId: attempt?.xpayPaymentIntentId,
      paymentStatus: payment.paymentStatus,
    });
    return { applied: false, reason: "already_paid" };
  }

  // A success for a payment we recorded as FAILED is a **recovery**, not a conflict:
  // XPay guarantees no ordering, so `failed` then `succeeded` for the same
  // PaymentIntent is expected. The state machine permits FAILED → PAID for exactly
  // this reason, so ask it rather than restating the rule here (spec §6.6: the table
  // is the single enforcement point for A1). What must stay unrepresentable is a
  // terminal payment being moved, which the guard above already returned on.
  const wasFailed = payment.paymentStatus === "FAILED";
  assertTransition(
    payment.paymentStatus as InternalPaymentStatus,
    "PAID",
    "applySucceededIntent: verified provider success",
  );

  // ── X2 — amount + currency, compared against what we ACTUALLY sent ─────────
  const expectedAmount = attempt?.amountSent ?? payment.xpayAmountSent;
  const amountMatches =
    typeof payload.amount === "number" &&
    expectedAmount !== null &&
    payload.amount === expectedAmount;
  const currencyMatches = (payload.currency ?? "") === XPAY_CONFIG.currency;

  if (!amountMatches || !currencyMatches) {
    // Money has moved but we cannot verify it against our own record. Hold for a
    // human and **never restock** (A2): restocking would oversell a unit we no
    // longer have *and* we would still owe the money back.
    await prisma.$transaction([
      prisma.payment.updateMany({
        // Annotation-only write: the target state is already `FAILED`, so this is not
        // a transition and must not be gated on `predecessorsOf('FAILED')` — that
        // would exclude a payment already marked FAILED and silently drop the flag,
        // erasing the record that a refund is owed. Non-terminal is the correct
        // predicate: it still excludes PAID/REFUNDED, so a concurrent success cannot
        // be overwritten by this stale failure.
        where: {
          id: payment.id,
          paymentStatus: { in: [...NON_TERMINAL_STATUSES] },
        },
        data: {
          paymentStatus: "FAILED",
          xpayPiStatus: piStatus,
          xpayReviewFlag: "AMOUNT_MISMATCH",
          xpayFailureCode: "AMOUNT_MISMATCH",
          xpayFailureMessage: currencyMatches
            ? `Amount mismatch: gateway reported ${String(payload.amount)}, we sent ${String(expectedAmount)}`
            : `Unexpected currency: ${String(payload.currency)}`,
          xpayTransactionId: transactionId,
          xpayTransactionStatus: transactionStatus,
        },
      }),
      ...(attempt
        ? [
            prisma.xPayPaymentAttempt.update({
              where: { id: attempt.id },
              data: {
                piStatus,
                failureCode: "AMOUNT_MISMATCH",
                failureMessage: `gateway=${String(payload.amount)} sent=${String(expectedAmount)} currency=${String(payload.currency)}`,
                lastWebhookPayload: payload as unknown as Prisma.InputJsonValue,
                lastWebhookAt: new Date(),
              },
            }),
          ]
        : []),
    ]);

    logger.error(
      "XPay AMOUNT MISMATCH — order held for review, NO restock (money moved)",
      {
        orderId: order.id,
        paymentIntentId: attempt?.xpayPaymentIntentId,
        reportedAmount: payload.amount,
        expectedAmount,
        reportedCurrency: payload.currency,
      },
    );

    // §10 — the human path for A2. Every other guard in this feature answers the
    // customer; this one has nobody to answer to unless ops are told, so the alert
    // carries the event key that ties it to this exact delivery (§12.5).
    runDetached("xpay.amount-mismatch", () =>
      notifyAmountMismatch({
        orderId: order.id,
        reference: buildEventKey(payload),
        paymentIntentId: attempt?.xpayPaymentIntentId ?? null,
        reportedAmount: payload.amount ?? null,
        expectedAmount,
        currency: payload.currency ?? null,
      }),
    );

    return { applied: false, reason: "amount_mismatch" };
  }

  // ── A7 — paid AFTER the order was cancelled / stock released ───────────────
  // The money is real and must stay visible, but we no longer hold stock, so we
  // must not fulfil. A human decides refund vs. re-fulfil.
  if (order.status === "CANCELLED" || order.status === "REFUNDED") {
    await prisma.$transaction([
      prisma.payment.updateMany({
        // A7 IS a real transition into PAID, so the legal predecessors come from the
        // state machine: PENDING, or FAILED when an earlier attempt was declined and
        // the customer paid afterwards. Gating on PENDING alone would drop the money
        // entirely for the FAILED case — the customer would have been charged with no
        // record of it anywhere.
        where: {
          id: payment.id,
          paymentStatus: { in: [...predecessorsOf("PAID")] },
        },
        data: {
          paymentStatus: "PAID",
          paidAt: new Date(),
          xpayPiStatus: piStatus,
          xpayReviewFlag: "PAID_AFTER_CANCEL",
          xpayTransactionId: transactionId,
          xpayTransactionStatus: transactionStatus,
          xpayCustomerId: customerId,
          xpayFailureCode: null,
          xpayFailureMessage: null,
        },
      }),
      ...(attempt
        ? [
            prisma.xPayPaymentAttempt.update({
              where: { id: attempt.id },
              data: {
                piStatus,
                lastWebhookPayload: payload as unknown as Prisma.InputJsonValue,
                lastWebhookAt: new Date(),
              },
            }),
          ]
        : []),
    ]);

    logger.error(
      "XPay PAID_AFTER_CANCEL — money received for a cancelled order",
      {
        orderId: order.id,
        paymentIntentId: attempt?.xpayPaymentIntentId,
        orderStatus: order.status,
        amount: payload.amount,
      },
    );
    // §13 `xpay.paid_after_cancel` (A7) — real money held for an order whose stock we have
    // already released. Every occurrence needs a human decision (refund vs. re-fulfil), which
    // is why the alert is "any increase" rather than a threshold. One increment per distinct
    // event: a re-delivery of the same event key never reaches here (the ledger dedupes it).
    xpayMetrics.paidAfterCancel.inc();

    return { applied: false, reason: "paid_after_cancel" };
  }

  // ── C4 — the order total changed while the customer was paying ─────────────
  // We still mark it paid (the customer paid what they agreed to), but flag it so
  // nobody ships an order whose total no longer matches the money received.
  let reviewFlag: string | null = null;
  if (attempt) {
    let currentRoundedAmount: number | null = null;
    try {
      currentRoundedAmount = toXPayAmount(order.total).amount;
    } catch {
      currentRoundedAmount = null; // the total is unpayable now — definitely review
    }
    if (
      currentRoundedAmount === null ||
      currentRoundedAmount !== attempt.amountSent
    ) {
      reviewFlag = "ORDER_TOTAL_CHANGED";
    }
  }

  // ── Conditional transition — the concurrency guard ─────────────────────────
  const applied = await prisma.$transaction(async (tx) => {
    const updated = await tx.payment.updateMany({
      // The predicate IS the concurrency guard: two workers applying the same success
      // both read the pre-state, and only the first update matches. Deriving the
      // allowed predecessors from the state machine keeps this in step with the
      // FAILED → PAID recovery path, which a hardcoded 'PENDING' silently excluded.
      where: {
        id: payment.id,
        paymentStatus: { in: [...predecessorsOf("PAID")] },
      },
      data: {
        paymentStatus: "PAID",
        paidAt: new Date(),
        xpayPiStatus: piStatus,
        xpayReviewFlag: reviewFlag,
        xpayTransactionId: transactionId,
        xpayTransactionStatus: transactionStatus,
        xpayCustomerId: customerId,
        xpayFailureCode: null,
        xpayFailureMessage: null,
      },
    });

    // count === 0 → another worker already applied this transition. Not an error:
    // that is precisely what makes a duplicate notification harmless.
    if (updated.count === 0) return false;

    await tx.order.updateMany({
      where: { id: order.id, status: "PENDING" },
      data: { status: "CONFIRMED", paymentStatus: "PAID" },
    });

    if (attempt) {
      await tx.xPayPaymentAttempt.update({
        where: { id: attempt.id },
        data: {
          piStatus,
          transactionId,
          transactionStatus,
          lastWebhookPayload: payload as unknown as Prisma.InputJsonValue,
          lastWebhookAt: new Date(),
        },
      });
    }

    return true;
  });

  if (!applied) {
    // Someone else moved it between correlation and this update — a duplicate worker,
    // or the payment reached a terminal state (e.g. refunded) in the same window.
    // Report the state we actually observe rather than assuming, because the previous
    // wording ("already applied elsewhere") was also printed when nothing had been
    // applied at all, which made a genuine gap look like a harmless race.
    const observed = await prisma.payment
      .findUnique({
        where: { id: payment.id },
        select: { paymentStatus: true },
      })
      .catch(() => null);

    logger.warn(
      "XPay success event was not applied — payment moved concurrently",
      {
        orderId: order.id,
        paymentIntentId: attempt?.xpayPaymentIntentId,
        paymentStatusAtRead: payment.paymentStatus,
        paymentStatusNow: observed?.paymentStatus ?? "unreadable",
      },
    );
    return { applied: false, reason: "race_lost" };
  }

  // §13 `xpay.payment.paid` — the verified PAID transition, and *only* that: a duplicate
  // delivery, a lost race, an A1 out-of-order event and an A7 arrival all return above without
  // reaching here. This is the series the other payment rules are defined against ("are we
  // still being paid?"), so it must count fulfilments rather than events.
  xpayMetrics.paymentPaid.inc();

  // Spec 043 §6.2 — the funnel's *completion* leg. Placed next to `paymentPaid` deliberately:
  // this is the verified PAID transition, not a webhook arrival, so a duplicate or out-of-order
  // event cannot inflate the funnel. The ratio `completed / started` is what
  // `IBDCheckoutFunnelDrop` reads, and a completion that counted duplicates would make the
  // ratio look healthier than it is — the failure mode that matters most for this rule.
  funnelMetrics.checkoutCompleted.inc();

  if (reviewFlag === "ORDER_TOTAL_CHANGED") {
    // §13 `xpay.order_total_changed` (C4): fulfilled, but nobody should ship it unlooked-at —
    // the order total no longer matches what the customer paid. Incremented only on this
    // branch *and* only after the flag was persisted, so the counter and the D5 digest's
    // ORDER_TOTAL_CHANGED section count the same rows.
    xpayMetrics.orderTotalChanged.inc();
  }

  // ── §10 — the receipt follows the money, not the order ─────────────────────
  // Checkout used to send this for every method except bank transfer, so an XPay
  // order was announced as confirmed before anything was paid *and* the real
  // success sent nothing at all (gap G-2). This is the verified transition, so this
  // is where the customer receipt and the admin notification belong.
  //
  // Detached on purpose: §10 requires the sends to happen **after** the webhook 2xx,
  // and an SMTP outage must never become an XPay retry storm — or fail a payment
  // that has already been applied.
  runDetached("xpay.order-paid-emails", () => sendPaidOrderEmails(order.id));

  if (wasFailed) {
    // Loud on purpose: this is money we had written off coming back. One recovery is
    // normal (XPay guarantees no ordering); a pattern means failures and successes are
    // routinely arriving out of order and the ordering assumptions need revisiting.
    logger.warn(
      "XPay success superseded a failed attempt — payment recovered and order fulfilled",
      {
        orderId: order.id,
        orderNumber: order.orderNumber,
        paymentIntentId: attempt?.xpayPaymentIntentId,
        amount: payload.amount,
        reviewFlag,
        metric: "xpay.fulfilment.recovered_after_failure",
      },
    );
  }

  logger.info("XPay payment confirmed and order fulfilled", {
    orderId: order.id,
    orderNumber: order.orderNumber,
    paymentIntentId: attempt?.xpayPaymentIntentId,
    amount: payload.amount,
    reviewFlag,
    recoveredFromFailure: wasFailed,
  });

  // `flagged_total_changed` wins the single-valued `reason` because it is the
  // actionable one; the recovery is reported separately so both facts survive.
  return {
    applied: true,
    reason:
      reviewFlag === "ORDER_TOTAL_CHANGED"
        ? "flagged_total_changed"
        : wasFailed
          ? "recovered_after_failure"
          : undefined,
    recoveredFromFailure: wasFailed,
  };
};

/**
 * Extracts the two signals a webhook carries (§6.15).
 *
 * `status` is the PaymentIntent's state; `transaction_details.status` is the verdict
 * on the attempt's money. On bank/wallet rails they routinely *disagree* — the live
 * JazzCash failure arrived as `requires_payment_method` + `FAILED` — so every path
 * that decides an outcome hands both to {@link deriveIntentVerdict} rather than
 * reading `status` alone.
 */
const signalsFromPayload = (payload: XPayWebhookPayload): {
  piStatus: string;
  transactionStatus: string | null;
} => ({
  piStatus: String(payload.status ?? ""),
  transactionStatus: payload.transaction_details?.status ?? null,
});

/** Everything {@link classifyProviderFailure} needs from a notification. */
const failureSignalsFromPayload = (payload: XPayWebhookPayload) => {
  const signals = signalsFromPayload(payload);
  return {
    ...signals,
    gateway: payload.transaction_details?.gateway ?? null,
    statusCodeFromBank: payload.transaction_details?.status_code_from_bank ?? null,
    responseFromBank: payload.transaction_details?.response_from_bank ?? null,
    notificationMethodType: payload.payment_method_types ?? null,
  };
};

/**
 * A non-succeeded notification (§6.5, §6.15).
 *
 * Three deliberate decisions worth understanding:
 *
 * 1. **The terminal guard runs first.** XPay guarantees no ordering, so a `failed`
 *    event can arrive after a `succeeded` one. Applying it would re-mark a paid,
 *    fulfilled order — so an out-of-order failure is recorded on the attempt,
 *    logged as an anomaly, and nothing else changes (A1).
 * 2. **The verdict comes from both signals, and the reason is curated.** Until
 *    §6.15 this recorded `payload.status` as the failure code, which for a JazzCash
 *    failure was `requires_payment_method` — a string that says *nothing failed*
 *    while naming nothing a customer could act on. The code now comes from
 *    {@link classifyProviderFailure}, which reads the transaction verdict and the
 *    acquirer's code, so `JAZZCASH_DETAILS_MISMATCH` (not "try again") reaches the
 *    panel.
 * 3. **The order is left `PENDING` and stock is untouched.** A failed *attempt* is
 *    not a failed order (§9.1): the customer can retry, often with a different
 *    method. Because a failed attempt does not restock, that retry needs no
 *    re-reservation (§9.3). Restocking is the abandoned sweep's job (§9.2) — doing
 *    it here would release stock while the customer is still on the page trying again.
 */
export const markIntentFailed = async (
  event: CorrelatedXPayEvent,
  payload: XPayWebhookPayload,
): Promise<FulfilmentResult> => {
  const { order, payment, attempt } = event;
  const { piStatus: providerStatus, transactionStatus } = signalsFromPayload(payload);
  const failure: XPayFailureClassification = classifyProviderFailure(
    failureSignalsFromPayload(payload),
  );
  const failureCode = failure.code;
  const failureMessage = failure.detail;

  // ── A1 — terminal guard FIRST ──────────────────────────────────────────────
  if (isPaymentAlreadyPaid(payment?.paymentStatus)) {
    if (attempt)
      await recordAttemptPayload(attempt.id, payload, {
        piStatus: providerStatus,
      });

    logger.warn(
      "XPay out-of-order failure event for a PAID order — NOT applied",
      {
        orderId: order.id,
        paymentIntentId: attempt?.xpayPaymentIntentId,
        providerStatus,
        paymentStatus: payment?.paymentStatus,
        metric: "xpay.webhook.out_of_order",
      },
    );
    // §13's tag as a series too — this is one of the "any occurrence → alert" cases, and
    // a counter makes the *rate* visible, which a log line cannot.
    xpayMetrics.outOfOrder.inc();

    // §13 (A1): "any → immediate alert: a non-succeeded event arrived for a PAID
    // payment (XPay ordering changed, or an attack)". The state is safe — nothing was
    // applied above — so this is an *ordering assumption* alert, which is why one email
    // per quiet period is enough to notice that the assumption needs revisiting.
    runDetached("ops-alert.out-of-order", () =>
      alertOps({
        metric: "xpay.webhook.out_of_order",
        title: "Out-of-order XPay failure for a PAID order (nothing applied)",
        details: [
          `orderId: ${order.id}`,
          `providerStatus: ${providerStatus}`,
          `paymentStatus: ${payment?.paymentStatus ?? "unknown"}`,
        ],
      }),
    );

    return { applied: false, reason: "already_paid" };
  }

  if (!payment) {
    logger.error(
      "XPay failure event has no Payment row — accepting without state change",
      {
        orderId: order.id,
        paymentIntentId: attempt?.xpayPaymentIntentId,
      },
    );
    return { applied: false, reason: "no_payment_row" };
  }

  const applied = await prisma.$transaction(async (tx) => {
    // Conditional on the legal predecessors of FAILED, per the state machine: PENDING
    // only. A second failure for an already-failed payment is therefore a no-op rather
    // than a rewrite — the state is already correct, and the original event's details
    // are already recorded — while a concurrent success cannot be overwritten.
    const updated = await tx.payment.updateMany({
      where: {
        id: payment.id,
        paymentStatus: { in: [...predecessorsOf("FAILED")] },
      },
      data: {
        paymentStatus: "FAILED",
        xpayPiStatus: providerStatus,
        xpayFailureCode: failureCode,
        xpayFailureMessage: failureMessage,
        // A failure ends the in-flight window; a stale lock would otherwise block
        // the customer's retry until its TTL expired.
        xpayIntentLockedAt: null,
      },
    });

    if (updated.count === 0) return false;

    if (attempt) {
      await tx.xPayPaymentAttempt.update({
        where: { id: attempt.id },
        data: {
          piStatus: providerStatus,
          failureCode,
          failureMessage,
          lastWebhookPayload: payload as unknown as Prisma.InputJsonValue,
          lastWebhookAt: new Date(),
          ...(payload.transaction_details?._id !== undefined
            ? { transactionId: payload.transaction_details._id }
            : {}),
          ...(payload.transaction_details?.status !== undefined
            ? { transactionStatus: payload.transaction_details.status }
            : {}),
        },
      });
    }

    return true;
  });

  logger.info(
    "XPay attempt failed — order left PENDING for retry, no restock",
    {
      orderId: order.id,
      paymentIntentId: attempt?.xpayPaymentIntentId,
      providerStatus,
      transactionStatus,
      failureCode,
      applied,
      // §6.15/§8.3b: the acquirer's own sentence is logged and **not** stored — it is
      // the fastest way to explain a failure to whoever has to, and it is exactly the
      // text we must never hand a customer or return from an endpoint.
      responseFromBank: payload.transaction_details?.response_from_bank ?? null,
      gateway: payload.transaction_details?.gateway ?? null,
    },
  );

  // §10 — only a real transition is announced. `applied === false` means the payment
  // was already FAILED (a repeat notification for one declined attempt), and emailing
  // again for that is a support ticket we would be creating ourselves.
  if (applied) {
    runDetached("xpay.payment-failed", () =>
      notifyPaymentFailed({ orderId: order.id }),
    );
  }

  return { applied };
};

// ── §5.3/§6.5 — ingest & dispatch ────────────────────────────────────────────

/** Routes an already-correlated event to the right handler. */
export const dispatchXPayEvent = async (
  payload: XPayWebhookPayload,
  correlation: CorrelatedXPayEvent | null,
): Promise<FulfilmentResult> => {
  if (!correlation) {
    // Accept-and-store: we can never apply this, so 5xx-ing would only invite
    // endless retries for a request that will never succeed (§12.3).
    logger.warn(
      "XPay event could not be correlated — accepted and stored only",
      {
        paymentIntentId: payload.payment_intent_id,
        orderReference: payload.metadata?.order_reference,
        status: payload.status,
      },
    );
    return { applied: false };
  }

  const verdict = deriveIntentVerdict(signalsFromPayload(payload));

  if (verdict.unrecognised) {
    // Never guess: an unknown status must not move money or change an order.
    logger.error("Unrecognised XPay webhook status — no state change applied", {
      orderId: correlation.order.id,
      paymentIntentId: payload.payment_intent_id,
      status: payload.status,
      transactionStatus: verdict.transactionStatus,
    });
    if (correlation.attempt)
      await recordAttemptPayload(correlation.attempt.id, payload);

    // §13 `xpay.indeterminate` (D1), the webhook-side form of the same case: an unrecognised
    // status must not move money or change an order, so we record the payload and decide
    // nothing. A rate above zero means XPay's vocabulary has changed under us — the log line
    // alone never showed that as a trend.
    xpayMetrics.indeterminate.inc();

    return { applied: false };
  }

  if (verdict.internalStatus === "PAID") {
    return applySucceededIntent(correlation, payload);
  }

  if (verdict.internalStatus === "FAILED") {
    // §6.15: a failure may be declared by the **transaction**, not the PaymentIntent.
    // When it is, and the PI status is one we do not recognise, the vocabulary change
    // that D1 exists to surface has happened — count it, then apply the verdict. The
    // failure is not a guess (it is the provider's own verdict on the money); what is
    // unknown is only the PI status string, and ops needs to see that.
    if (verdict.unrecognisedPiStatus) {
      xpayMetrics.indeterminate.inc();
      logger.warn(
        "XPay failure declared by transaction_details with an unrecognised PI status",
        {
          orderId: correlation.order.id,
          paymentIntentId: payload.payment_intent_id,
          piStatus: payload.status,
          transactionStatus: verdict.transactionStatus,
          failureSource: verdict.source,
        },
      );
    }

    return markIntentFailed(correlation, payload);
  }

  // `requires_action` / `requires_payment_method`: the attempt is still live.
  // Record it and mirror the raw status for diagnosis, but change no state — the
  // customer may still complete it, so the order must stay payable.
  if (correlation.attempt) {
    await recordAttemptPayload(correlation.attempt.id, payload, {
      piStatus: verdict.providerStatus,
    });
  }
  if (correlation.payment) {
    await prisma.payment.updateMany({
      where: { id: correlation.payment.id },
      data: { xpayPiStatus: verdict.providerStatus },
    });
  }

  return { applied: false };
};

/**
 * Records the event, then applies it (§5.3 steps 6–8, §7.4).
 *
 * Write-then-process, which is race-safe across workers:
 *  1. INSERT the ledger row — a unique violation means "already accepted", so we
 *     return immediately. This is the only duplicate defence that survives a
 *     restart or a second PM2 worker.
 *  2. Apply the event, then stamp `processedAt`.
 *  3. On failure the row stays with `processedAt = null`, so the reconciler can
 *     replay it later — that is our dead-letter queue (§4.4 / G2).
 */
export const ingestXPayWebhookEvent = async (
  payload: XPayWebhookPayload,
): Promise<{ duplicate: boolean; applied: boolean; eventKey: string }> => {
  // §13 `xpay.webhook.received` — every event that reached ingestion: the signature verified
  // and the environment matched (the controller rejects the rest before calling us). It is the
  // denominator for the delivery-health rules, so it counts duplicates and unappliable events
  // too — "received but never applied" is precisely the gap worth alerting on.
  xpayMetrics.webhookReceived.inc();
  markXPayWork();

  // Correlate first (read-only) so the ledger row carries the order id and the
  // application step does not repeat the lookup.
  const correlation = await correlateXPayEvent(payload);
  const eventKey = buildEventKey(payload);

  let ledgerId: string;
  try {
    const created = await prisma.processedWebhookEvent.create({
      data: {
        eventKey,
        providerEventId: extractProviderEventId(payload),
        provider: "XPAY",
        eventType: String(payload.type ?? "UNKNOWN"),
        mode: typeof payload.mode === "string" ? payload.mode : null,
        xpayPaymentIntentId:
          typeof payload.payment_intent_id === "string"
            ? payload.payment_intent_id
            : null,
        orderId: correlation?.order.id ?? null,
        payload: payload as unknown as Prisma.InputJsonValue,
        // Reaching here means the signature already verified; stored so an audit
        // can prove every ledger row passed verification.
        signatureVerified: true,
      },
      select: { id: true },
    });
    ledgerId = created.id;
  } catch (error) {
    if (isUniqueViolation(error)) {
      // §13 `xpay.webhook.duplicate`: XPay re-delivered an event we already accepted. The
      // dedupe itself is expected (XPay guarantees no delivery count), so the *rate* is the
      // signal — a spike means the provider is retrying because our 2xx never arrived.
      xpayMetrics.webhookDuplicate.inc();
      return { duplicate: true, applied: false, eventKey };
    }
    throw error;
  }

  try {
    const result = await dispatchXPayEvent(payload, correlation);

    await prisma.processedWebhookEvent.update({
      where: { id: ledgerId },
      data: {
        processedAt: new Date(),
        attempts: { increment: 1 },
        lastAttemptAt: new Date(),
        lastError: null,
      },
    });

    // §13 `xpay.webhook.apply_attempts` (G2): this delivery applied the event on its first
    // attempt. The sweep observes the real attempt count for replayed events, so the p95
    // answers "how many tries does an accepted event need in practice?" instead of reading 1.
    xpayMetrics.webhookApplyAttempts.observe(1);

    return { duplicate: false, applied: result.applied, eventKey };
  } catch (error) {
    // Record why it could not be applied, then rethrow so the caller returns 5xx
    // and XPay retries — a genuine infrastructure failure is worth a retry.
    await prisma.processedWebhookEvent
      .update({
        where: { id: ledgerId },
        data: {
          attempts: { increment: 1 },
          lastAttemptAt: new Date(),
          lastError: error instanceof Error ? error.message : String(error),
        },
      })
      .catch(() => undefined);

    // §13 `xpay.webhook.failed`: accepted, but we could not apply it — so the row stays in the
    // ledger with `processedAt = null` and the replay sweep retries it (that ledger is the
    // dead-letter queue). A sustained rate here means our fulfilment path, not the provider, is
    // broken; the dead_letter counter only fires once replaying has given up.
    xpayMetrics.webhookFailed.inc();

    throw error;
  }
};
