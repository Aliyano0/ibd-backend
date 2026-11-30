/**
 * Spec 053 §5 — the parts of idempotency that need no database: key validation
 * and scope derivation. The claim/replay rules live in
 * `tests/integration/order-idempotency.db.test.ts`, which needs a real Postgres
 * because a unique constraint is what makes the claim safe.
 */
import { describe, it, expect } from "@jest/globals";
import { assertIdempotencyKey, idempotencyScope } from "@services/idempotency.service.js";

describe("idempotency key validation", () => {
  it("accepts a UUID and normalises it to lower case", () => {
    const key = "3F2504E0-4F89-41D3-9A0C-0305E82C3301";
    expect(assertIdempotencyKey(key)).toBe(key.toLowerCase());
  });

  it("trims surrounding whitespace before validating", () => {
    expect(assertIdempotencyKey("  3f2504e0-4f89-41d3-9a0c-0305e82c3301  ")).toBe(
      "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
    );
  });

  it.each(["", "not-a-uuid", "3f2504e0-4f89-41d3-9a0c", "3f2504e04f8941d39a0c0305e82c3301"])(
    "rejects %p with a 422 validation error",
    (key) => {
      expect(() => assertIdempotencyKey(key)).toThrow(
        expect.objectContaining({ statusCode: 422, code: "VALIDATION_ERROR" }),
      );
    },
  );
});

describe("idempotency scope", () => {
  it("scopes a signed-in customer by user id", () => {
    expect(idempotencyScope("user_123")).toBe("user:user_123");
  });

  it("hashes a guest email so the table holds no addresses", () => {
    const scope = idempotencyScope(undefined, "Buyer@Example.com");
    expect(scope).toMatch(/^email:[0-9a-f]{64}$/);
    expect(scope).not.toContain("buyer");
  });

  it("gives the same guest the same scope regardless of case and spaces", () => {
    expect(idempotencyScope(undefined, " Buyer@Example.com ")).toBe(
      idempotencyScope(undefined, "buyer@example.com"),
    );
  });

  it("gives different guests different scopes", () => {
    expect(idempotencyScope(undefined, "a@example.com")).not.toBe(
      idempotencyScope(undefined, "b@example.com"),
    );
  });

  it("prefers the user id when both are present", () => {
    expect(idempotencyScope("user_123", "buyer@example.com")).toBe("user:user_123");
  });
});
