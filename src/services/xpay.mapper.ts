/**
 * XPay provider vocabulary → ours (spec 041 §6.6 / finding G7).
 *
 * The **only** module that interprets XPay's status strings. Everything else in
 * the codebase works with our own `PaymentStatus`/`OrderStatus`, so a provider
 * status rename is a one-file change and there is exactly one place to audit when
 * a mapping looks wrong.
 *
 * Deliberately conservative about the unknown: an unrecognised status returns
 * `internalStatus: null`, meaning *"change nothing"*. The exact failure enum is
 * still an open question with XPay (Q7), and guessing would risk marking a
 * payment failed when money actually moved — or worse, regressing a paid order.
 */

import { XPAY_PI_STATUS } from "@services/xpay.constants.js";
import type { InternalPaymentStatus } from "@services/payment.state-machine.js";

export interface XPayOutcomeMapping {
  /** XPay's value, verbatim — persisted as-is for diagnosis */
  providerStatus: string;
  /** What we should record. `null` = do not change state (unrecognised) */
  internalStatus: InternalPaymentStatus | null;
  /** The provider value cannot change again */
  terminal: boolean;
  /** The customer must complete a bank/issuer prompt (3-D Secure, wallet OTP) */
  customerActionRequired: boolean;
  /** A NEW intent may be created for this order */
  retryable: boolean;
  /** We did not recognise the provider status — alert-worthy, never guessed */
  unrecognised: boolean;
}

/**
 * Substrings that mark a failed attempt. Matched case-insensitively against the
 * provider value so `failed`, `payment_failed`, `declined` and
 * `transaction_declined` all land in the same bucket without pretending we know
 * the full enum.
 */
const FAILURE_MARKERS = [
  "fail",
  "declin",
  "cancel",
  "expire",
  "timeout",
  "timedout",
  "timed_out",
  "abort",
  "reject",
  "error",
];

const base = (providerStatus: string): XPayOutcomeMapping => ({
  providerStatus,
  internalStatus: null,
  terminal: false,
  customerActionRequired: false,
  retryable: false,
  unrecognised: false,
});

/**
 * Maps a PaymentIntent status (from the create response, the retrieve API or a
 * webhook `status` — all three use the same vocabulary).
 *
 * Note `requires_payment_method` and `requires_action` map to `PENDING`, **not**
 * to a failure: the docs are explicit that a PaymentIntent returns to
 * `requires_payment_method` after an attempt fails, and `requires_action` means a
 * prompt is on screen. Neither is a lost sale, and neither may un-pay an order
 * (the A1 guard rejects that transition regardless).
 */
export const mapPiStatus = (providerStatus: string | null | undefined): XPayOutcomeMapping => {
  const status = (providerStatus ?? "").trim();
  const lower = status.toLowerCase();
  const outcome = base(status);

  if (status === XPAY_PI_STATUS.SUCCEEDED) {
    return { ...outcome, internalStatus: "PAID", terminal: true };
  }

  if (status === XPAY_PI_STATUS.REQUIRES_ACTION) {
    // The customer has a 3-D Secure / wallet prompt on screen. Retryable in the
    // sense that the same intent may still complete, but we MUST NOT create a
    // second one while this is unresolved.
    return { ...outcome, internalStatus: "PENDING", customerActionRequired: true };
  }

  if (status === XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD) {
    return { ...outcome, internalStatus: "PENDING", retryable: true };
  }

  if (status === XPAY_PI_STATUS.REQUIRES_CAPTURE) {
    // We never request manual capture (auto-capture suits retail checkout), so
    // this indicates someone changed the account configuration.
    return { ...outcome, internalStatus: "PENDING" };
  }

  if (FAILURE_MARKERS.some((marker) => lower.includes(marker))) {
    return { ...outcome, internalStatus: "FAILED", terminal: true, retryable: true };
  }

  // Unknown provider status: apply nothing, and let the caller alert.
  return { ...outcome, unrecognised: true };
};

/** A webhook `status` uses the same values as `pi_status` — one mapping, one truth. */
export const mapWebhookStatus = mapPiStatus;

/** True when XPay reports the attempt as paid (the only fulfilment trigger). */
export const isSucceeded = (providerStatus: string | null | undefined): boolean =>
  providerStatus === XPAY_PI_STATUS.SUCCEEDED;

// ── §6.15 — the transaction verdict ──────────────────────────────────────────

