/**
 * Request signing between the Next.js storefront and this API (spec 051, adapted from the eventplanner design).
 *
 * The storefront calls the API from the server only (server actions). Each call carries an HMAC-SHA256 signature
 * made with `INTERNAL_API_HMAC_SECRET`, so:
 *  - a caller without the secret (a scraper, a script, a third party) is refused;
 *  - the visitor's IP and user agent, which only the storefront can see, travel inside the signature and can be
 *    trusted by the API (per-visitor rate limits, abuse logs). A visitor cannot forge them, because they do not
 *    hold the secret.
 *
 * Callers and the two signature shapes:
 *  - `visitor`:     the storefront acting for a person. Timestamped (60 s window); sends the visitor's IP and user
 *                   agent, both signed.
 *  - `service:web`, static: a public catalogue read (SERVICE_GET_PREFIXES, GET only). It has **no timestamp**, so the
 *                   same URL always gets the same signature. That is required, not a shortcut: Next.js puts every
 *                   request header into its fetch cache key, so a timestamp would make every cached catalogue read a
 *                   miss (more backend calls, and a database that never sleeps). What a leaked static signature can
 *                   do is read that one public URL, which anyone can already see on the storefront. Rotating the
 *                   secret revokes it.
 *  - `service:web`, timestamped: the storefront with no visitor to name (a token refresh made where request headers
 *                   are not available). Accepted only for the routes in SERVICE_TIMESTAMPED_POSTS.
 *
 * The canonical string is shared with the storefront signer (ibd-frontend/lib/internal-signing.ts) and both pass the
 * vectors in tests/fixtures/internal-signing-vectors.json. Change them together.
 *
 * Not covered by the signature: the body of a multipart upload (receipt and image uploads). The API reads those
 * after the signature check, so the signer hashes an empty body for them. The method, path, caller, IP and time are
 * still signed, which bounds a replay to the same request within 60 seconds.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { BlockList, isIP } from "node:net";

export const SIGNATURE_HEADER = "x-internal-signature";
export const TIMESTAMP_HEADER = "x-internal-timestamp";
export const CALLER_HEADER = "x-internal-caller";
// All under x-internal-*: a hosting proxy may add or overwrite generic names such as X-Request-ID, which would break
// the signature.
export const CLIENT_IP_HEADER = "x-internal-client-ip";
export const CLIENT_UA_HEADER = "x-internal-client-ua";
export const REQUEST_ID_HEADER = "x-internal-request-id";

export const VISITOR_CALLER = "visitor";
export const SERVICE_CALLER = "service:web";

/** A signature is accepted when its timestamp is at most this many seconds from the server's clock, either way. */
export const SIGNATURE_MAX_AGE_SEC = 60;

/** Longest user agent that is signed and kept. The signer cuts to the same length before signing. */
export const MAX_USER_AGENT_LENGTH = 256;

const TIMESTAMP = /^\d{1,12}$/;
const SIGNATURE = /^[0-9a-f]{64}$/;

export interface CanonicalInput {
  /** Unix time in seconds, as a decimal string; empty for a static service read. */
  timestamp: string;
  method: string;
  /** The path from the origin root with the query string exactly as sent, e.g. `/api/v1/products?page=1`. */
  pathWithQuery: string;
  /** `X-Internal-Caller` as sent. */
  caller: string;
  /** `X-Internal-Client-IP` as sent; empty for a service call. */
  clientIp: string;
  /** `X-Internal-Client-UA` as sent (cut to MAX_USER_AGENT_LENGTH first); empty for a service call. */
  userAgent: string;
  /** `X-Internal-Request-ID` as sent; may be empty. */
  requestId: string;
  /** The JSON body bytes exactly as sent; empty when there is no body or the body is multipart. */
  body: Buffer | string;
}

export interface VerifyInput extends CanonicalInput {
  signature: string;
}

export type VerifyResult = "ok" | "bad_signature" | "stale";

