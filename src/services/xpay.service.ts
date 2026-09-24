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

import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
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
import { mapPiStatus, mapWebhookStatus } from '@services/xpay.mapper.js';
import {
  NON_TERMINAL_STATUSES,
  assertTransition,
  predecessorsOf,
  type InternalPaymentStatus,
} from '@services/payment.state-machine.js';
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
}): Promise<{
  outcome: XPayReconciliationOutcome;
  piStatus: string;
  /** Amount the provider reports — NOT our stored figure (see note below) */
  amount?: number | undefined;
  currency?: string | undefined;
}> => {
  const details = await getSigned<{ pi_status?: string; amount?: number; currency?: string }>(
    XPAY_API_PATHS.RETRIEVE_INTENT(attempt.xpayPaymentIntentId),
    { orderId: attempt.orderId, paymentIntentId: attempt.xpayPaymentIntentId },
  );

  const piStatus = details?.pi_status ?? '';
  const mapping = mapPiStatus(piStatus);

  // The retrieved amount/currency are returned so callers can run the X2 check
  // against what the PROVIDER says was charged. Feeding our own stored amount
  // back in would make that check vacuous on every reconciliation path.
  const amount = typeof details?.amount === 'number' ? details.amount : undefined;
  const currency = typeof details?.currency === 'string' ? details.currency : undefined;

  if (mapping.unrecognised) {
    // Never guess. Report it as still-pending so the caller refuses to create a
    // new intent while the real state is unknown.
    logger.error('Unrecognised PaymentIntent status from XPay', {
      paymentIntentId: attempt.xpayPaymentIntentId,
      orderId: attempt.orderId,
      piStatus,
    });
    return { outcome: 'pending', piStatus, amount, currency };
  }

  if (mapping.internalStatus === 'PAID') return { outcome: 'succeeded', piStatus, amount, currency };
  if (mapping.internalStatus === 'FAILED') return { outcome: 'failed', piStatus, amount, currency };
  return { outcome: 'pending', piStatus, amount, currency };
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
  metadata?: { order_reference?: string; order_id?: string; attempt?: string } | null;
  transaction_details?: { _id?: string; status?: string; activity?: unknown } | null;
  customer?: { id?: string } | null;
  /** Provider event id — name is unconfirmed (Q6), so the common spellings are accepted */
  event_id?: string;
  eventId?: string;
  [key: string]: unknown;
}

/**
 * The A1 terminal guard, used by **every** mutating path.
 *
 * XPay guarantees no event ordering, so a `failed` notification can arrive after
 * a `succeeded` one. Without this check a late failure would re-mark a paid,
 * fulfilled order as rejected — money-critical, and very hard to diagnose.
 */
export const isPaymentAlreadyPaid = (paymentStatus: string | null | undefined): boolean =>
  paymentStatus === 'PAID' || paymentStatus === 'REFUNDED';

/** Prisma's unique-constraint violation — here, "this event was already recorded". */
export const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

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
    typeof payload.event_id === 'string' && payload.event_id.trim() !== ''
      ? payload.event_id.trim()
      : typeof payload.eventId === 'string' && payload.eventId.trim() !== ''
        ? payload.eventId.trim()
        : null;

  if (providerEventId) return `xpay:event:${providerEventId}`;

  const identifying = [
    'xpay',
    String(payload.type ?? ''),
    String(payload.payment_intent_id ?? ''),
    String(payload.status ?? ''),
    String(payload.refund_id ?? ''),
    String(payload.transaction_details?._id ?? ''),
    String(payload.amount ?? ''),
    String(payload.currency ?? ''),
  ].join('|');

  const digest = createHash('sha256').update(identifying).digest('hex');
  return `xpay:composed:${digest}`;
};