/**
 * `transaction_details.status`: the verdict on **this attempt's money**, as opposed
 * to `pi_status`, which is the state of the *container* the customer may reuse.
 *
 * These two disagree by design on bank/wallet rails. Live JazzCash, 2026-09-29
 * (finding §6.15): the notification carried
 * `status: requires_payment_method` **and** `transaction_details.status: FAILED`.
 * The customer's wallet payment had definitively failed; the PaymentIntent simply
 * went back to "you may try a payment method again", which is also exactly what a
 * genuinely in-progress intent says. Reading only `pi_status` therefore filed a
 * dead payment as *still live*.
 *
 * Only the failure half is enumerated here, because only the failure half changes
 * what we do (§6.6 documents `CAPTURED` as audit context: fulfilment still requires
 * `pi_status: succeeded`, so a transaction verdict may **never** promote a payment).
 */
export const XPAY_TRANSACTION_STATUS = {
  CAPTURED: "CAPTURED",
  FAILED: "FAILED",
  CANCELLED: "CANCELLED",
  CANCELED: "CANCELED",
  DECLINED: "DECLINED",
  EXPIRED: "EXPIRED",
  TIMED_OUT: "TIMED_OUT",
  TIMEOUT: "TIMEOUT",
  ERROR: "ERROR",
  REJECTED: "REJECTED",
  AUTHENTICATION_FAILED: "AUTHENTICATION_FAILED",
} as const;

/**
 * The transaction verdicts that mean *this attempt's money did not move*.
 *
 * `AUTHENTICATION_FAILED` is in the list because a failed 3-D Secure / wallet OTP
 * challenge is terminal for the attempt even though the PaymentIntent may stay
 * `requires_action` for a while.
 */
export const XPAY_TRANSACTION_FAILURE_STATUSES: readonly string[] = [
  XPAY_TRANSACTION_STATUS.FAILED,
  XPAY_TRANSACTION_STATUS.CANCELLED,
  XPAY_TRANSACTION_STATUS.CANCELED,
  XPAY_TRANSACTION_STATUS.DECLINED,
  XPAY_TRANSACTION_STATUS.EXPIRED,
  XPAY_TRANSACTION_STATUS.TIMED_OUT,
  XPAY_TRANSACTION_STATUS.TIMEOUT,
  XPAY_TRANSACTION_STATUS.ERROR,
  XPAY_TRANSACTION_STATUS.REJECTED,
  XPAY_TRANSACTION_STATUS.AUTHENTICATION_FAILED,
];

/** The verdict is matched case-insensitively: the provider's casing is not a contract. */
export const normaliseTransactionStatus = (
  transactionStatus: string | null | undefined,
): string | null => {
  const value = (transactionStatus ?? "").trim();
  return value === "" ? null : value.toUpperCase();
};

export const isTransactionFailure = (transactionStatus: string | null | undefined): boolean =>
  XPAY_TRANSACTION_FAILURE_STATUSES.includes(normaliseTransactionStatus(transactionStatus) ?? "");

/**
 * PI statuses on which a transaction-level failure may decide the outcome.
 *
 * `requires_capture` is deliberately absent: it means the authorization already
 * succeeded and money is committed, so a contradictory `FAILED` beside it must not
 * turn a possibly-paid attempt into a definitively failed one. It keeps the PI-only
 * reading (`PENDING`, no state change), and the amount/fulfilment paths stay in
 * charge — the conservative outcome for a payload that disagrees with itself.
 */
const TXN_FAILURE_DECISIVE_PI_STATUSES: readonly string[] = [
  "",
  XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD,
  XPAY_PI_STATUS.REQUIRES_ACTION,
];

export interface XPayIntentSignals {
  /** The PaymentIntent status — from the create response, the retrieve API or a webhook. */
  piStatus?: string | null | undefined;
  /** `transaction_details.status` — the money verdict for this attempt. */
  transactionStatus?: string | null | undefined;
}

export interface XPayIntentVerdict extends XPayOutcomeMapping {
  /** The transaction verdict, verbatim — `null` when the provider sent none */
  transactionStatus: string | null;
  /** Which signal decided `internalStatus` — named so a log line can say why */
  source: "pi_status" | "transaction_details" | "none";
  /**
   * The PI status was one we do not recognise, and the transaction verdict carried
   * the decision. Distinguishes "the failure is ours to alert on because XPay's
   * vocabulary has changed" from "the failure was declared on the PI status itself".
   */
  unrecognisedPiStatus: boolean;
}

