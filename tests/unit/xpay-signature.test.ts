/**
 * XPay signature tests (spec 041 §2.2, §2.5, §6.2 — findings B3, M3).
 *
 * The signature is the one place where a silent mistake is catastrophic in both
 * directions: a wrong outbound signature breaks every payment (as 401s that look
 * like a credentials problem), and a wrong inbound check either rejects every
 * webhook or accepts forged ones.
 */

import crypto from "node:crypto";
import {
  signXPayPayload,
  timingSafeCompareHex,
  verifyXPayWebhookSignature,
} from "@services/xpay-signature.service.js";

const API_SECRET = "test-api-signature-secret";
const WEBHOOK_SECRET = "test-webhook-hmac-secret";

/** Reference implementation, written straight from the documented recipe. */
const referenceHmac = (body: string, secret: string): string =>
  crypto.createHmac("sha256", secret).update(body).digest("hex");

describe("xpay-signature.service (spec 041 §6.2)", () => {
  describe("signXPayPayload (outbound)", () => {
    it("matches the documented HMAC-SHA256 hex recipe", () => {
      const body = JSON.stringify({ amount: 500, currency: "PKR", payment_method_types: "card" });

      expect(signXPayPayload(body, API_SECRET)).toBe(referenceHmac(body, API_SECRET));
      expect(signXPayPayload(body, API_SECRET)).toMatch(/^[a-f0-9]{64}$/);
    });

    it("is stable for identical bytes and different for any byte change", () => {
      const body = '{"amount":500}';

      expect(signXPayPayload(body, API_SECRET)).toBe(signXPayPayload(body, API_SECRET));
      expect(signXPayPayload(body, API_SECRET)).not.toBe(
        signXPayPayload('{"amount":501}', API_SECRET),
      );
    });

    it("signs the exact serialized bytes — whitespace changes the signature", () => {
      // This is exactly why the client serializes once and sends that same
      // string: the pretty-printed and compact forms of the same object differ.
      const compact = '{"amount":500,"currency":"PKR"}';
      const spaced = '{"amount":500, "currency":"PKR"}';

      expect(JSON.stringify(JSON.parse(compact))).toBe(JSON.stringify(JSON.parse(spaced)));
      expect(signXPayPayload(compact, API_SECRET)).not.toBe(signXPayPayload(spaced, API_SECRET));
    });

    it("uses the API signature secret as the key, not the API key", () => {
      const body = '{"amount":500}';
      expect(signXPayPayload(body, API_SECRET)).not.toBe(
        signXPayPayload(body, "xpay_sk_test_not_the_hmac_key"),
      );
    });
  });

  describe("timingSafeCompareHex (M3 length guard)", () => {
    it("returns true for identical digests", () => {
      const digest = referenceHmac("x", API_SECRET);
      expect(timingSafeCompareHex(digest, digest)).toBe(true);
    });

    it("returns false — never throws — on a length mismatch", () => {
      const digest = referenceHmac("x", API_SECRET);
      const cases = ["", "abc", digest.slice(0, 63), `${digest}0`];

      for (const candidate of cases) {
        expect(() => timingSafeCompareHex(candidate, digest)).not.toThrow();
        expect(timingSafeCompareHex(candidate, digest)).toBe(false);
      }
    });
  });

  describe("verifyXPayWebhookSignature (inbound)", () => {
    const payload = {
      type: "PAYMENT_INTENT_NOTIFICATION",
      payment_intent_id: "xpay_pi_example",
      amount: 500,
      currency: "PKR",
      status: "succeeded",
      mode: "test",
    };
    const reserialized = JSON.stringify(payload);
    const rawBody = Buffer.from(reserialized, "utf8");
    const goodHeader = (): string => referenceHmac(reserialized, WEBHOOK_SECRET);

    it("accepts the documented scheme — HMAC over JSON.stringify(payload)", () => {
      expect(verifyXPayWebhookSignature(rawBody, goodHeader(), payload, WEBHOOK_SECRET)).toBe(true);
    });

    it("accepts a raw-body signature when the payload was reformatted in transit", () => {
      // The provider signs its own bytes and we receive them verbatim: the
      // raw-body candidate covers this, the re-serialized one would not.
      const providerBytes = JSON.stringify(payload, null, 2);
      const header = referenceHmac(providerBytes, WEBHOOK_SECRET);

      expect(
        verifyXPayWebhookSignature(
          Buffer.from(providerBytes, "utf8"),
          header,
          payload,
          WEBHOOK_SECRET,
        ),
      ).toBe(true);
    });

    it("accepts an uppercase signature (B3)", () => {
      const header = goodHeader().toUpperCase();
      expect(verifyXPayWebhookSignature(rawBody, header, payload, WEBHOOK_SECRET)).toBe(true);
    });

    it("tolerates surrounding whitespace on the header", () => {
      const header = `  ${goodHeader()}  `;
      expect(verifyXPayWebhookSignature(rawBody, header, payload, WEBHOOK_SECRET)).toBe(true);
    });

    it("rejects a tampered body", () => {
      const tampered = { ...payload, amount: 50_000 };

      expect(
        verifyXPayWebhookSignature(
          Buffer.from(JSON.stringify(tampered), "utf8"),
          goodHeader(),
          tampered,
          WEBHOOK_SECRET,
        ),
      ).toBe(false);
    });

    it("rejects the wrong secret", () => {
      const header = referenceHmac(reserialized, "attacker-secret");
      expect(verifyXPayWebhookSignature(rawBody, header, payload, WEBHOOK_SECRET)).toBe(false);
    });

    it("fails closed when the header or the secret is missing", () => {
      expect(verifyXPayWebhookSignature(rawBody, undefined, payload, WEBHOOK_SECRET)).toBe(false);
      expect(verifyXPayWebhookSignature(rawBody, "", payload, WEBHOOK_SECRET)).toBe(false);
      expect(verifyXPayWebhookSignature(rawBody, goodHeader(), payload, "")).toBe(false);
    });

    it("returns false — never throws — on a wrong-length signature", () => {
      expect(() =>
        verifyXPayWebhookSignature(rawBody, "deadbeef", payload, WEBHOOK_SECRET),
      ).not.toThrow();
      expect(verifyXPayWebhookSignature(rawBody, "deadbeef", payload, WEBHOOK_SECRET)).toBe(false);
    });

    it("still verifies when rawBody is unavailable (re-serialization fallback)", () => {
      expect(verifyXPayWebhookSignature(undefined, goodHeader(), payload, WEBHOOK_SECRET)).toBe(
        true,
      );
    });

    it("fails closed when neither raw bytes nor a payload are available", () => {
      expect(verifyXPayWebhookSignature(undefined, goodHeader(), undefined, WEBHOOK_SECRET)).toBe(
        false,
      );
    });
  });
});
