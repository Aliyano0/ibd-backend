/**
 * Payment-domain API errors (spec 041 §12.1).
 *
 * Why dedicated classes rather than raw `ApiError`s: the error middleware and the
 * controllers need to distinguish "the gateway is down / we are misconfigured"
 * (recoverable, degrade to COD) from "this order cannot be paid online"
 * (terminal for this attempt) without matching on message strings.
 *
 * Every one of these is safe to show a customer: messages never come from XPay
 * (§12.3 rule 5) and `details` carries only the sanitized shape built by
 * `xpaySanitizeError`, never a raw provider body or a credential.
 */

import { ApiError } from "./errors.js";
import { ERROR_CODES, HTTP_STATUS } from "./constants.js";

// ── Gateway availability ─────────────────────────────────────────────────────

/** Breaker OPEN, transport failure or timeout. The one to degrade on. */
export class PaymentGatewayUnavailableError extends ApiError {
  constructor(message = "Online payment is temporarily unavailable.", retryAfterSeconds?: number) {
    super(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      ERROR_CODES.PAYMENT_GATEWAY_UNAVAILABLE,
      message,
      retryAfterSeconds === undefined ? undefined : { retryAfter: retryAfterSeconds },
    );
  }
}

/** XPAY_ENABLED=false — the online option must not be offered at all. */
export class PaymentGatewayDisabledError extends ApiError {
  constructor(message = "Online payment is currently disabled.") {
    super(HTTP_STATUS.SERVICE_UNAVAILABLE, ERROR_CODES.PAYMENT_GATEWAY_DISABLED, message);
  }
}

/** Local configuration is broken (e.g. the webhook secret is missing). */
export class PaymentConfigurationError extends ApiError {
  constructor(message = "Payment configuration error. Our team has been notified.") {
    super(HTTP_STATUS.SERVICE_UNAVAILABLE, ERROR_CODES.PAYMENT_GATEWAY_MISCONFIGURED, message);
  }
}

/** Test/live artefacts mixed — blocked at boot in production, a runtime net here. */
export class PaymentEnvironmentMismatchError extends ApiError {
  constructor(message = "Payment environment mismatch. Our team has been notified.") {
    super(HTTP_STATUS.BAD_GATEWAY, ERROR_CODES.PAYMENT_ENVIRONMENT_MISMATCH, message);
  }
}

/**
 * A provider-side failure we can name precisely (G1).
 *
 * The granularity is the point: `INVALID_AUTHENTICATION`, `INVALID_SIGNATURE`
 * and `PROVIDER_TIMEOUT` need three different runbooks, and collapsing them into
 * one code makes a 3am alert undiagnosable.
 */
export class PaymentProviderError extends ApiError {
  constructor(
    code: string,
    message: string,
    statusCode: number = HTTP_STATUS.BAD_GATEWAY,
    details?: unknown,
  ) {
    super(statusCode, code, message, details);
  }
}

// ── Order / flow ─────────────────────────────────────────────────────────────

/** The order is CANCELLED/REFUNDED (or otherwise not payable). */
export class OrderNotPayableError extends ApiError {
  constructor(message = "This order can no longer be paid online.") {
    super(HTTP_STATUS.CONFLICT, ERROR_CODES.ORDER_NOT_PAYABLE, message);
  }
}

/** Payment already PAID — a second intent must never be created (A1/A6). */
export class AlreadyPaidError extends ApiError {
  constructor(message = "This order has already been paid.") {
    super(HTTP_STATUS.CONFLICT, ERROR_CODES.ALREADY_PAID, message);
  }
}

/** The order is not an XPay order (developer error, never expected in the UI). */
export class InvalidPaymentMethodError extends ApiError {
  constructor(message = "This order cannot be paid with the online gateway.") {
    super(HTTP_STATUS.BAD_REQUEST, ERROR_CODES.INVALID_PAYMENT_METHOD, message);
  }
}

/** Method has no API mapping, or is not enabled for our account. */
export class UnsupportedPaymentMethodError extends ApiError {
  constructor(message = "That payment method is not available. Please choose another.") {
    super(HTTP_STATUS.BAD_REQUEST, ERROR_CODES.UNSUPPORTED_PAYMENT_METHOD, message);
  }
}

/** B1 — per-order attempt cap hit (carding defence). */
export class AttemptLimitReachedError extends ApiError {
  constructor(
    message = "Too many payment attempts for this order. Please choose Cash on Delivery or Bank Transfer.",
    retryAfterSeconds?: number,
  ) {
    super(
      HTTP_STATUS.TOO_MANY_REQUESTS,
      ERROR_CODES.ATTEMPT_LIMIT_REACHED,
      message,
      retryAfterSeconds === undefined ? undefined : { retryAfter: retryAfterSeconds },
    );
  }
}

/** B2 — another intent request for this order is in flight. */
export class IntentInProgressError extends ApiError {
  constructor(message = "A payment for this order is still being prepared.") {
    super(HTTP_STATUS.CONFLICT, ERROR_CODES.INTENT_IN_PROGRESS, message);
  }
}

/**
 * A6 step 3 — an earlier attempt's outcome is unknown, so no new PaymentIntent
 * may be created. Cheaper to ask the customer to check again than to risk a
 * double charge.
 */
export class IndeterminateOutcomeError extends ApiError {
  constructor(message = "We're still confirming your last payment attempt.") {
    super(HTTP_STATUS.CONFLICT, ERROR_CODES.INDETERMINATE_OUTCOME, message);
  }
}

/** X2 — the amount XPay collected does not match what we sent. Never fulfil. */
export class AmountMismatchError extends ApiError {
  constructor(message = "We couldn't verify the payment amount. Our team has been notified.") {
    super(HTTP_STATUS.CONFLICT, ERROR_CODES.AMOUNT_MISMATCH, message);
  }
}
