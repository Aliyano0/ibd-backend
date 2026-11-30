/**
 * Spec 053 §7: receipt tokens have their own secret, with JWT_SECRET as the
 * fallback so existing tokens and the deploy stay compatible.
 */
import { describe, it, expect, jest, afterEach } from "@jest/globals";

const originalReceiptSecret = process.env.RECEIPT_TOKEN_SECRET;

afterEach(() => {
  if (originalReceiptSecret === undefined) delete process.env.RECEIPT_TOKEN_SECRET;
  else process.env.RECEIPT_TOKEN_SECRET = originalReceiptSecret;
  jest.resetModules();
});

describe("spec 053 §7 — RECEIPT_TOKEN_SECRET", () => {
  it("signs and verifies with RECEIPT_TOKEN_SECRET when it is set", async () => {
    process.env.RECEIPT_TOKEN_SECRET = "receipt-only-secret-for-tests-0123456789";
    jest.resetModules();
    const { signReceiptToken, verifyReceiptToken } =
      await import("@services/receipt-token.service.js");
    const token = signReceiptToken("uploads/photo.png");
    expect(verifyReceiptToken(token)).toBe("uploads/photo.png");
  });

  it("a token signed with JWT_SECRET alone is rejected once the dedicated secret is set", async () => {
    process.env.RECEIPT_TOKEN_SECRET = "receipt-only-secret-for-tests-0123456789";
    jest.resetModules();
    const crypto = await import("crypto");
    const publicId = "uploads/other.png";
    const signature = crypto
      .createHmac("sha256", process.env.JWT_SECRET as string)
      .update(publicId)
      .digest("base64url");

    const { verifyReceiptToken } = await import("@services/receipt-token.service.js");
    expect(() => verifyReceiptToken(`${publicId}.${signature}`)).toThrow(/invalid or expired/i);
  });

  it("falls back to JWT_SECRET when no dedicated secret is configured", async () => {
    delete process.env.RECEIPT_TOKEN_SECRET;
    jest.resetModules();
    const crypto = await import("crypto");
    const { signReceiptToken, verifyReceiptToken } =
      await import("@services/receipt-token.service.js");
    const publicId = "uploads/fallback.png";
    const token = signReceiptToken(publicId);
    const jwtSignature = crypto
      .createHmac("sha256", process.env.JWT_SECRET as string)
      .update(publicId)
      .digest("base64url");
    expect(token).toBe(`${publicId}.${jwtSignature}`);
    expect(verifyReceiptToken(token)).toBe(publicId);
  });
});
