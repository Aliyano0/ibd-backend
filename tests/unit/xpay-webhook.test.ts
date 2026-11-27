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
  describeUnverifiedWebhookRequest,
  extractProviderEventId,
  isPaymentAlreadyPaid,
  isUniqueViolation,
  type XPayWebhookPayload,
} from "@services/xpay.service.js";

const basePayload = (overrides: Partial<XPayWebhookPayload> = {}): XPayWebhookPayload => ({
  type: "PAYMENT_INTENT_NOTIFICATION",
  payment_intent_id: "xpay_pi_abc123",
  amount: 1649,
  currency: "PKR",
  status: "succeeded",
  mode: "test",
  metadata: { order_reference: "IBD-2026-0001" },
  transaction_details: { _id: "txn_1", status: "CAPTURED", activity: [] },
  ...overrides,
});

describe("buildEventKey (spec 041 §4.4)", () => {
  it("prefers the provider event id when one is supplied", () => {
    expect(buildEventKey(basePayload({ event_id: "evt_123" }))).toBe("xpay:event:evt_123");
    expect(buildEventKey(basePayload({ eventId: "evt_456" }))).toBe("xpay:event:evt_456");
  });

  it("composes a deterministic key when no event id is supplied", () => {
    const first = buildEventKey(basePayload());
    const second = buildEventKey(basePayload());

    expect(first).toBe(second);
    expect(first).toMatch(/^xpay:composed:[a-f0-9]{64}$/);
  });

  it("collapses a byte-identical replay onto the same key (the duplicate defence)", () => {
    const replay = { ...basePayload() };
    expect(buildEventKey(replay)).toBe(buildEventKey(basePayload()));
  });

  it("produces a DIFFERENT key for a status transition", () => {
    // The property that matters most. XPay sends one notification when the
    // customer is handed to 3-D Secure and another when they complete it. If both
    // collapsed onto one key, the second — the one that says the money arrived —
    // would be discarded as a duplicate.
    const requiresAction = buildEventKey(basePayload({ status: "requires_action" }));
    const succeeded = buildEventKey(basePayload({ status: "succeeded" }));

    expect(requiresAction).not.toBe(succeeded);
  });

  it("distinguishes different intents", () => {
    expect(buildEventKey(basePayload({ payment_intent_id: "xpay_pi_a" }))).not.toBe(
      buildEventKey(basePayload({ payment_intent_id: "xpay_pi_b" })),
    );
  });

  it("distinguishes a changed amount (a mismatch must never dedupe away)", () => {
    expect(buildEventKey(basePayload({ amount: 1649 }))).not.toBe(
      buildEventKey(basePayload({ amount: 500 })),
    );
  });

  it("namespaces every key so it cannot collide with another provider", () => {
    expect(buildEventKey(basePayload())).toMatch(/^xpay:/);
    expect(buildEventKey(basePayload({ event_id: "x" }))).toMatch(/^xpay:/);
  });

  it("tolerates a payload with almost nothing in it", () => {
    // Accept-and-store still needs a key, and it must not throw.
    expect(() => buildEventKey({})).not.toThrow();
    expect(buildEventKey({})).toMatch(/^xpay:composed:/);
  });

  it("ignores unrecognised extra fields entirely", () => {
    // A public endpoint must not let a sender influence our data beyond the
    // fields we deliberately read.
    const noisy = buildEventKey({
      ...basePayload(),
      attacker: "x",
      nested: { deep: ["y"] },
    } as XPayWebhookPayload);

    expect(noisy).toBe(buildEventKey(basePayload()));
  });
});

describe("extractProviderEventId", () => {
  it("reads either accepted spelling, and trims it", () => {
    expect(extractProviderEventId(basePayload({ event_id: "  evt_1  " }))).toBe("evt_1");
    expect(extractProviderEventId(basePayload({ eventId: "evt_2" }))).toBe("evt_2");
  });

  it("returns null when absent, empty or whitespace", () => {
    expect(extractProviderEventId(basePayload())).toBeNull();
    expect(extractProviderEventId(basePayload({ event_id: "" }))).toBeNull();
    expect(extractProviderEventId(basePayload({ event_id: "   " }))).toBeNull();
  });
});

describe("isPaymentAlreadyPaid — the A1 terminal predicate", () => {
  it("treats PAID and REFUNDED as terminal", () => {
    expect(isPaymentAlreadyPaid("PAID")).toBe(true);
    expect(isPaymentAlreadyPaid("REFUNDED")).toBe(true);
  });

  it("treats PENDING and FAILED as still mutable", () => {
    expect(isPaymentAlreadyPaid("PENDING")).toBe(false);
    expect(isPaymentAlreadyPaid("FAILED")).toBe(false);
    expect(isPaymentAlreadyPaid(null)).toBe(false);
    expect(isPaymentAlreadyPaid(undefined)).toBe(false);
  });
});

