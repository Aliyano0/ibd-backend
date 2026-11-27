/**
 * Log-redaction unit tests (Spec 041 §7.7 / findings M1, B4).
 *
 * These lock in the *request-boundary* projection used by the error middleware.
 * `utils/logger.ts` has its own global credential scrub with separate coverage —
 * the point of this suite is that a payload can be logged wholesale without the
 * call site having to remember which fields are dangerous.
 */

import {
  REDACTED,
  isSensitiveLogKey,
  normalizeLogKey,
  redactForLogs,
} from "@utils/log-redaction.js";

describe("log-redaction (spec 041 M1 / §7.7)", () => {
  describe("isSensitiveLogKey", () => {
    it("flags every key named in the §7.7 redaction list", () => {
      const listed = [
        "password",
        "csrfToken",
        "csrfSignature",
        "receiptToken",
        "guestEmail",
        "guestPhone",
        "clientSecret",
        "encryptionKey",
      ];

      for (const key of listed) {
        expect(isSensitiveLogKey(key)).toBe(true);
      }
    });

    it("normalises case, separators and header prefixes", () => {
      expect(normalizeLogKey("X-XSRF-SIGNATURE")).toBe("xxsrfsignature");
      expect(isSensitiveLogKey("CSRF-TOKEN")).toBe(true);
      expect(isSensitiveLogKey("x-api-key")).toBe(true);
      expect(isSensitiveLogKey("X-XSRF-SIGNATURE")).toBe(true);
      expect(isSensitiveLogKey("Authorization")).toBe(true);
      expect(isSensitiveLogKey("Cookie")).toBe(true);
    });

    it("catches derived names via patterns (guest_email_2, cardNumberLast4)", () => {
      expect(isSensitiveLogKey("guest_email_2")).toBe(true);
      expect(isSensitiveLogKey("cardNumberLast4")).toBe(true);
      expect(isSensitiveLogKey("encryptionKey")).toBe(true);
    });

    it("leaves ordinary checkout fields alone", () => {
      for (const key of ["orderId", "paymentMethod", "amount", "quantity", "city"]) {
        expect(isSensitiveLogKey(key)).toBe(false);
      }
    });
  });

  describe("redactForLogs", () => {
    it("masks credentials and PII while preserving the rest of the shape", () => {
      const body = {
        orderId: "ord_123",
        paymentMethod: "XPAY_ONLINE",
        amount: 1649,
        guestEmail: "buyer@example.com",
        guestPhone: "+923001234567",
        csrfToken: "abc123",
        clientSecret: "pi_secret_xyz",
        encryptionKey: "enc_key_xyz",
        password: "hunter2",
      };

      const result = redactForLogs(body) as Record<string, unknown>;

      // Preserved for debugging
      expect(result.orderId).toBe("ord_123");
      expect(result.paymentMethod).toBe("XPAY_ONLINE");
      expect(result.amount).toBe(1649);

      // Masked
      expect(result.guestEmail).toBe(REDACTED);
      expect(result.guestPhone).toBe(REDACTED);
      expect(result.csrfToken).toBe(REDACTED);
      expect(result.clientSecret).toBe(REDACTED);
      expect(result.encryptionKey).toBe(REDACTED);
      expect(result.password).toBe(REDACTED);
    });

    it("recurses into nested objects without leaking the sensitive leaf", () => {
      const payload = {
        customer: { name: "Ali", email: "ali@example.com" },
        metadata: { order_reference: "IBD-1001" },
      };

      const result = redactForLogs(payload) as Record<string, Record<string, unknown>>;

      expect(result.customer.email).toBe(REDACTED);
      expect(result.customer.name).toBe("Ali");
      expect(result.metadata.order_reference).toBe("IBD-1001");
    });

    it("handles arrays, Dates and Buffers safely", () => {
      const result = redactForLogs({
        items: [
          { sku: "B1", price: 500 },
          { sku: "B2", price: 600 },
        ],
        createdAt: new Date("2026-09-24T10:00:00.000Z"),
        rawBody: Buffer.from('{"hello":"world"}'),
      }) as Record<string, unknown>;

      expect(result.items).toEqual([
        { sku: "B1", price: 500 },
        { sku: "B2", price: 600 },
      ]);
      expect(result.createdAt).toBe("2026-09-24T10:00:00.000Z");
      expect(result.rawBody).toBe("[Buffer 17 bytes]");
    });

    it("never throws on circular structures or exotic values", () => {
      const circular: Record<string, unknown> = { orderId: "ord_1" };
      circular.self = circular;

      expect(() => redactForLogs(circular)).not.toThrow();
      const result = redactForLogs(circular) as Record<string, unknown>;
      expect(result.self).toBe("[Circular]");

      expect(redactForLogs(undefined)).toBeUndefined();
      expect(redactForLogs(null)).toBeNull();
      expect(redactForLogs(42)).toBe(42);
    });

    it("caps depth and string length so a hostile body cannot flood the logs", () => {
      const long = "x".repeat(1000);
      const result = redactForLogs({ note: long }) as Record<string, unknown>;

      expect(String(result.note)).toContain("[truncated]");
      expect(String(result.note).length).toBeLessThan(long.length);

      // Build a structure deeper than the cap
      let deep: Record<string, unknown> = { value: "bottom" };
      for (let i = 0; i < 10; i += 1) deep = { nested: deep };

      expect(JSON.stringify(redactForLogs(deep))).toContain("[Truncated]");
    });

    it("summarises Errors instead of serialising their internals", () => {
      const result = redactForLogs({ error: new Error("boom") }) as Record<string, unknown>;

      expect(result.error).toEqual({ name: "Error", message: "boom" });
    });
  });
});