/**
 * Decides an attempt's outcome from **both** provider signals (§6.15).
 *
 * Precedence, and why:
 *
 *  1. **`pi_status: succeeded` wins outright.** A stale transaction failure arriving
 *     beside a succeeded intent is precisely the out-of-order case A1 exists for;
 *     fulfilment may never be blocked by a transaction-level string.
 *  2. **A transaction failure on a retryable PI status is a failure.** Only the two
 *     statuses that genuinely mean "not decided yet" are eligible, so a failure can
 *     never be read out of a payload that also claims money is committed.
 *  3. **Otherwise the PI status decides**, exactly as before — including the two
 *     `requires_*` values that stay `PENDING` because the customer may yet complete
 *     them in the element.
 *  4. **Unrecognised stays unrecognised**: nothing is guessed, and the caller alerts.
 *
 * This is the single authority for "did this attempt fail?", used by the webhook
 * dispatcher, the retrieve/reconcile path and the reconciliation sweeps, so the
 * three can no longer disagree about the same PaymentIntent.
 */
export const deriveIntentVerdict = (signals: XPayIntentSignals = {}): XPayIntentVerdict => {
  const transactionStatus = normaliseTransactionStatus(signals.transactionStatus);
  const pi = mapPiStatus(signals.piStatus);

  const from = (
    mapping: XPayOutcomeMapping,
    source: XPayIntentVerdict["source"],
  ): XPayIntentVerdict => ({
    ...mapping,
    transactionStatus,
    source,
    unrecognisedPiStatus: pi.unrecognised,
  });

  if (pi.internalStatus === "PAID") return from(pi, "pi_status");

  const piStatus = (signals.piStatus ?? "").trim();
  if (
    isTransactionFailure(transactionStatus) &&
    TXN_FAILURE_DECISIVE_PI_STATUSES.includes(piStatus)
  ) {
    return from(
      {
        // The PI status is still reported verbatim (it is what we mirror for
        // diagnosis), but the verdict — and therefore our state — is the failure.
        ...base(pi.providerStatus),
        internalStatus: "FAILED",
        terminal: true,
        retryable: true,
        // **Not** unrecognised: `unrecognised` means "we could not read the provider's
        // status, so we must not act" — and here we are not acting on the PI status at
        // all. This branch can only be reached with a PI status of *absent*,
        // `requires_payment_method` or `requires_action`; the first of those reads as
        // unrecognised vocabulary, which would otherwise short-circuit the callers'
        // `if (verdict.unrecognised)` guards and silently discard a failure the
        // provider did declare. `unrecognisedPiStatus` (below) still carries the
        // vocabulary-moved signal for the D1 rate.
        unrecognised: false,
      },
      "transaction_details",
    );
  }

  return from(pi, pi.unrecognised ? "none" : "pi_status");
};

// ── §6.15 — the customer-facing failure code ─────────────────────────────────

/**
 * The failure codes we hand the frontend. **Curated, not provider text** — the panel
 * maps each to our own copy (§8.3b rule 1: the gateway's own message is never
 * rendered, because it names internal causes and is not written for customers).
 *
 * The codes are specific enough to be actionable, which is the whole point of
 * reading the transaction verdict: `PAYMENT_FAILED` tells a customer to try again,
 * `JAZZCASH_DETAILS_MISMATCH` tells them the thing that is actually wrong.
 */
export const XPAY_FAILURE_CODE = {
  /** Issuer declined (funds, card restrictions, risk) */
  DECLINED: "DECLINED",
  /**
   * JazzCash rejected the payment because the wallet details do not match.
   *
   * Observed live 2026-09-29: `status_code_from_bank: '156'` with
   * *"The CNIC and mobile number you provided do not match or the provided mobile
   * number does not have a JazzCash Wallet."* — a customer-fixable input error, and
   * therefore the one JazzCash failure where "try again" is useless advice without
   * also saying *what to check*.
   */
  JAZZCASH_DETAILS_MISMATCH: "JAZZCASH_DETAILS_MISMATCH",
  /** JazzCash failed for any other reason */
  JAZZCASH_FAILED: "JAZZCASH_FAILED",
  /** 3-D Secure / wallet OTP challenge failed */
  AUTH_FAILED: "AUTH_FAILED",
  /** The attempt expired or was abandoned at the provider */
  TIMED_OUT: "TIMED_OUT",
  /** Provider reports a different amount than we sent (§2.3/X2) */
  AMOUNT_MISMATCH: "AMOUNT_MISMATCH",
  /** Anything else: definitively failed, no actionable detail */
  PAYMENT_FAILED: "PAYMENT_FAILED",
} as const;

export type XPayFailureCode = (typeof XPAY_FAILURE_CODE)[keyof typeof XPAY_FAILURE_CODE];