/**
 * The eight fields joined by newlines: timestamp, METHOD, path and query, caller, client IP, user agent, request ID
 * and the hex SHA-256 of the body. The separator keeps one field from running into the next (without it, `?page=1`
 * from IP `1.2.3.4` and `?page=` from IP `11.2.3.4` would sign the same string).
 */
export function canonicalString({
  timestamp,
  method,
  pathWithQuery,
  caller,
  clientIp,
  userAgent,
  requestId,
  body,
}: CanonicalInput): string {
  const bodyHash = createHash("sha256").update(body).digest("hex");
  return [
    timestamp,
    method.toUpperCase(),
    pathWithQuery,
    caller,
    clientIp,
    userAgent,
    requestId,
    bodyHash,
  ].join("\n");
}

/** Lowercase hex HMAC-SHA256 of the canonical string. */
export function sign(secret: string, canonical: string): string {
  return createHmac("sha256", secret).update(canonical).digest("hex");
}

/**
 * Checks a signature against every accepted secret (the current one and, during a rotation, the previous one), in
 * constant time per comparison. A timestamp more than 60 seconds from `nowSec` is stale.
 */
export function verifySignature(
  input: VerifyInput,
  secrets: readonly string[],
  nowSec: number,
): VerifyResult {
  if (!TIMESTAMP.test(input.timestamp) || !SIGNATURE.test(input.signature)) return "bad_signature";
  if (Math.abs(nowSec - Number(input.timestamp)) > SIGNATURE_MAX_AGE_SEC) return "stale";

  return matchesAnySecret(input, secrets) ? "ok" : "bad_signature";
}

/**
 * Checks the static signature of a public catalogue read: method, path with query and caller only. A timestamped
 * signature can never pass here and a static one can never pass {@link verifySignature}, because the first field
 * is empty in one and digits in the other.
 */
export function verifyStaticSignature(
  request: { method: string; pathWithQuery: string; caller: string; signature: string },
  secrets: readonly string[],
): boolean {
  if (!SIGNATURE.test(request.signature)) return false;
  return matchesAnySecret(
    { ...request, timestamp: "", clientIp: "", userAgent: "", requestId: "", body: "" },
    secrets,
  );
}

function matchesAnySecret(input: VerifyInput, secrets: readonly string[]): boolean {
  const given = Buffer.from(input.signature, "hex");
  const canonical = canonicalString(input);
  return secrets.some((secret) =>
    timingSafeEqual(Buffer.from(sign(secret, canonical), "hex"), given),
  );
}

// ── Client IPs ───────────────────────────────────────────────────────────────

/** Ranges that are never a visitor on the public internet. */
const NON_PUBLIC = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  NON_PUBLIC.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  NON_PUBLIC.addSubnet(net, prefix, "ipv6");
}

/** The address in canonical form, or null when it is not an IP address. IPv4-mapped IPv6 becomes plain IPv4. */
export function normalizeIp(value: string | undefined | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(trimmed);
  const candidate = mapped?.[1] ?? trimmed;
  return isIP(candidate) === 0 ? null : candidate.toLowerCase();
}

/** True when the address can belong to a visitor on the public internet. */
export function isPublicIp(ip: string): boolean {
  const type = isIP(ip);
  if (type === 0) return false;
  return !NON_PUBLIC.check(ip, type === 4 ? "ipv4" : "ipv6");
}

// ── IP hashing ───────────────────────────────────────────────────────────────

let fallbackSecret: string | undefined;

/**
 * A keyed hash of an IP address, for logs and abuse records, so a raw address is never written down. Keyed with
 * `IP_HASH_SECRET`; the same IP gives the same hash for as long as the secret does, so repeat visitors can still be
 * correlated. Without a secret (a development machine), a per-process random key is used: hashes stay consistent
 * within one run and mean nothing outside it.
 */
export function hashIp(ip: string, secret: string | undefined): string {
  const key = secret ?? (fallbackSecret ??= randomBytes(32).toString("hex"));
  return createHmac("sha256", key).update(ip).digest("hex").slice(0, 32);
}
