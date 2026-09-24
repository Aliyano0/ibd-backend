/**
 * Request-payload redaction for logs (Spec 041 §7.7 / findings M1, B4).
 *
 * `utils/logger.ts` already scrubs credential-shaped keys globally, via
 * `/(auth|secret|password|passwd|token|cookie|credential|api_?key|signature|
 * database_url|direct_url|dsn)/i`. That layer stays the backstop, but it does
 * not cover the two things this module exists for:
 *
 *   1. **Customer PII.** An email address or phone number is not a "secret" to a
 *      regex, but it is personal data. The error middleware used to log
 *      `req.body` verbatim, writing guest-checkout details into the log files —
 *      and the PaymentIntent payload carries `name`, `email` and `phone` **by
 *      design** (§2.3 / B4), so the exposure would have grown with this feature.
 *   2. **`encryptionKey`.** A camelCase `…Key` does not match the `api_?key`
 *      rule, and it is a per-PaymentIntent credential.
 *
 * Deliberately kept separate from the logger: the logger is a general safety net
 * for *any* log call, whereas this is the explicit, reviewable projection applied
 * at the request boundary. Two independent layers mean a fault in one still
 * leaves the other intact.
 */

/** Replacement marker; exported so tests and call sites share one constant. */
export const REDACTED = '[REDACTED]';

/**
 * Keys whose *values* must never be logged.
 *
 * Compared case-insensitively after stripping non-alphanumerics, so
 * `csrf_token`, `csrfToken`, `CSRF-TOKEN` and `x-csrf-token` all collapse onto a
 * single entry.
 */
const REDACT_KEYS: ReadonlySet<string> = new Set([
  // Credentials, tokens and signatures
  'password',
  'currentpassword',
  'newpassword',
  'confirmpassword',
  'token',
  'accesstoken',
  'refreshtoken',
  'csrftoken',
  'receipttoken',
  'xapikey',
  'xapisecret',
  'authorization',
  'cookie',
  'signature',
  'csrfsignature',
  'secret',
  'clientsecret',
  'hmacsecret',
  'encryptionkey',
  // Customer PII (§7.7)
  'email',
  'guestemail',
  'phone',
  'guestphone',
  // Card data — we should never receive it, but never log it if we somehow do
  'cardnumber',
  'cvv',
  'cvc',
  'expirymonth',
  'expiryyear',
  'securitycode',
]);

/**
 * Substring rules for names the exact list cannot enumerate — `X-XSRF-SIGNATURE`,
 * `guest_email_2`, a future `x-api-key` header, `cardNumberLast4`.
 *
 * Matched against the normalised key. Deliberately broad: over-redacting a
 * harmless field costs a debugger one lookup, while under-redacting writes a
 * credential or a customer's email address to disk. `utils/logger.ts` uses the
 * same strategy for credentials; the entries here add the PII and card-data
 * families it does not cover.
 */
const REDACT_PATTERNS: ReadonlyArray<RegExp> = [
  /password/,
  /passwd/,
  /secret/,
  /signature/,
  /token/,
  /apikey/,
  /credential/,
  /authorization/,
  /cookie/,
  /email/,
  /phone/,
  /cardnumber/,
  /cvv|cvc/,
];

/** Depth and size caps so a malformed or hostile body cannot flood the logs. */
const MAX_DEPTH = 5;
const MAX_ARRAY_ITEMS = 20;
const MAX_STRING_LENGTH = 300;

/** `csrf_token` / `csrfToken` / `CSRF-TOKEN` → `csrftoken` */
export const normalizeLogKey = (key: string): string =>
  key.replace(/[^a-z0-9]/gi, '').toLowerCase();

/** True when the key's value must be replaced before logging (exact list or pattern). */
export const isSensitiveLogKey = (key: string): boolean => {
  const normalized = normalizeLogKey(key);
  return REDACT_KEYS.has(normalized) || REDACT_PATTERNS.some((pattern) => pattern.test(normalized));
};

const truncate = (value: string): string =>
  value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}…[truncated]` : value;

/**
 * Returns a structurally identical, log-safe copy of `value`.
 *
 * Any key matching {@link isSensitiveLogKey} has its value replaced with
 * {@link REDACTED}; nested objects, arrays, `Date`s and `Buffer`s are handled so
 * a payload can be logged wholesale without a call site having to remember which
 * fields are dangerous.
 */
export const redactForLogs = (
  value: unknown,
  depth = 0,
  seen = new WeakSet<object>(),
): unknown => {
  if (depth > MAX_DEPTH) return '[Truncated]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return truncate(value);
  if (typeof value !== 'object') return value;

  // Buffers (raw bodies, uploaded receipts) must never be serialised wholesale.
  if (Buffer.isBuffer(value)) return `[Buffer ${value.length} bytes]`;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    return { name: value.name, message: truncate(value.message) };
  }

  if (seen.has(value)) return '[Circular]';
  seen.add(value);

  if (Array.isArray(value)) {
    const items = value
      .slice(0, MAX_ARRAY_ITEMS)
      .map((item) => redactForLogs(item, depth + 1, seen));
    if (value.length > MAX_ARRAY_ITEMS) {
      items.push(`[…${value.length - MAX_ARRAY_ITEMS} more]`);
    }
    return items;
  }

  const out: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    out[key] = isSensitiveLogKey(key) ? REDACTED : redactForLogs(nested, depth + 1, seen);
  }
  return out;
};
