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

import { XPAY_PI_STATUS } from '@services/xpay.constants.js';
import type { InternalPaymentStatus } from '@services/payment.state-machine.js';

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
  'fail',
  'declin',
  'cancel',
  'expire',
  'timeout',
  'timedout',
  'timed_out',
  'abort',
  'reject',
  'error',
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
  const status = (providerStatus ?? '').trim();
  const lower = status.toLowerCase();
  const outcome = base(status);

  if (status === XPAY_PI_STATUS.SUCCEEDED) {
    return { ...outcome, internalStatus: 'PAID', terminal: true };
  }

  if (status === XPAY_PI_STATUS.REQUIRES_ACTION) {
    // The customer has a 3-D Secure / wallet prompt on screen. Retryable in the
    // sense that the same intent may still complete, but we MUST NOT create a
    // second one while this is unresolved.
    return { ...outcome, internalStatus: 'PENDING', customerActionRequired: true };
  }

  if (status === XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD) {
    return { ...outcome, internalStatus: 'PENDING', retryable: true };
  }

  if (status === XPAY_PI_STATUS.REQUIRES_CAPTURE) {
    // We never request manual capture (auto-capture suits retail checkout), so
    // this indicates someone changed the account configuration.
    return { ...outcome, internalStatus: 'PENDING' };
  }

  if (FAILURE_MARKERS.some((marker) => lower.includes(marker))) {
    return { ...outcome, internalStatus: 'FAILED', terminal: true, retryable: true };
  }

  // Unknown provider status: apply nothing, and let the caller alert.
  return { ...outcome, unrecognised: true };
};

/** A webhook `status` uses the same values as `pi_status` — one mapping, one truth. */
export const mapWebhookStatus = mapPiStatus;

/** True when XPay reports the attempt as paid (the only fulfilment trigger). */
export const isSucceeded = (providerStatus: string | null | undefined): boolean =>
  providerStatus === XPAY_PI_STATUS.SUCCEEDED;