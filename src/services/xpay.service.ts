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

import type { Prisma } from '@prisma/client';
import { prisma } from '@config/database.js';
import { XPAY_CONFIG } from '@config/xpay.js';
import { getSigned, postSigned, xpayBreaker } from '@services/xpay.client.js';
import {
  XPAY_API_PATHS,
  XPAY_METADATA_KEYS,
  getXPayCheckoutMethods,
  getXPayMethodBySdkValue,
  isNonTerminalPiStatus,
  toXPayAmount,
  type XPayPaymentMethodConfig,
} from '@services/xpay.constants.js';
import { mapPiStatus } from '@services/xpay.mapper.js';
import { ERROR_CODES, HTTP_STATUS } from '@utils/constants.js';
import { ForbiddenError, InternalServerError, NotFoundError } from '@utils/errors.js';
import logger from '@utils/logger.js';
import {
  AlreadyPaidError,
  AttemptLimitReachedError,
  IntentInProgressError,
  InvalidPaymentMethodError,
  OrderNotPayableError,
  PaymentGatewayDisabledError,
  PaymentGatewayUnavailableError,
  PaymentProviderError,
  UnsupportedPaymentMethodError,
} from '@utils/payment-errors.js';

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
export type XPayReconciliationOutcome = 'succeeded' | 'pending' | 'failed';

/**
 * `?refresh=1|true` means "ask XPay now"; anything else keeps a status call a
 * pure database read. Defined here rather than in the validator because it is
 * behaviour, not input shape — and it must have exactly one definition.
 */
export const isRefreshRequested = (refresh: string | undefined): boolean =>
  refresh === '1' || refresh === 'true';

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
  user: { id: string; email: string; fullName: string; phoneNumber: string | null } | null;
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
  input: Pick<XPayCreateIntentInput, 'orderId' | 'guestEmail' | 'orderNumber' | 'actorUserId'>,
): Promise<OrderForPayment> => {
  const order = await prisma.order.findUnique({
    where: { id: input.orderId },
    include: {
      payment: { select: { id: true, xpayAttemptCount: true, xpayPaymentIntentId: true } },
      user: { select: { id: true, email: true, fullName: true, phoneNumber: true } },
    },
  });

  if (!order) throw new NotFoundError('Order not found');

  if (input.actorUserId) {
    if (order.userId !== input.actorUserId) {
      throw new ForbiddenError('You do not have access to this order');
    }
    return order as OrderForPayment;
  }

  const suppliedEmail = (input.guestEmail ?? '').trim().toLowerCase();
  if (!suppliedEmail || suppliedEmail !== (order.guestEmail ?? '').toLowerCase()) {
    throw new ForbiddenError('Guest email does not match this order');
  }
  if (!input.orderNumber || input.orderNumber.trim() !== order.orderNumber) {
    throw new ForbiddenError('Order number does not match this order');
  }

  return order as OrderForPayment;
};

/** Order-level preconditions from §5.1. */
export const assertOrderPayable = (order: OrderForPayment): void => {
  if (order.paymentMethod !== 'XPAY_ONLINE') throw new InvalidPaymentMethodError();
  if (order.paymentStatus === 'PAID') throw new AlreadyPaidError();
  if (order.status === 'CANCELLED' || order.status === 'REFUNDED') throw new OrderNotPayableError();
};

/** Resolves the SDK value to a registry entry we are allowed to offer (G3). */
export const resolveCheckoutMethod = (sdkValue: string): XPayPaymentMethodConfig => {
  const method = getXPayMethodBySdkValue(sdkValue);

  if (!method || !method.enabled || method.integrationMode !== 'embedded') {
    throw new UnsupportedPaymentMethodError();
  }

  return method;
};