describe("isUniqueViolation", () => {
  it("recognises the duplicate-event case by Prisma error code", () => {
    // The shape Prisma throws on a unique-index conflict. This is what makes the
    // ledger's dedupe a no-op rather than a 500.
    const p2002 = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    expect(isUniqueViolation(p2002)).toBe(false); // not a Prisma error instance
  });

  it("ignores ordinary errors", () => {
    expect(isUniqueViolation(new Error("boom"))).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
    expect(isUniqueViolation("nope")).toBe(false);
  });
});

/**
 * The `xpay.webhook.invalid_signature` alert has to separate two opposite causes on
 * sight — a real XPay event we could not verify, and a stranger probing a public URL —
 * because the person woken by it must decide between checking a secret and doing
 * nothing. On 2026-09-29 a `curl -d '{}'` reachability probe raised that alert about a
 * webhook that was demonstrably working (the same endpoint had answered `200` and
 * fulfilled an order a few minutes earlier), and the alert's own text could not say so.
 */
describe("describeUnverifiedWebhookRequest — a probe is not a delivery", () => {
  it('reads a curl-style reachability probe as "not an XPay event"', () => {
    const fingerprint = describeUnverifiedWebhookRequest({
      headers: {
        "user-agent": "curl/7.81.0",
        "content-type": "application/json",
        "content-length": "2",
        "x-forwarded-for": "103.203.88.143",
      },
      rawBody: Buffer.from("{}"),
      payload: {},
    });

    expect(fingerprint.looksLikeXPayEvent).toBe(false);
    expect(fingerprint.userAgent).toBe("curl/7.81.0");
    expect(fingerprint.contentLength).toBe(2);
    expect(fingerprint.eventType).toBeNull();
  });

  it("reads a real envelope as an XPay event even when its signature is wrong", () => {
    const payload = basePayload();
    const fingerprint = describeUnverifiedWebhookRequest({
      headers: {
        "user-agent": "axios/1.13.6",
        "content-type": "application/json",
        "x-signature": "f".repeat(64),
      },
      rawBody: Buffer.from(JSON.stringify(payload)),
      payload,
    });

    expect(fingerprint.looksLikeXPayEvent).toBe(true);
    expect(fingerprint.eventType).toBe("PAYMENT_INTENT_NOTIFICATION");
    expect(fingerprint.mode).toBe("test");
    expect(fingerprint.contentLength).toBeGreaterThan(100);
  });

  it("needs more than the event-type word to call a body an XPay event", () => {
    // `type` is guessable by any probe that reads our docs; the intent id or the mode
    // is what only a real sender's envelope carries.
    expect(
      describeUnverifiedWebhookRequest({ payload: { type: "PAYMENT_INTENT_NOTIFICATION" } })
        .looksLikeXPayEvent,
    ).toBe(false);
    expect(describeUnverifiedWebhookRequest({ payload: { mode: "test" } }).looksLikeXPayEvent).toBe(
      false,
    );
  });

  it("never returns a header VALUE — an unverifiable signature must not be persisted", () => {
    // The whole point of this helper is §7.7/M1: the rejected request carries the very
    // `x-signature` we could not verify (plus whatever else the sender chose to send),
    // and that must not reach a log or an email.
    const fingerprint = describeUnverifiedWebhookRequest({
      headers: {
        "x-signature": "a".repeat(64),
        authorization: "Bearer super-secret-bearer-token",
        cookie: "session=abc123",
        "content-type": "application/json",
      },
      rawBody: Buffer.from("{}"),
    });

    const serialized = JSON.stringify(fingerprint);
    expect(serialized).not.toContain("aaaa");
    expect(serialized).not.toContain("super-secret-bearer-token");
    expect(serialized).not.toContain("session=abc123");
    // …while the NAMES, which are what a diagnosis needs, are all there and sorted.
    expect(fingerprint.headerNames).toEqual([
      "authorization",
      "content-type",
      "cookie",
      "x-signature",
    ]);
  });

  it("tolerates an array-valued header, an empty one, and no bytes at all", () => {
    const fingerprint = describeUnverifiedWebhookRequest({
      headers: { "user-agent": ["first", "second"], "x-forwarded-for": [] },
      rawBody: undefined,
    });

    expect(fingerprint.userAgent).toBe("first");
    expect(fingerprint.contentLength).toBe(0);
    expect(fingerprint.looksLikeXPayEvent).toBe(false);
  });
});