/** JazzCash's bank code for "wallet details do not match" (live, 2026-09-29). */
const JAZZCASH_DETAILS_MISMATCH_BANK_CODE = "156";

export interface XPayFailureSignals extends XPayIntentSignals {
  /** `transaction_details.gateway` — e.g. `jazzcash-wallet`, `bank-alfalah` */
  gateway?: string | null | undefined;
  /** `transaction_details.status_code_from_bank` — the acquirer's own code */
  statusCodeFromBank?: string | null | undefined;
  /**
   * `transaction_details.response_from_bank` — provider prose.
   *
   * Classified against, **never** returned to a client and never stored (§8.3b
   * rule 1, §7.7): it is the input to picking our own copy, and it belongs in the
   * ops log line, where the exact wording is genuinely useful to whoever has to
   * explain why a customer's money did not move.
   */
  responseFromBank?: string | null | undefined;
  /** The notification's `payment_method_types` — `wallet` for a JazzCash rail. */
  notificationMethodType?: string | null | undefined;
}

export interface XPayFailureClassification {
  /** The curated code the panel classifies on */
  code: XPayFailureCode;
  /**
   * Enum-only summary for `xpayFailureMessage` — statuses, gateway and bank code.
   *
   * Deliberately not provider prose: this string is returned by the status API to a
   * browser, so it carries **no** gateway wording. The raw payload, prose included,
   * is on the attempt's `lastWebhookPayload`, where support can read it.
   */
  detail: string;
}

const isJazzCash = (signals: XPayFailureSignals): boolean => {
  const gateway = (signals.gateway ?? "").toLowerCase();
  const methodType = (signals.notificationMethodType ?? "").toLowerCase();
  return gateway.includes("jazzcash") || methodType.includes("jazzcash");
};

/**
 * Turns the provider's failure signals into the code the panel shows and the
 * enum-only detail we record (§6.15).
 *
 * Order is deliberate: the most *actionable* classification wins. A JazzCash
 * details mismatch is also a JazzCash failure, a decline and a failed transaction —
 * only the first of those tells the customer what to do about it.
 */
export const classifyProviderFailure = (
  signals: XPayFailureSignals = {},
): XPayFailureClassification => {
  const bankCode = (signals.statusCodeFromBank ?? "").trim();
  const bankResponse = (signals.responseFromBank ?? "").toLowerCase();
  const transactionStatus = normaliseTransactionStatus(signals.transactionStatus) ?? "";
  const piStatus = (signals.piStatus ?? "").trim().toLowerCase();
  const haystack = `${transactionStatus.toLowerCase()} ${piStatus} ${bankResponse}`;

  const detailsMismatch =
    bankCode === JAZZCASH_DETAILS_MISMATCH_BANK_CODE ||
    bankResponse.includes("cnic") ||
    bankResponse.includes("mobile number");

  let code: XPayFailureCode;
  if (isJazzCash(signals) && detailsMismatch) {
    code = XPAY_FAILURE_CODE.JAZZCASH_DETAILS_MISMATCH;
  } else if (isJazzCash(signals)) {
    code = XPAY_FAILURE_CODE.JAZZCASH_FAILED;
  } else if (
    transactionStatus === XPAY_TRANSACTION_STATUS.TIMED_OUT ||
    transactionStatus === XPAY_TRANSACTION_STATUS.TIMEOUT ||
    transactionStatus === XPAY_TRANSACTION_STATUS.EXPIRED ||
    transactionStatus === XPAY_TRANSACTION_STATUS.CANCELLED ||
    transactionStatus === XPAY_TRANSACTION_STATUS.CANCELED
  ) {
    code = XPAY_FAILURE_CODE.TIMED_OUT;
  } else if (haystack.includes("declin") || bankCode === "05" || bankCode === "51") {
    code = XPAY_FAILURE_CODE.DECLINED;
  } else if (
    haystack.includes("3ds") ||
    haystack.includes("3-d") ||
    haystack.includes("authentic")
  ) {
    code = XPAY_FAILURE_CODE.AUTH_FAILED;
  } else {
    code = XPAY_FAILURE_CODE.PAYMENT_FAILED;
  }

  const detail = [
    `pi=${(signals.piStatus ?? "").trim() || "none"}`,
    `txn=${transactionStatus || "none"}`,
    signals.gateway ? `gateway=${signals.gateway}` : null,
    bankCode ? `bank=${bankCode}` : null,
  ]
    .filter(Boolean)
    .join(" ");

  return { code, detail };
};