/** Reads the provider event id, if one was supplied under any accepted spelling. */
export const extractProviderEventId = (payload: XPayWebhookPayload): string | null => {
  const candidates = [payload.event_id, payload.eventId];
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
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

// ── §6.5 — correlation, fulfilment and failure ───────────────────────────────

interface CorrelatedOrder {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  total: Prisma.Decimal;
  items: Array<{ productId: string; variantId: string | null; quantity: number }>;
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
  correlation: 'attempt' | 'order_reference';
}

const mapCorrelatedOrder = (order: {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  total: Prisma.Decimal;
  items: Array<{ productId: string; variantId: string | null; quantity: number }>;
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
    typeof payload.payment_intent_id === 'string' ? payload.payment_intent_id.trim() : '';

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
        correlation: 'attempt',
      };
    }
  }

  const reference =
    typeof payload.metadata?.order_reference === 'string'
      ? payload.metadata.order_reference.trim()
      : '';

  if (reference) {
    const order = await prisma.order.findUnique({
      where: { orderNumber: reference },
      include: {
        payment: true,
        items: true,
        xpayAttempts: { orderBy: { createdAt: 'desc' }, take: 1 },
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
        correlation: 'order_reference',
      };
    }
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
  extra: { piStatus?: string; failureCode?: string | null; failureMessage?: string | null } = {},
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
      ...(extra.failureCode !== undefined ? { failureCode: extra.failureCode } : {}),
      ...(extra.failureMessage !== undefined ? { failureMessage: extra.failureMessage } : {}),
    },
  });
};

// ── applySucceededIntent — the only fulfilment path ──────────────────────────

