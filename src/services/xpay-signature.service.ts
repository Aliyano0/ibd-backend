/**
 * XPay signature service (spec 041 §2.2, §2.5, §6.2).
 *
 * Two directions, two *different* secrets:
 *   · outbound  — sign the body we send, with the **API signature secret**
 *   · inbound   — verify XPay's webhook, with the **Webhook HMAC secret**
 *
 * Both are HMAC-SHA256 hex. Everything here is timing-safe.
 */

import crypto from "node:crypto";
import { XPAY_CONFIG } from "@config/xpay.js";

/**
 * Outbound: sign the exact serialized body we will send.
 *
 * The caller must sign and send the SAME string — XPay's docs list
 * "sign a different serialization than you send" as the top cause of signature
 * failures (401s), and it is invisible in review because both sides "look right".
 */
export const signXPayPayload = (
  serializedBody: string,
  secret: string = XPAY_CONFIG.apiSignatureSecret,
): string => crypto.createHmac("sha256", secret).update(serializedBody).digest("hex");

/**
 * Constant-time comparison of two hex digests.
 *
 * Length is checked **first**: `crypto.timingSafeEqual` throws `RangeError` when
 * the buffers differ in length, which turns a malformed signature into a 500 and
 * leaks the expected length through the different failure mode (audit M3).
 */
export const timingSafeCompareHex = (received: string, expected: string): boolean => {
  const receivedBuf = Buffer.from(received, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");

  return (
    receivedBuf.length === expectedBuf.length && crypto.timingSafeEqual(receivedBuf, expectedBuf)
  );
};

/**
 * Inbound: verify XPay's webhook `x-signature`.
 *
 * The documented recipe is HMAC over `JSON.stringify(payload)` — a
 * *re-serializable* object rather than raw bytes (unlike most providers). We
 * therefore try the raw bytes first and fall back to a re-serialization, so
 * verification holds under the documented scheme today and continues to hold if
 * XPay ever switches to raw-body signing. Costs one buffer reference.
 *
 * Fails closed: a missing header, a missing secret, or an unparseable body all
 * return `false` rather than throwing.
 */
export const verifyXPayWebhookSignature = (
  rawBody: Buffer | undefined,
  header: string | undefined,
  parsedPayload: unknown,
  secret: string = XPAY_CONFIG.webhookHmacSecret,
): boolean => {
  if (!header || !secret) return false;

  const candidates: string[] = [];
  if (rawBody && rawBody.length > 0) candidates.push(rawBody.toString("utf8"));
  if (parsedPayload !== undefined && parsedPayload !== null) {
    candidates.push(JSON.stringify(parsedPayload));
  }
  if (candidates.length === 0) return false;

  // B3: hex is case-insensitive, but nothing guarantees the sender lower-cases it.
  // A case-sensitive compare would reject EVERY webhook — a silent, total
  // fulfilment outage that looks exactly like an attack.
  const received = header.trim().toLowerCase();

  return candidates.some((candidate) =>
    timingSafeCompareHex(received, signXPayPayload(candidate, secret)),
  );
};
