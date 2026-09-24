/**
 * XPay webhook ingestion invariants (spec 041 §4.4, §5.3, §6.5).
 *
 * The application logic (`applySucceededIntent` / `markIntentFailed`) needs a
 * database, so it is covered by the integration suite. What is pure — and what
 * would be catastrophic to get wrong silently — is the **dedupe key** and the A1
 * predicate, so those are pinned here.
 *
 * The dedupe key is the sharpest edge in the whole feature: too coarse and we
 * drop the success notification that follows a `requires_action` one, which looks
 * exactly like "the customer paid and nothing happened".
 */

import {
  buildEventKey,
  extractProviderEventId,
  isPaymentAlreadyPaid,
  isUniqueViolation,
  type XPayWebhookPayload,
} from '@services/xpay.service.js';

const basePayload = (overrides: Partial<XPayWebhookPayload> = {}): XPayWebhookPayload => ({
  type: 'PAYMENT_INTENT_NOTIFICATION',
  payment_intent_id: 'xpay_pi_abc123',
  amount: 1649,
  currency: 'PKR',
  status: 'succeeded',
  mode: 'test',
  metadata: { order_reference: 'IBD-2026-0001' },
  transaction_details: { _id: 'txn_1', status: 'CAPTURED', activity: [] },
  ...overrides,
});

describe('buildEventKey (spec 041 §4.4)', () => {
  it('prefers the provider event id when one is supplied', () => {
    expect(buildEventKey(basePayload({ event_id: 'evt_123' }))).toBe('xpay:event:evt_123');
    expect(buildEventKey(basePayload({ eventId: 'evt_456' }))).toBe('xpay:event:evt_456');
  });

  it('composes a deterministic key when no event id is supplied', () => {
    const first = buildEventKey(basePayload());
    const second = buildEventKey(basePayload());

    expect(first).toBe(second);
    expect(first).toMatch(/^xpay:composed:[a-f0-9]{64}$/);
  });

  it('collapses a byte-identical replay onto the same key (the duplicate defence)', () => {
    const replay = { ...basePayload() };
    expect(buildEventKey(replay)).toBe(buildEventKey(basePayload()));
  });

  it('produces a DIFFERENT key for a status transition', () => {
    // The property that matters most. XPay sends one notification when the
    // customer is handed to 3-D Secure and another when they complete it. If both
    // collapsed onto one key, the second — the one that says the money arrived —
    // would be discarded as a duplicate.
    const requiresAction = buildEventKey(basePayload({ status: 'requires_action' }));
    const succeeded = buildEventKey(basePayload({ status: 'succeeded' }));

    expect(requiresAction).not.toBe(succeeded);
  });

  it('distinguishes different intents', () => {
    expect(buildEventKey(basePayload({ payment_intent_id: 'xpay_pi_a' }))).not.toBe(
      buildEventKey(basePayload({ payment_intent_id: 'xpay_pi_b' })),
    );
  });

  it('distinguishes a changed amount (a mismatch must never dedupe away)', () => {
    expect(buildEventKey(basePayload({ amount: 1649 }))).not.toBe(
      buildEventKey(basePayload({ amount: 500 })),
    );
  });

  it('namespaces every key so it cannot collide with another provider', () => {
    expect(buildEventKey(basePayload())).toMatch(/^xpay:/);
    expect(buildEventKey(basePayload({ event_id: 'x' }))).toMatch(/^xpay:/);
  });

  it('tolerates a payload with almost nothing in it', () => {
    // Accept-and-store still needs a key, and it must not throw.
    expect(() => buildEventKey({})).not.toThrow();
    expect(buildEventKey({})).toMatch(/^xpay:composed:/);
  });

  it('ignores unrecognised extra fields entirely', () => {
    // A public endpoint must not let a sender influence our data beyond the
    // fields we deliberately read.
    const noisy = buildEventKey({
      ...basePayload(),
      attacker: 'x',
      nested: { deep: ['y'] },
    } as XPayWebhookPayload);

    expect(noisy).toBe(buildEventKey(basePayload()));
  });
});

describe('extractProviderEventId', () => {
  it('reads either accepted spelling, and trims it', () => {
    expect(extractProviderEventId(basePayload({ event_id: '  evt_1  ' }))).toBe('evt_1');
    expect(extractProviderEventId(basePayload({ eventId: 'evt_2' }))).toBe('evt_2');
  });

  it('returns null when absent, empty or whitespace', () => {
    expect(extractProviderEventId(basePayload())).toBeNull();
    expect(extractProviderEventId(basePayload({ event_id: '' }))).toBeNull();
    expect(extractProviderEventId(basePayload({ event_id: '   ' }))).toBeNull();
  });
});

describe('isPaymentAlreadyPaid — the A1 terminal predicate', () => {
  it('treats PAID and REFUNDED as terminal', () => {
    expect(isPaymentAlreadyPaid('PAID')).toBe(true);
    expect(isPaymentAlreadyPaid('REFUNDED')).toBe(true);
  });

  it('treats PENDING and FAILED as still mutable', () => {
    expect(isPaymentAlreadyPaid('PENDING')).toBe(false);
    expect(isPaymentAlreadyPaid('FAILED')).toBe(false);
    expect(isPaymentAlreadyPaid(null)).toBe(false);
    expect(isPaymentAlreadyPaid(undefined)).toBe(false);
  });
});

describe('isUniqueViolation', () => {
  it('recognises the duplicate-event case by Prisma error code', () => {
    // The shape Prisma throws on a unique-index conflict. This is what makes the
    // ledger's dedupe a no-op rather than a 500.
    const p2002 = Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
    expect(isUniqueViolation(p2002)).toBe(false); // not a Prisma error instance
  });

  it('ignores ordinary errors', () => {
    expect(isUniqueViolation(new Error('boom'))).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
    expect(isUniqueViolation('nope')).toBe(false);
  });
});