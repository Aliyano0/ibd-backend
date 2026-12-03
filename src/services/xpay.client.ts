/**
 * XPay HTTP client (spec 041 §6.1).
 *
 * Two things are non-negotiable here:
 *
 *  1. **The signed bytes must be the sent bytes.** We serialize the payload
 *     exactly once, sign that string, and send that same string. Letting axios
 *     re-serialize risks different bytes (key order, whitespace, unicode
 *     escaping) and breaks `x-signature` — which the docs list as the top cause
 *     of signature failures.
 *  2. **No secret ever reaches a log.** axios attaches the whole request to its
 *     errors (`config.headers` holds `x-api-key` and `x-signature`, `request`
 *     holds the signed body), so a bare `logger.error(error)` would persist our
 *     signing credentials. Every failure goes through `xpaySanitizeError` first.
 */

import axios from "axios";
import { XPAY_CONFIG } from "@config/xpay.js";
import { signXPayPayload } from "@services/xpay-signature.service.js";
import { CircuitOpenError, createCircuitBreaker } from "@utils/circuit-breaker.js";
import { alertOps } from "@services/ops-alert.service.js";
import { runDetached } from "@utils/detached.js";
import { Gauge } from "@prometheus-io/client";
import { metricsRegistry } from "@utils/metrics.js";
import { ERROR_CODES, HTTP_STATUS } from "@utils/constants.js";
import logger from "@utils/logger.js";
import { retryWithBackoff } from "@utils/retry.js";
import { PaymentGatewayUnavailableError, PaymentProviderError } from "@utils/payment-errors.js";

// ── Circuit breaker (one per process; §8.2) ──────────────────────────────────

export const xpayBreaker = createCircuitBreaker({
  name: "xpay",
  ...XPAY_CONFIG.breaker,
  onStateChange: (from, to, name) => {
    logger.warn(`XPay circuit breaker ${from} → ${to}`, {
      breaker: name,
      from,
      to,
      cooldownMs: XPAY_CONFIG.breaker.cooldownMs,
    });

    // §13's `breaker.state` row. OPEN means the gateway is not answering and **every**
    // online payment is failing — the one condition a human should hear about within
    // minutes rather than from the morning report. Only OPEN is alerted: recovery is
    // already visible in the next successful payment and in the D5 digest, and a
    // two-email flap for every outage is noise, not information.
    if (to === "OPEN") {
      runDetached("ops-alert.breaker-open", () =>
        alertOps({
          metric: "xpay.breaker.state",
          title: "XPay circuit breaker OPEN — online payments are failing",
          details: [
            `transition: ${from} → ${to}`,
            `cooldownMs: ${XPAY_CONFIG.breaker.cooldownMs}`,
            "checkout hides the online option while OPEN; COD and bank transfer still work",
          ],
        }),
      );
    }
  },
});

/**
 * §13's `breaker.state` row, as a **derived** gauge.
 *
 * Push-only would be wrong here: the state is a *standing condition*, so setting it only
 * on transitions leaves an OPEN breaker invisible for the whole outage — the exact
 * window the alert is for. Registered in this module (not in `utils/metrics.ts`)
 * because the breaker lives here, and importing it from there would create a cycle.
 */
new Gauge({
  name: "xpay_breaker_state",
  help: "Circuit breaker state: 0 = CLOSED, 1 = HALF_OPEN, 2 = OPEN (spec 041 §13)",
  registers: [metricsRegistry],
  collect() {
    const { state } = xpayBreaker.snapshot();
    this.set(state === "OPEN" ? 2 : state === "HALF_OPEN" ? 1 : 0);
  },
});

export type XPaySanitizedError = {
  name: string | undefined;
  message: string | undefined;
  code: string | undefined;
  status: number | undefined;
  xpayStatus: string | undefined;
  xpayMessage: string | undefined;
};

// ── A3 — sanitize before anything is logged ──────────────────────────────────

