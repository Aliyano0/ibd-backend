/**
 * Payment state machine + provider mapper (spec 041 §6.6 / finding G7).
 *
 * The state machine is where the A1 rule becomes executable: *a late,
 * non-succeeded event must never un-pay a PAID order*. If `PAID → FAILED` is ever
 * made legal, a webhook arriving out of order can silently undo a fulfilled,
 * paid order — so that single transition is asserted explicitly.
 */

import {
  IllegalStateTransitionError,
  assertTransition,
  canTransition,
  isTerminalStatus,
  nextStatesFor,
} from '@services/payment.state-machine.js';
import { isSucceeded, mapPiStatus, mapWebhookStatus } from '@services/xpay.mapper.js';

describe('payment.state-machine (spec 041 A1)', () => {
  describe('legal transitions', () => {
    it('allows PENDING → PAID / FAILED', () => {
      expect(canTransition('PENDING', 'PAID')).toBe(true);
      expect(canTransition('PENDING', 'FAILED')).toBe(true);
    });

    it('allows PAID → REFUNDED (the explicit refund path)', () => {
      expect(canTransition('PAID', 'REFUNDED')).toBe(true);
    });

    it('allows a failed attempt to succeed later, as a new attempt', () => {
      expect(canTransition('FAILED', 'PENDING')).toBe(true);
      expect(canTransition('FAILED', 'PAID')).toBe(true);
    });
  });

  describe('A1 — terminal states cannot regress', () => {
    it('REFUSES PAID → FAILED', () => {
      // The whole point of this module. A late failure notification must be
      // logged as an anomaly, never applied.
      expect(canTransition('PAID', 'FAILED')).toBe(false);
      expect(canTransition('PAID', 'PENDING')).toBe(false);
    });

    it('allows nothing out of REFUNDED', () => {
      expect(nextStatesFor('REFUNDED')).toEqual([]);
      for (const target of ['PENDING', 'PAID', 'FAILED'] as const) {
        expect(canTransition('REFUNDED', target)).toBe(false);
      }
    });

    it('treats PAID and REFUNDED as terminal', () => {
      expect(isTerminalStatus('PAID')).toBe(true);
      expect(isTerminalStatus('REFUNDED')).toBe(true);
      expect(isTerminalStatus('PENDING')).toBe(false);
      expect(isTerminalStatus('FAILED')).toBe(false);
    });
  });

  describe('assertTransition', () => {
    it('passes silently for a legal transition', () => {
      expect(() => assertTransition('PENDING', 'PAID')).not.toThrow();
    });

    it('throws a descriptive error for an illegal one', () => {
      expect(() => assertTransition('PAID', 'FAILED', 'late webhook')).toThrow(
        IllegalStateTransitionError,
      );

      try {
        assertTransition('PAID', 'FAILED', 'late webhook');
      } catch (error) {
        const err = error as IllegalStateTransitionError;
        expect(err.from).toBe('PAID');
        expect(err.to).toBe('FAILED');
        expect(err.message).toContain('PAID → FAILED');
        // The message must state that nothing was applied — this is what an
        // on-call engineer reads at 3am.
        expect(err.message).toContain('NOT applied');
      }
    });
  });
});

describe('xpay.mapper (spec 041 G7)', () => {
  it('maps succeeded to PAID and terminal', () => {
    const result = mapPiStatus('succeeded');
    expect(result.internalStatus).toBe('PAID');
    expect(result.terminal).toBe(true);
    expect(result.unrecognised).toBe(false);
  });

  it('treats requires_action as PENDING with a customer prompt, never a failure', () => {
    const result = mapPiStatus('requires_action');
    expect(result.internalStatus).toBe('PENDING');
    expect(result.customerActionRequired).toBe(true);
    expect(result.terminal).toBe(false);
  });

  it('treats requires_payment_method as PENDING and retryable', () => {
    // The docs are explicit that a PaymentIntent RETURNS to this state after a
    // failed attempt. Mapping it to FAILED would write off a live attempt.
    const result = mapPiStatus('requires_payment_method');
    expect(result.internalStatus).toBe('PENDING');
    expect(result.retryable).toBe(true);
  });

  it('maps recognisable failure values to FAILED', () => {
    for (const value of ['failed', 'payment_failed', 'declined', 'transaction_declined', 'expired']) {
      const result = mapPiStatus(value);
      expect(result.internalStatus).toBe('FAILED');
      expect(result.terminal).toBe(true);
      expect(result.retryable).toBe(true);
    }
  });

  it('NEVER guesses an unknown status into a failure', () => {
    // Q7 is still open with XPay, so an unrecognised value must change nothing:
    // guessing "failed" could write off a payment that actually succeeded.
    for (const value of ['some_future_status', 'processing_v2', '']) {
      const result = mapPiStatus(value);
      expect(result.internalStatus).toBeNull();
      expect(result.unrecognised).toBe(true);
      expect(result.terminal).toBe(false);
    }
  });

  it('handles missing input defensively', () => {
    expect(mapPiStatus(null).unrecognised).toBe(true);
    expect(mapPiStatus(undefined).unrecognised).toBe(true);
  });

  it('preserves the provider string verbatim for diagnosis', () => {
    expect(mapPiStatus('some_future_status').providerStatus).toBe('some_future_status');
  });

  it('uses one mapping for webhook statuses and pi_status', () => {
    expect(mapWebhookStatus('succeeded')).toEqual(mapPiStatus('succeeded'));
  });

  it('isSucceeded recognises only the succeeded value', () => {
    expect(isSucceeded('succeeded')).toBe(true);
    expect(isSucceeded('Succeeded')).toBe(false);
    expect(isSucceeded(null)).toBe(false);
  });
});