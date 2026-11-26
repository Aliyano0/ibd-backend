/**
 * XPay client tests (spec 041 §6.1, §12.1 — findings A3, G1).
 *
 * The A3 guard is the reason this file exists: axios attaches the entire request
 * to its errors, so `error.config.headers` carries `x-api-key` **and**
 * `x-signature`, and `error.request` carries the signed body (which contains the
 * customer's name, email and phone). A bare `logger.error(error)` would persist
 * our signing credentials in plaintext into Winston's log files.
 *
 * These tests assert the guard holds *and* that the leak is real without it.
 */

import { jest } from "@jest/globals";

// Silence real logging; the suite deliberately drives error paths.
jest.mock("@utils/logger.js");

import { mapProviderFailure, xpaySanitizeError } from "@services/xpay.client.js";
import { CircuitOpenError } from "@utils/circuit-breaker.js";
import { ERROR_CODES } from "@utils/constants.js";
import { PaymentGatewayUnavailableError, PaymentProviderError } from "@utils/payment-errors.js";
import type { XPayRequestContext } from "@services/xpay.client.js";

const API_KEY = "xpay_sk_test_SUPER_SECRET_KEY_VALUE";
const SIGNATURE = "a".repeat(64);
const SIGNED_BODY =
  '{"amount":500,"customer":{"name":"Ayesha Khan","email":"buyer@example.com","phone":"+923001234567"}}';

const context: XPayRequestContext = {
  path: "/public/v1/payment/intent",
  operation: "create_intent",
  orderId: "ord_1",
};

/** Shapes an axios error the way axios actually builds one. */
const axiosLikeError = (status: number, data: Record<string, unknown>, code?: string): Error => {
  const config = {
    method: "post",
    headers: { "x-api-key": API_KEY, "x-signature": SIGNATURE, "x-account-id": "acc_1" },
    data: SIGNED_BODY,
  };

  return Object.assign(new Error(`Request failed with status code ${status}`), {
    name: "AxiosError",
    isAxiosError: true,
    ...(code === undefined ? {} : { code }),
    config,
    request: { _body: SIGNED_BODY },
    response: { status, data, config },
  });
};

describe("xpay.client (spec 041 §6.1, §12.1)", () => {
  describe("A3 — credential leak guard", () => {
    const error = axiosLikeError(401, {
      success: false,
      responseStatus: "INVALID_SIGNATURE",
      message: "Invalid signature",
    });

    it("proves the raw error WOULD leak credentials and PII", () => {
      // Demonstrates exactly what the guard defends against. If this assertion
      // ever stops holding, the axios contract changed — re-check the guard.
      const raw = JSON.stringify({ ...(error as unknown as Record<string, unknown>) });

      expect(raw).toContain(API_KEY);
      expect(raw).toContain(SIGNATURE);
      expect(raw).toContain("buyer@example.com");
    });

    it("xpaySanitizeError strips the API key, signature, body and PII", () => {
      const serialized = JSON.stringify(xpaySanitizeError(error));

      expect(serialized).not.toContain(API_KEY);
      expect(serialized).not.toContain(SIGNATURE);
      expect(serialized).not.toContain("buyer@example.com");
      expect(serialized).not.toContain("+923001234567");
      expect(serialized).not.toContain(SIGNED_BODY);
    });

    it("keeps the diagnostics that make a failure actionable", () => {
      const safe = xpaySanitizeError(error);

      expect(safe.status).toBe(401);
      expect(safe.xpayStatus).toBe("INVALID_SIGNATURE");
      expect(safe.xpayMessage).toBe("Invalid signature");
      expect(safe.name).toBe("AxiosError");
    });

    it("the mapped error carries no credential, signature or PII either", () => {
      const mapped = mapProviderFailure(error, context);
      const serialized = JSON.stringify({
        message: mapped.message,
        details: (mapped as PaymentProviderError).details,
      });

      expect(serialized).not.toContain(API_KEY);
      expect(serialized).not.toContain(SIGNATURE);
      expect(serialized).not.toContain("buyer@example.com");
    });
  });

  describe("G1 — provider failure mapping", () => {
    const codeOf = (error: Error): string => (error as PaymentProviderError).code;

    const cases: Array<[string, Error, string]> = [
      [
        "401 → INVALID_SIGNATURE when the message mentions the signature",
        axiosLikeError(401, { responseStatus: "INVALID_SIGNATURE", message: "Invalid signature" }),
        ERROR_CODES.INVALID_SIGNATURE,
      ],
      [
        "403 → INVALID_AUTHENTICATION for a credential problem",
        axiosLikeError(403, { responseStatus: "FORBIDDEN", message: "Invalid api key" }),
        ERROR_CODES.INVALID_AUTHENTICATION,
      ],
      [
        "400 → AMOUNT_REJECTED_BY_PROVIDER for an amount rejection",
        axiosLikeError(400, { message: "amount must be a positive integer" }),
        ERROR_CODES.AMOUNT_REJECTED_BY_PROVIDER,
      ],
      [
        "400 → PROVIDER_METHOD_NOT_ENABLED when the method is unavailable",
        axiosLikeError(400, { message: "payment gateway is not enabled" }),
        ERROR_CODES.PROVIDER_METHOD_NOT_ENABLED,
      ],
      [
        "400 → INVALID_REQUEST otherwise (our payload bug)",
        axiosLikeError(400, { message: "validation failed" }),
        ERROR_CODES.INVALID_REQUEST,
      ],
      [
        "404 → INVALID_PAYMENT_INTENT (stale intent)",
        axiosLikeError(404, { message: "not found" }),
        ERROR_CODES.INVALID_PAYMENT_INTENT,
      ],
      [
        "timeout (ECONNABORTED) → PROVIDER_TIMEOUT",
        axiosLikeError(0, {}, "ECONNABORTED"),
        ERROR_CODES.PROVIDER_TIMEOUT,
      ],
      [
        "DNS failure (ENOTFOUND) → NETWORK_ERROR",
        axiosLikeError(0, {}, "ENOTFOUND"),
        ERROR_CODES.NETWORK_ERROR,
      ],
    ];

    it.each(cases)("%s", (_label, error, expectedCode) => {
      expect(codeOf(mapProviderFailure(error, context))).toBe(expectedCode);
    });

    it("a malformed response (no status, no code) → PROVIDER_RESPONSE_MALFORMED", () => {
      const malformed = Object.assign(new Error("unexpected token"), { name: "SyntaxError" });

      expect(codeOf(mapProviderFailure(malformed, context))).toBe(
        ERROR_CODES.PROVIDER_RESPONSE_MALFORMED,
      );
    });

    it("5xx → PaymentGatewayUnavailableError so the caller can degrade", () => {
      const mapped = mapProviderFailure(axiosLikeError(503, { message: "unavailable" }), context);

      expect(mapped).toBeInstanceOf(PaymentGatewayUnavailableError);
      expect(codeOf(mapped)).toBe(ERROR_CODES.PAYMENT_GATEWAY_UNAVAILABLE);
    });

    it("a tripped breaker → PaymentGatewayUnavailableError with a retryAfter hint", () => {
      const mapped = mapProviderFailure(new CircuitOpenError("xpay", 30_000), context);

      expect(mapped).toBeInstanceOf(PaymentGatewayUnavailableError);
      expect(codeOf(mapped)).toBe(ERROR_CODES.PAYMENT_GATEWAY_UNAVAILABLE);
      expect((mapped as PaymentGatewayUnavailableError).details).toMatchObject({
        retryAfter: 30,
      });
    });
  });
});