/**
 * Strips credentials and PII from any error before it is logged or returned.
 *
 * `config`, `request` and `response.config` are deliberately omitted (they carry
 * the API key, the signature and the signed body in full), as is `stack` (axios
 * frames can embed the serialized body). The provider's own `responseStatus` and
 * `message` are allow-listed — they are what makes a failure diagnosable.
 */
export const xpaySanitizeError = (error: unknown): XPaySanitizedError => {
  const e = error as {
    name?: string;
    message?: string;
    code?: string;
    status?: number;
    response?: { status?: number; data?: unknown };
  };

  const data = e?.response?.data as { responseStatus?: string; message?: string } | undefined;

  return {
    name: e?.name,
    message: e?.message, // axios messages contain no headers
    code: e?.code, // ECONNRESET / ETIMEDOUT / ECONNABORTED / …
    status: e?.status ?? e?.response?.status,
    xpayStatus: data?.responseStatus,
    xpayMessage: typeof data?.message === "string" ? data.message : undefined,
  };
};

// ── Response envelope ────────────────────────────────────────────────────────

interface XPayEnvelope<T> {
  success?: boolean;
  responseStatus?: string;
  message?: string;
  data?: T;
}

export interface XPayRequestContext {
  path: string;
  operation: "create_intent" | "retrieve_intent";
  orderId?: string;
  paymentIntentId?: string;
}

// ── G1 — map a provider failure to a precise, actionable error ───────────────

const textOf = (safe: XPaySanitizedError): string =>
  `${String(safe.xpayStatus ?? "")} ${String(safe.xpayMessage ?? "")}`.toLowerCase();

/**
 * Maps a transport/provider failure to the granular catalogue (§12.1).
 *
 * Exported for unit testing: this mapping is where "the customer's card was
 * declined" and "we signed the request wrong" are told apart, and conflating
 * them is what makes a customer call their bank over our configuration bug.
 */