export type FulfilmentReason =
  | 'already_paid'
  | 'paid_after_cancel'
  | 'amount_mismatch'
  | 'race_lost'
  | 'no_payment_row'
  | 'flagged_total_changed'
  /**
   * A verified success superseded an attempt we had recorded as failed.
   *
   * XPay guarantees no event ordering, so `failed` then `succeeded` for the *same*
   * PaymentIntent is expected rather than exotic. The state machine allows
   * `FAILED → PAID` precisely so this money is not left unaccounted for.
   */
  | 'recovered_after_failure';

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
  const piStatus = 'succeeded';
  const transactionId = payload.transaction_details?._id ?? null;
  const transactionStatus = payload.transaction_details?.status ?? null;
  const customerId = payload.customer?.id ?? null;

  if (!payment) {
    logger.error('XPay success event has no Payment row — accepting without state change', {
      orderId: order.id,
      paymentIntentId: attempt?.xpayPaymentIntentId,
    });
    return { applied: false, reason: 'no_payment_row' };
  }

  // ── A1 — terminal guard: already paid is an idempotent no-op ───────────────
  if (isPaymentAlreadyPaid(payment.paymentStatus)) {
    if (attempt) await recordAttemptPayload(attempt.id, payload, { piStatus });
    logger.info('XPay success event for an already-paid order — no-op', {
      orderId: order.id,
      paymentIntentId: attempt?.xpayPaymentIntentId,
      paymentStatus: payment.paymentStatus,
    });
    return { applied: false, reason: 'already_paid' };
  }

  // A success for a payment we recorded as FAILED is a **recovery**, not a conflict:
  // XPay guarantees no ordering, so `failed` then `succeeded` for the same
  // PaymentIntent is expected. The state machine permits FAILED → PAID for exactly
  // this reason, so ask it rather than restating the rule here (spec §6.6: the table
  // is the single enforcement point for A1). What must stay unrepresentable is a
  // terminal payment being moved, which the guard above already returned on.
  const wasFailed = payment.paymentStatus === 'FAILED';
  assertTransition(
    payment.paymentStatus as InternalPaymentStatus,
    'PAID',
    'applySucceededIntent: verified provider success',
  );

  // ── X2 — amount + currency, compared against what we ACTUALLY sent ─────────
  const expectedAmount = attempt?.amountSent ?? payment.xpayAmountSent;
  const amountMatches =
    typeof payload.amount === 'number' &&
    expectedAmount !== null &&
    payload.amount === expectedAmount;
  const currencyMatches = (payload.currency ?? '') === XPAY_CONFIG.currency;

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
        where: { id: payment.id, paymentStatus: { in: [...NON_TERMINAL_STATUSES] } },
        data: {
          paymentStatus: 'FAILED',
          xpayPiStatus: piStatus,
          xpayReviewFlag: 'AMOUNT_MISMATCH',
          xpayFailureCode: 'AMOUNT_MISMATCH',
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
                failureCode: 'AMOUNT_MISMATCH',
                failureMessage: `gateway=${String(payload.amount)} sent=${String(expectedAmount)} currency=${String(payload.currency)}`,
                lastWebhookPayload: payload as unknown as Prisma.InputJsonValue,
                lastWebhookAt: new Date(),
              },
            }),
          ]
        : []),
    ]);

    logger.error('XPay AMOUNT MISMATCH — order held for review, NO restock (money moved)', {
      orderId: order.id,
      paymentIntentId: attempt?.xpayPaymentIntentId,
      reportedAmount: payload.amount,
      expectedAmount,
      reportedCurrency: payload.currency,
    });
    return { applied: false, reason: 'amount_mismatch' };
  }

  // ── A7 — paid AFTER the order was cancelled / stock released ───────────────
  // The money is real and must stay visible, but we no longer hold stock, so we
  // must not fulfil. A human decides refund vs. re-fulfil.
  if (order.status === 'CANCELLED' || order.status === 'REFUNDED') {
    await prisma.$transaction([
      prisma.payment.updateMany({
        // A7 IS a real transition into PAID, so the legal predecessors come from the
        // state machine: PENDING, or FAILED when an earlier attempt was declined and
        // the customer paid afterwards. Gating on PENDING alone would drop the money
        // entirely for the FAILED case — the customer would have been charged with no
        // record of it anywhere.
        where: { id: payment.id, paymentStatus: { in: [...predecessorsOf('PAID')] } },
        data: {
          paymentStatus: 'PAID',
          paidAt: new Date(),
          xpayPiStatus: piStatus,
          xpayReviewFlag: 'PAID_AFTER_CANCEL',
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

    logger.error('XPay PAID_AFTER_CANCEL — money received for a cancelled order', {
      orderId: order.id,
      paymentIntentId: attempt?.xpayPaymentIntentId,
      orderStatus: order.status,
      amount: payload.amount,
    });
    return { applied: false, reason: 'paid_after_cancel' };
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
    if (currentRoundedAmount === null || currentRoundedAmount !== attempt.amountSent) {
      reviewFlag = 'ORDER_TOTAL_CHANGED';
    }
  }

  // ── Conditional transition — the concurrency guard ─────────────────────────
  const applied = await prisma.$transaction(async (tx) => {
    const updated = await tx.payment.updateMany({
      // The predicate IS the concurrency guard: two workers applying the same success
      // both read the pre-state, and only the first update matches. Deriving the
      // allowed predecessors from the state machine keeps this in step with the
      // FAILED → PAID recovery path, which a hardcoded 'PENDING' silently excluded.
      where: { id: payment.id, paymentStatus: { in: [...predecessorsOf('PAID')] } },
      data: {
        paymentStatus: 'PAID',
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
      where: { id: order.id, status: 'PENDING' },
      data: { status: 'CONFIRMED', paymentStatus: 'PAID' },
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
      .findUnique({ where: { id: payment.id }, select: { paymentStatus: true } })
      .catch(() => null);

    logger.warn('XPay success event was not applied — payment moved concurrently', {
      orderId: order.id,
      paymentIntentId: attempt?.xpayPaymentIntentId,
      paymentStatusAtRead: payment.paymentStatus,
      paymentStatusNow: observed?.paymentStatus ?? 'unreadable',
    });
    return { applied: false, reason: 'race_lost' };
  }

  if (wasFailed) {
    // Loud on purpose: this is money we had written off coming back. One recovery is
    // normal (XPay guarantees no ordering); a pattern means failures and successes are
    // routinely arriving out of order and the ordering assumptions need revisiting.
    logger.warn('XPay success superseded a failed attempt — payment recovered and order fulfilled', {
      orderId: order.id,
      orderNumber: order.orderNumber,
      paymentIntentId: attempt?.xpayPaymentIntentId,
      amount: payload.amount,
      reviewFlag,
      metric: 'xpay.fulfilment.recovered_after_failure',
    });
  }

  logger.info('XPay payment confirmed and order fulfilled', {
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
      reviewFlag === 'ORDER_TOTAL_CHANGED'
        ? 'flagged_total_changed'
        : wasFailed
          ? 'recovered_after_failure'
          : undefined,
    recoveredFromFailure: wasFailed,
  };
};

/**
 * A non-succeeded notification (§6.5).
 *
 * Two deliberate decisions worth understanding:
 *
 * 1. **The terminal guard runs first.** XPay guarantees no ordering, so a `failed`
 *    event can arrive after a `succeeded` one. Applying it would re-mark a paid,
 *    fulfilled order — so an out-of-order failure is recorded on the attempt,
 *    logged as an anomaly, and nothing else changes (A1).
 * 2. **The order is left `PENDING` and stock is untouched.** A failed *attempt* is
 *    not a failed order (§9.1): the customer can retry, often with a different
 *    card or method. Because a failed attempt does not restock, that retry needs
 *    no re-reservation (§9.3). Restocking is the abandoned sweep's job (§9.2) —
 *    doing it here would release stock while the customer is still on the page
 *    trying again.
 */
export const markIntentFailed = async (
  event: CorrelatedXPayEvent,
  payload: XPayWebhookPayload,
): Promise<FulfilmentResult> => {
  const { order, payment, attempt } = event;
  const providerStatus = String(payload.status ?? '');
  const failureCode = providerStatus || 'PAYMENT_FAILED';
  const failureMessage = [
    providerStatus,
    payload.transaction_details?.status ? `txn=${payload.transaction_details.status}` : null,
  ]
    .filter(Boolean)
    .join(' ');

  // ── A1 — terminal guard FIRST ──────────────────────────────────────────────
  if (isPaymentAlreadyPaid(payment?.paymentStatus)) {
    if (attempt) await recordAttemptPayload(attempt.id, payload, { piStatus: providerStatus });

    logger.warn('XPay out-of-order failure event for a PAID order — NOT applied', {
      orderId: order.id,
      paymentIntentId: attempt?.xpayPaymentIntentId,
      providerStatus,
      paymentStatus: payment?.paymentStatus,
      metric: 'xpay.webhook.out_of_order',
    });
    return { applied: false, reason: 'already_paid' };
  }

  if (!payment) {
    logger.error('XPay failure event has no Payment row — accepting without state change', {
      orderId: order.id,
      paymentIntentId: attempt?.xpayPaymentIntentId,
    });
    return { applied: false, reason: 'no_payment_row' };
  }

  const applied = await prisma.$transaction(async (tx) => {
    // Conditional on the legal predecessors of FAILED, per the state machine: PENDING
    // only. A second failure for an already-failed payment is therefore a no-op rather
    // than a rewrite — the state is already correct, and the original event's details
    // are already recorded — while a concurrent success cannot be overwritten.
    const updated = await tx.payment.updateMany({
      where: { id: payment.id, paymentStatus: { in: [...predecessorsOf('FAILED')] } },
      data: {
        paymentStatus: 'FAILED',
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

  logger.info('XPay attempt failed — order left PENDING for retry, no restock', {
    orderId: order.id,
    paymentIntentId: attempt?.xpayPaymentIntentId,
    providerStatus,
    applied,
  });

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
    logger.warn('XPay event could not be correlated — accepted and stored only', {
      paymentIntentId: payload.payment_intent_id,
      orderReference: payload.metadata?.order_reference,
      status: payload.status,
    });
    return { applied: false };
  }

  const mapping = mapWebhookStatus(payload.status);

  if (mapping.unrecognised) {
    // Never guess: an unknown status must not move money or change an order.
    logger.error('Unrecognised XPay webhook status — no state change applied', {
      orderId: correlation.order.id,
      paymentIntentId: payload.payment_intent_id,
      status: payload.status,
    });
    if (correlation.attempt) await recordAttemptPayload(correlation.attempt.id, payload);
    return { applied: false };
  }

  if (mapping.internalStatus === 'PAID') {
    return applySucceededIntent(correlation, payload);
  }

  if (mapping.internalStatus === 'FAILED') {
    return markIntentFailed(correlation, payload);
  }

  // `requires_action` / `requires_payment_method`: the attempt is still live.
  // Record it and mirror the raw status for diagnosis, but change no state — the
  // customer may still complete it, so the order must stay payable.
  if (correlation.attempt) {
    await recordAttemptPayload(correlation.attempt.id, payload, {
      piStatus: mapping.providerStatus,
    });
  }
  if (correlation.payment) {
    await prisma.payment.updateMany({
      where: { id: correlation.payment.id },
      data: { xpayPiStatus: mapping.providerStatus },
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
        provider: 'XPAY',
        eventType: String(payload.type ?? 'UNKNOWN'),
        mode: typeof payload.mode === 'string' ? payload.mode : null,
        xpayPaymentIntentId:
          typeof payload.payment_intent_id === 'string' ? payload.payment_intent_id : null,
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

    throw error;
  }
};