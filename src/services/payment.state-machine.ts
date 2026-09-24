/**
 * Payment state machine (spec 041 §6.6 / finding G7).
 *
 * One table of legal transitions, consulted by **every** path that mutates
 * payment state — the webhook handler, the retrieve/reconcile paths and the admin
 * refund flow. Its job is to make the A1 rule executable rather than aspirational:
 *
 * > *A late, non-succeeded event must never un-pay a PAID order.*
 *
 * Without a single enforcement point that rule gets re-implemented (and
 * eventually forgotten) at each call site. Here, a transition that would regress
 * a terminal state simply cannot be expressed.
 *
 * The statuses are Prisma's `PaymentStatus` values, not a parallel enum, so the
 * type checker keeps this table and the database in step.
 */

import type { PaymentStatus } from '@prisma/client';

export type InternalPaymentStatus = PaymentStatus;

/**
 * Terminal states never move again for our purposes.
 *
 * `PAID` is terminal *for fulfilment*: it may only become `REFUNDED` through the
 * explicit refund path. A failure arriving after payment is an out-of-order
 * anomaly to log, never a state change to apply.
 */
const LEGAL_TRANSITIONS: Record<InternalPaymentStatus, readonly InternalPaymentStatus[]> = {
  PENDING: ['PAID', 'FAILED'],
  PAID: ['REFUNDED'],
  FAILED: ['PENDING', 'PAID'], // a retry may legitimately succeed — as a NEW attempt
  REFUNDED: [],
};

/** Thrown (and logged as an anomaly) when a path attempts an illegal transition. */
export class IllegalStateTransitionError extends Error {
  constructor(
    public readonly from: InternalPaymentStatus,
    public readonly to: InternalPaymentStatus,
    public readonly reason?: string,
  ) {
    super(
      `Illegal payment state transition ${from} → ${to}` +
        (reason ? ` (${reason})` : '') +
        '. The event was NOT applied.',
    );
    this.name = 'IllegalStateTransitionError';
  }
}

export const canTransition = (
  from: InternalPaymentStatus,
  to: InternalPaymentStatus,
): boolean => LEGAL_TRANSITIONS[from].includes(to);

export const isTerminalStatus = (status: InternalPaymentStatus): boolean =>
  status === 'PAID' || status === 'REFUNDED';

/**
 * Asserts a transition is legal. Callers that can legitimately race (two workers
 * applying concurrent events) should prefer a conditional DB update
 * (`updateMany({ where: { paymentStatus: 'PENDING' } })`) — this guard is the
 * correctness check, not the concurrency mechanism.
 */
export const assertTransition = (
  from: InternalPaymentStatus,
  to: InternalPaymentStatus,
  reason?: string,
): void => {
  if (!canTransition(from, to)) {
    throw new IllegalStateTransitionError(from, to, reason);
  }
};

/** The legal next states — useful for diagnostics and for the admin UI. */
export const nextStatesFor = (status: InternalPaymentStatus): readonly InternalPaymentStatus[] =>
  LEGAL_TRANSITIONS[status];