export const mapProviderFailure = (error: unknown, context: XPayRequestContext): Error => {
  const safe = xpaySanitizeError(error);
  const text = textOf(safe);

  // Breaker short-circuit: the gateway was never called.
  if (error instanceof CircuitOpenError) {
    const retryAfterSeconds = Math.ceil(error.retryAfterMs / 1000);
    logger.error("XPay request blocked: circuit open", { ...context, ...safe, retryAfterSeconds });
    return new PaymentGatewayUnavailableError(undefined, retryAfterSeconds);
  }

  const status = safe.status;
  const code = String(safe.code ?? "");
  const details = { ...safe, operation: context.operation };

  logger.error("XPay request failed", { ...context, ...safe });

  // Transport-level failures first — they carry no HTTP status.
  if (code === "ECONNABORTED" || code === "ETIMEDOUT") {
    return new PaymentProviderError(
      ERROR_CODES.PROVIDER_TIMEOUT,
      "The payment gateway did not respond in time.",
      HTTP_STATUS.GATEWAY_TIMEOUT,
      details,
    );
  }
  if (["ECONNRESET", "ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "EPIPE"].includes(code)) {
    return new PaymentProviderError(
      ERROR_CODES.NETWORK_ERROR,
      "We could not reach the payment gateway.",
      HTTP_STATUS.BAD_GATEWAY,
      details,
    );
  }

  if (status === undefined) {
    // No status and no transport code: unexpected or truncated response.
    return new PaymentProviderError(
      ERROR_CODES.PROVIDER_RESPONSE_MALFORMED,
      "The payment gateway returned an unexpected response.",
      HTTP_STATUS.BAD_GATEWAY,
      details,
    );
  }

  switch (status) {
    case HTTP_STATUS.BAD_REQUEST: {
      if (text.includes("amount")) {
        return new PaymentProviderError(
          ERROR_CODES.AMOUNT_REJECTED_BY_PROVIDER,
          "The payment amount was rejected.",
          HTTP_STATUS.BAD_GATEWAY,
          details,
        );
      }
      if (text.includes("method") || text.includes("gateway")) {
        return new PaymentProviderError(
          ERROR_CODES.PROVIDER_METHOD_NOT_ENABLED,
          "That payment method is not enabled for this account.",
          HTTP_STATUS.BAD_GATEWAY,
          details,
        );
      }
      return new PaymentProviderError(
        ERROR_CODES.INVALID_REQUEST,
        "The payment request was rejected.",
        HTTP_STATUS.BAD_GATEWAY,
        details,
      );
    }

    case HTTP_STATUS.UNAUTHORIZED:
    case HTTP_STATUS.FORBIDDEN: {
      // Signature and credentials both surface as 401/403 but need different
      // runbooks: one is a dev fix in our serializer, the other an ops fix in XAP.
      if (text.includes("signature") || text.includes("sign")) {
        return new PaymentProviderError(
          ERROR_CODES.INVALID_SIGNATURE,
          "The payment request signature was rejected.",
          HTTP_STATUS.BAD_GATEWAY,
          details,
        );
      }
      return new PaymentProviderError(
        ERROR_CODES.INVALID_AUTHENTICATION,
        "The payment gateway credentials were rejected.",
        HTTP_STATUS.BAD_GATEWAY,
        details,
      );
    }

    case HTTP_STATUS.NOT_FOUND:
      return new PaymentProviderError(
        ERROR_CODES.INVALID_PAYMENT_INTENT,
        "The payment intent could not be found.",
        HTTP_STATUS.NOT_FOUND,
        details,
      );

    default:
      break;
  }

  if (status >= 500) {
    // Gateway-side outage: the customer-facing answer is "temporarily
    // unavailable" and the caller degrades to COD / Bank Transfer.
    return new PaymentGatewayUnavailableError();
  }

  return new PaymentProviderError(
    ERROR_CODES.INTERNAL_PAYMENT_ERROR,
    "The payment could not be processed.",
    HTTP_STATUS.BAD_GATEWAY,
    details,
  );
};

// ── Envelope handling ────────────────────────────────────────────────────────

const malformed = (context: XPayRequestContext): PaymentProviderError =>
  new PaymentProviderError(
    ERROR_CODES.PROVIDER_RESPONSE_MALFORMED,
    "The payment gateway returned an unexpected response.",
    HTTP_STATUS.BAD_GATEWAY,
    { operation: context.operation },
  );

/**
 * Unwraps `{ success, responseStatus, message, data }`.
 *
 * XPay can answer HTTP 200 with `success: false`, so the envelope must be checked
 * explicitly — otherwise a failed intent looks like a successful one and we would
 * hand the frontend a PaymentIntent id that does not exist.
 */
const unwrapEnvelope = <T>(
  envelope: XPayEnvelope<T> | undefined,
  context: XPayRequestContext,
): T => {
  if (!envelope || typeof envelope !== "object") throw malformed(context);

  if (envelope.success === false) {
    const text = `${envelope.responseStatus ?? ""} ${envelope.message ?? ""}`.toLowerCase();
    logger.error("XPay returned success:false", {
      ...context,
      responseStatus: envelope.responseStatus,
    });

    if (text.includes("sign")) {
      throw new PaymentProviderError(
        ERROR_CODES.INVALID_SIGNATURE,
        "The payment request signature was rejected.",
        HTTP_STATUS.BAD_GATEWAY,
      );
    }
    if (text.includes("credential") || text.includes("authenticat") || text.includes("api key")) {
      throw new PaymentProviderError(
        ERROR_CODES.INVALID_AUTHENTICATION,
        "The payment gateway credentials were rejected.",
        HTTP_STATUS.BAD_GATEWAY,
      );
    }
    if (text.includes("amount")) {
      throw new PaymentProviderError(
        ERROR_CODES.AMOUNT_REJECTED_BY_PROVIDER,
        "The payment amount was rejected.",
        HTTP_STATUS.BAD_GATEWAY,
      );
    }
    if (text.includes("method")) {
      throw new PaymentProviderError(
        ERROR_CODES.PROVIDER_METHOD_NOT_ENABLED,
        "That payment method is not enabled for this account.",
        HTTP_STATUS.BAD_GATEWAY,
      );
    }
    throw new PaymentProviderError(
      ERROR_CODES.INVALID_REQUEST,
      "The payment request was rejected.",
      HTTP_STATUS.BAD_GATEWAY,
    );
  }

  if (envelope.data === undefined || envelope.data === null) throw malformed(context);
  return envelope.data;
};

// ── Requests ─────────────────────────────────────────────────────────────────

/** Runs one HTTP call through the breaker, mapping every failure to our errors. */
const execute = async <T>(
  context: XPayRequestContext,
  send: () => Promise<{ data: XPayEnvelope<T> }>,
): Promise<T> => {
  let envelope: XPayEnvelope<T> | undefined;

  try {
    const response = await xpayBreaker.execute(send);
    envelope = response.data;
  } catch (error) {
    // Transport/breaker failure: mapped here and never logged raw (A3).
    throw mapProviderFailure(error, context);
  }

  return unwrapEnvelope(envelope, context);
};

/**
 * POST with a signed body.
 *
 * **No automatic retry.** An ambiguous timeout on intent creation is an
 * *indeterminate* outcome — the PaymentIntent may well exist, and a blind retry
 * could mint a second one whose secret also reaches the client. Callers
 * reconcile the existing attempt first (A6 / §5.1). If XPay confirms
 * create-endpoint idempotency later (Q16), a tightly bounded retry can be
 * enabled here.
 */
export const postSigned = async <T>(
  path: string,
  payload: unknown,
  context: { orderId?: string; paymentIntentId?: string } = {},
): Promise<T> => {
  const serializedBody = JSON.stringify(payload); // ← serialized ONCE
  const signature = signXPayPayload(serializedBody); // ← sign THESE bytes

  return execute<T>({ path, operation: "create_intent", ...context }, () =>
    axios.request<XPayEnvelope<T>>({
      url: `${XPAY_CONFIG.apiBaseUrl}${path}`,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": XPAY_CONFIG.apiKey,
        "x-account-id": XPAY_CONFIG.accountId,
        "x-signature": signature,
      },
      data: serializedBody, // ← send THE SAME bytes we signed
      timeout: XPAY_CONFIG.timeoutMs,
      // Defence in depth: axios must not touch an already-serialized body.
      transformRequest: [(data: unknown) => data],
    }),
  );
};