/** Gateway availability: the kill switch, then the breaker (§8.2). */
export const assertGatewayAvailable = (): void => {
  if (!XPAY_CONFIG.enabled) throw new PaymentGatewayDisabledError();

  const snapshot = xpayBreaker.snapshot();
  if (snapshot.state === 'OPEN') {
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
  const staleBefore = new Date(Date.now() - XPAY_CONFIG.intentLockTtlSeconds * 1000);

  const { count } = await prisma.payment.updateMany({
    where: {
      id: paymentId,
      OR: [{ xpayIntentLockedAt: null }, { xpayIntentLockedAt: { lt: staleBefore } }],
    },
    data: { xpayIntentLockedAt: new Date() },
  });

  if (count === 0) {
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
    logger.warn('Failed to release XPay intent lock (the TTL will cover it)', {
      paymentId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

// ── Pre-intent guards (B1 cap + A6/C2 reconciliation) ────────────────────────

/**
 * Refuses to create a new PaymentIntent while an existing attempt is unresolved.
 *
 * Returns normally when it is safe to create; throws when it is not:
 *  · previous attempt **succeeded** → `ALREADY_PAID` (money has moved)
 *  · previous attempt still **pending** and fresh → `INTENT_IN_PROGRESS`
 *  · gateway **unreachable** → propagates 503, because "unknown" must never
 *    become "create a second intent"
 *  · previous attempt **failed**, or pending but stale (C3) → safe to proceed
 *
 * @param orderId  used for logging only
 */
export const assertNoConflictingAttempt = async (
  orderId: string,
  paymentId: string,
): Promise<void> => {
  const latest = await findLatestAttempt(paymentId);
  if (!latest || !isNonTerminalPiStatus(latest.piStatus)) return;

  const { outcome, piStatus } = await reconcileAttemptWithXPay(latest);

  if (outcome === 'succeeded') {
    logger.error('Refusing to create an XPay intent: the previous attempt succeeded', {
      orderId,
      paymentIntentId: latest.xpayPaymentIntentId,
      piStatus,
    });
    throw new AlreadyPaidError('This order has already been paid. Please check your orders page.');
  }

  if (outcome === 'pending') {
    const ageMinutes = (Date.now() - latest.createdAt.getTime()) / 60_000;

    if (ageMinutes < XPAY_CONFIG.intentStaleMinutes) {
      // Fresh and unresolved: the customer may still complete this attempt in the
      // element, so creating a competitor would be the double-charge bug.
      throw new IntentInProgressError(
        'A payment for this order is still being completed. Please wait a moment.',
      );
    }

    // C3 — stale. The order total, promo or stock may have changed since, so a
    // fresh intent is correct rather than an open-ended wait.
    logger.warn('Stale non-terminal XPay attempt — creating a fresh intent', {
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
}): Promise<{ outcome: XPayReconciliationOutcome; piStatus: string }> => {
  const details = await getSigned<{ pi_status?: string }>(
    XPAY_API_PATHS.RETRIEVE_INTENT(attempt.xpayPaymentIntentId),
    { orderId: attempt.orderId, paymentIntentId: attempt.xpayPaymentIntentId },
  );

  const piStatus = details?.pi_status ?? '';
  const mapping = mapPiStatus(piStatus);

  if (mapping.unrecognised) {
    // Never guess. Report it as still-pending so the caller refuses to create a
    // new intent while the real state is unknown.
    logger.error('Unrecognised PaymentIntent status from XPay', {
      paymentIntentId: attempt.xpayPaymentIntentId,
      orderId: attempt.orderId,
      piStatus,
    });
    return { outcome: 'pending', piStatus };
  }

  if (mapping.internalStatus === 'PAID') return { outcome: 'succeeded', piStatus };
  if (mapping.internalStatus === 'FAILED') return { outcome: 'failed', piStatus };
  return { outcome: 'pending', piStatus };
};

/** The most recent attempt for a payment, if any. */
export const findLatestAttempt = async (paymentId: string) =>
  prisma.xPayPaymentAttempt.findFirst({
    where: { paymentId },
    orderBy: { createdAt: 'desc' },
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
  if (typeof value === 'string') {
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
  shipping: { address1: string; city: string; country: string; province: string; zip: string };
}

/**
 * Builds the `customer`/`shipping` blocks. XPay **requires** all three customer
 * fields, so if the order genuinely lacks one we must fail with a clear message
 * rather than send an invalid payload and get an opaque 400 back.
 */
export const buildCustomerDetails = (order: OrderForPayment): XPayCustomerDetails => {
  const shipping = parseAddress(order.shippingAddress);
  const billing = parseAddress(order.billingAddress);

  const email = order.user?.email ?? order.guestEmail ?? '';
  const phone = order.user?.phoneNumber ?? order.guestPhone ?? shipping.phoneNumber ?? '';
  const name = order.user?.fullName ?? shipping.fullName ?? billing.fullName ?? '';

  if (!email || !phone || !name) {
    throw new OrderNotPayableError(
      'This order is missing contact details required for online payment. Please choose Cash on Delivery or update your details.',
    );
  }

  return {
    name,
    email,
    phone,
    shipping: {
      address1: shipping.addressLine1 ?? billing.addressLine1 ?? '',
      city: shipping.city ?? '',
      country: shipping.country ?? 'Pakistan',
      province: shipping.state ?? '',
      zip: shipping.postalCode ?? '',
    },
  };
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
    throw new InternalServerError('Payment record missing for this order');
  }

  // B1 — per-order attempt cap (carding defence, §5.1)
  if (payment.xpayAttemptCount >= XPAY_CONFIG.maxAttemptsPerOrder) {
    throw new AttemptLimitReachedError(undefined, 3600);
  }

  // A6/C2 — reconcile any unresolved attempt before creating another
  await assertNoConflictingAttempt(order.id, payment.id);

  // B2 — in-flight lock; the database row is the mutex
  await acquireIntentLock(payment.id);

  try {
    // Amount: PKR whole rupees, fractional totals rounded UP (§2.3). A zero or
    // negative total is an invalid order, not a gateway problem.
    let amountInfo: { amount: number; roundingAdjustment: Prisma.Decimal };
    try {
      amountInfo = toXPayAmount(order.total);
    } catch {
      throw new OrderNotPayableError('This order total cannot be paid online.');
    }

    const customer = buildCustomerDetails(order);
    const attemptNumber = payment.xpayAttemptCount + 1;

    // serialize-once-sign-once happens inside postSigned
    const response = await postSigned<CreateIntentResponse>(
      XPAY_API_PATHS.CREATE_INTENT,
      {
        amount: amountInfo.amount,
        currency: XPAY_CONFIG.currency,
        payment_method_types: method.apiValue,
        customer: { name: customer.name, email: customer.email, phone: customer.phone },
        shipping: customer.shipping,
        metadata: {
          [XPAY_METADATA_KEYS.ORDER_REFERENCE]: order.orderNumber,
          [XPAY_METADATA_KEYS.ORDER_ID]: order.id,
          [XPAY_METADATA_KEYS.ATTEMPT]: String(attemptNumber),
        },
      },
      { orderId: order.id },
    );

    const paymentIntentId = response?._id ?? '';
    const clientSecret = response?.pi_client_secret ?? '';
    const encryptionKey = response?.encryptionKey ?? '';
    const piStatus = response?.pi_status ?? '';

    // The envelope said success. If the fields we must hand the client are
    // missing, the response is malformed — fail rather than return half an intent.
    if (!paymentIntentId || !clientSecret || !encryptionKey) {
      throw new PaymentProviderError(
        ERROR_CODES.PROVIDER_RESPONSE_MALFORMED,
        'The payment gateway returned an incomplete response.',
        HTTP_STATUS.BAD_GATEWAY,
        { operation: 'create_intent', orderId: order.id },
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
    logger.info('XPay PaymentIntent created', {
      orderId: order.id,
      paymentIntentId,
      amount: amountInfo.amount,
      currency: XPAY_CONFIG.currency,
      paymentMethod: method.apiValue,
      attempt: attemptNumber,
      mode: XPAY_CONFIG.mode,
      rounded: !amountInfo.roundingAdjustment.isZero(),
    });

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
    // Release on every failure so the customer's retry is not blocked for the TTL
    // — a gateway timeout is exactly when they will retry.
    await releaseIntentLock(payment.id);
    throw error;
  }
};

// ── §5.2 — status endpoints ──────────────────────────────────────────────────

/**
 * Read-only ownership check for the status endpoints (§5.2).
 *
 * Guests prove with their email **only** — unlike intent creation, they are not
 * asking us to do anything, and this mirrors the receipt-thumbnail endpoint.
 */
const loadOrderForStatus = async (
  orderId: string,
  actorUserId?: string,
  guestEmail?: string,
) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      payment: true,
      xpayAttempts: { orderBy: { createdAt: 'desc' }, take: 1 },
    },
  });

  if (!order) throw new NotFoundError('Order not found');

  if (actorUserId) {
    if (order.userId !== actorUserId) {
      throw new ForbiddenError('You do not have access to this order');
    }
    return order;
  }

  const supplied = (guestEmail ?? '').trim().toLowerCase();
  if (!supplied || supplied !== (order.guestEmail ?? '').toLowerCase()) {
    throw new ForbiddenError('Guest email does not match this order');
  }

  return order;
};

const buildStatusView = (
  order: {
    id: string;
    orderNumber: string;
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
  } | null,
  latestAttempt: { piStatus: string } | undefined,
): XPayPaymentStatusView => {
  const attempts = payment?.xpayAttemptCount ?? 0;
  const attemptsRemaining = Math.max(0, XPAY_CONFIG.maxAttemptsPerOrder - attempts);
  const piStatus = payment?.xpayPiStatus ?? latestAttempt?.piStatus ?? null;

  const hasLiveAttempt = isNonTerminalPiStatus(piStatus);
  const payable = order.paymentStatus !== 'PAID' && !['CANCELLED', 'REFUNDED'].includes(order.status);

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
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
  refresh?: string | undefined;
}): Promise<XPayPaymentStatusView> => {
  const order = await loadOrderForStatus(params.orderId, params.actorUserId, params.guestEmail);
  const payment = order.payment;
  let latestAttempt = order.xpayAttempts[0];

  // `?refresh=1` asks XPay directly — the sanctioned "retrieve the current
  // resource before making a decision" path (§5.2). Breaker-guarded, and the only
  // branch here that touches the network.
  if (
    isRefreshRequested(params.refresh) &&
    latestAttempt &&
    isNonTerminalPiStatus(latestAttempt.piStatus)
  ) {
    const { outcome, piStatus } = await reconcileAttemptWithXPay(latestAttempt);

    latestAttempt = await prisma.xPayPaymentAttempt.update({
      where: { id: latestAttempt.id },
      data: { piStatus },
    });

    if (payment) {
      await prisma.payment.update({
        where: { id: payment.id },
        data: { xpayPiStatus: piStatus, xpayPaymentIntentId: latestAttempt.xpayPaymentIntentId },
      });
      payment.xpayPiStatus = piStatus;
    }

    if (outcome === 'succeeded') {
      // Money has moved. Fulfilment is `applySucceededIntent` (Phase 4), shared
      // with the webhook; logged loudly so a deployment without it is impossible
      // to miss rather than silently unfulfilled.
      logger.error('XPay reports the intent succeeded on refresh; awaiting fulfilment', {
        orderId: order.id,
        paymentIntentId: latestAttempt.xpayPaymentIntentId,
        piStatus,
      });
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

  if (!attempt) throw new NotFoundError('Payment attempt not found');

  return getOrderPaymentStatus({
    orderId: attempt.orderId,
    actorUserId: params.actorUserId,
    guestEmail: params.guestEmail,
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
  unavailable: xpayBreaker.snapshot().state === 'OPEN',
  publishableKey: XPAY_CONFIG.publishableKey,
  accountId: XPAY_CONFIG.accountId,
  sdkUrl: XPAY_CONFIG.sdkUrl,
  mode: XPAY_CONFIG.mode,
  methods: getXPayCheckoutMethods().map((method) => method.sdkValue),
  currency: XPAY_CONFIG.currency,
});

export type XPayPublicConfig = ReturnType<typeof getXPayPublicConfig>;