/**
 * GET a PaymentIntent (our out-of-band source of truth).
 *
 * The reference plugin sends **no `x-signature`** on this call (§2.4) — there is
 * no body to sign — so only the credential headers go out.
 *
 * Safe to retry: it is an idempotent read, and the docs explicitly instruct
 * merchants to fetch the current resource before deciding on an ambiguous
 * notification.
 */
export const getSigned = async <T>(
  path: string,
  context: { orderId?: string; paymentIntentId?: string } = {},
): Promise<T> => {
  const requestContext: XPayRequestContext = { path, operation: "retrieve_intent", ...context };

  return retryWithBackoff(
    () =>
      execute<T>(requestContext, () =>
        axios.request<XPayEnvelope<T>>({
          url: `${XPAY_CONFIG.apiBaseUrl}${path}`,
          method: "GET",
          headers: {
            "x-api-key": XPAY_CONFIG.apiKey,
            "x-account-id": XPAY_CONFIG.accountId,
          },
          timeout: XPAY_CONFIG.retrieveTimeoutMs,
        }),
      ),
    {
      maxAttempts: 3,
      delayMs: 200,
      backoffMultiplier: 2,
      maxDelayMs: 2_000,
      onRetry: (attempt, error) => {
        // Retry only transient conditions — a 4xx or a signature failure will
        // fail identically on the next attempt (mirrors retryDatabaseQuery).
        const code = (error as { code?: string }).code;
        const retryableCodes: string[] = [
          ERROR_CODES.PROVIDER_TIMEOUT,
          ERROR_CODES.NETWORK_ERROR,
          ERROR_CODES.PAYMENT_GATEWAY_UNAVAILABLE,
        ];

        if (!retryableCodes.includes(code ?? "")) throw error;

        logger.warn(`Retrying XPay retrieve (attempt ${attempt}/3)`, { code });
      },
    },
  );
};
