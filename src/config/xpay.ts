/**
 * XPay configuration (spec 041 §11, §7.3).
 *
 * Fail-fast, mirroring `src/config/jwt.ts`: a misconfigured deploy must not serve
 * a checkout that cannot take money. Credentials are resolved **by mode**, so the
 * live cutover is a config change rather than a code change.
 *
 * Two rules this module exists to enforce:
 *
 *  1. **Never fall back to a placeholder.** If XPay is enabled, missing
 *     credentials are a boot error, not a warning — the same class of bug as the
 *     removed CSRF fallback, where a known value in production is worse than a
 *     crash.
 *  2. **Never mix environments.** Stage credentials with the live SDK URL (or
 *     vice versa) is a documented cause of `Invalid credentials`, and it is
 *     exactly the trap our onboarding hit: support supplied the *live* SDK URL
 *     alongside a *stage* account. Catch it at boot, not at 3am.
 */

import logger from "@utils/logger.js";

export type XPayMode = "test" | "live";
// ── Env parsing helpers ──────────────────────────────────────────────────────

const toBool = (raw: string | undefined, fallback: boolean): boolean => {
  if (raw === undefined || raw.trim() === "") return fallback;
  return ["true", "1", "yes", "on"].includes(raw.trim().toLowerCase());
};

const toPositiveInt = (raw: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt((raw ?? "").trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

/** First non-empty value — lets `XPAY_<MODE>_X` fall back to unprefixed `XPAY_X`. */
const firstNonEmpty = (...values: Array<string | undefined>): string | undefined => {
  for (const value of values) {
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return undefined;
};

// ── Mode & credentials ───────────────────────────────────────────────────────

const mode: XPayMode =
  (process.env.XPAY_MODE ?? "").trim().toLowerCase() === "live" ? "live" : "test";
const enabled = toBool(process.env.XPAY_ENABLED, true);

/**
 * Credential prefix for the active mode, tried first; the unprefixed name is the
 * fallback (see `firstNonEmpty`).
 *
 * These were once `XPAY_STAGE_*`, because we onboarded on the stage account. The
 * `STAGE` infix bought nothing: the unprefixed names were already the documented
 * fallback, so live credentials at cutover would have been typed into the *same*
 * variables the stage ones occupy. They are now plain `XPAY_API_*` / `XPAY_API_KEY` /
 * `XPAY_PUBLIC_KEY`, and going live means replacing those values — one obvious edit,
 * no second set of names to keep in sync.
 *
 * `XPAY_LIVE_*` is still honoured first when `XPAY_MODE=live`, so an operator who
 * prefers to keep both environments' credentials side by side still can.
 */
const modePrefix = mode === "live" ? "XPAY_LIVE" : "XPAY_STAGE";

const apiBaseUrl = firstNonEmpty(
  process.env[`${modePrefix}_API_BASE_URL`],
  process.env.XPAY_API_BASE_URL,
);
const apiKey = firstNonEmpty(process.env[`${modePrefix}_API_KEY`], process.env.XPAY_API_KEY);
const publishableKey = firstNonEmpty(
  process.env[`${modePrefix}_PUBLIC_KEY`],
  process.env.XPAY_PUBLIC_KEY,
);
const accountId = firstNonEmpty(
  process.env[`${modePrefix}_ACCOUNT_ID`],
  process.env.XPAY_ACCOUNT_ID,
);

/** Server-only HMAC key used to sign outbound API requests (`x-signature`). */
const apiSignatureSecret = firstNonEmpty(process.env.XPAY_API_SIGNATURE_SECRET);

/**
 * Server-only HMAC key used to verify inbound webhooks — a **separate secret**
 * from the API signature secret, per the XAP configuration screen.
 */
const webhookHmacSecret = firstNonEmpty(
  process.env.XPAY_API_WEBHOOK_SECRET,
  process.env.XPAY_WEBHOOK_HMAC_SECRET,
);

/**
 * SDK artefact, defaulted per mode. The test artefact is genuinely a different
 * file (`xpay-stage.js`), so this is another `Invalid credentials` path. Q2 is
 * still open — if the stage artefact is rejected, set `XPAY_SDK_URL` explicitly
 * rather than changing code.
 */
const sdkUrl =
  firstNonEmpty(process.env.XPAY_SDK_URL) ??
  (mode === "live" ? "https://js.xstak.com/v5/xpay.js" : "https://js.xstak.com/v5/xpay-stage.js");

// ── Environment pairing ──────────────────────────────────────────────────────

/** Log-safe description of the environment. Contains **no secrets**. */
export interface XPayEnvironmentReport {
  mode: XPayMode;
  enabled: boolean;
  baseUrlHost: string | null;
  sdkUrlHost: string | null;
  /** 'test' | 'live' | null when the signal is absent or unrecognisable */
  detectedFromBaseUrl: XPayMode | null;
  detectedFromSdkUrl: XPayMode | null;
  detectedFromPublishableKey: XPayMode | null;
  /** Empty when every detectable signal agrees with XPAY_MODE */
  problems: string[];
}

const hostOf = (url: string | undefined): string | null => {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
};

const detectFromBaseUrl = (url: string | undefined): XPayMode | null => {
  const host = hostOf(url);
  if (!host) return null;
  return /-stg|stage|sandbox|test/i.test(host) ? "test" : "live";
};

const detectFromSdkUrl = (url: string | undefined): XPayMode | null => {
  if (!url) return null;
  return /stage|sandbox|test/i.test(url) ? "test" : "live";
};

/**
 * Publishable keys are documented as `xpay_pk_test_…` / `xpay_pk_live_…`, so the
 * prefix is a reliable signal *when present*. Anything else is left undetected
 * rather than guessed — a false mismatch would block a working deployment.
 */
const detectFromPublishableKey = (key: string | undefined): XPayMode | null => {
  if (!key) return null;
  if (key.includes("pk_test")) return "test";
  if (key.includes("pk_live")) return "live";
  return null;
};

export const describeXPayEnvironment = (): XPayEnvironmentReport => {
  const detectedFromBaseUrl = detectFromBaseUrl(apiBaseUrl);
  const detectedFromSdkUrl = detectFromSdkUrl(sdkUrl);
  const detectedFromPublishableKey = detectFromPublishableKey(publishableKey);

  const signals: Array<[string, XPayMode | null]> = [
    ["the API base URL", detectedFromBaseUrl],
    ["the SDK URL", detectedFromSdkUrl],
    ["the publishable key", detectedFromPublishableKey],
  ];

  const problems: string[] = [];
  for (const [label, detected] of signals) {
    if (detected !== null && detected !== mode) {
      problems.push(`${label} looks like ${detected} but XPAY_MODE=${mode}`);
    }
  }

  return {
    mode,
    enabled,
    baseUrlHost: hostOf(apiBaseUrl),
    sdkUrlHost: hostOf(sdkUrl),
    detectedFromBaseUrl,
    detectedFromSdkUrl,
    detectedFromPublishableKey,
    problems,
  };
};

// ── Boot-time validation (fail fast) ─────────────────────────────────────────

const environmentReport = describeXPayEnvironment();

if (enabled) {
  const missing: string[] = [];
  // Named as the *unprefixed* variables, which is what `.env.example` documents and
  // what an operator is expected to set. Reporting `XPAY_STAGE_API_KEY` here would
  // send someone to a name that no longer appears in the template.
  if (!apiBaseUrl) missing.push("XPAY_API_BASE_URL");
  if (!apiKey) missing.push("XPAY_API_KEY");
  if (!accountId) missing.push("XPAY_ACCOUNT_ID");
  if (!apiSignatureSecret) missing.push("XPAY_API_SIGNATURE_SECRET");
  if (!webhookHmacSecret) missing.push("XPAY_API_WEBHOOK_SECRET");

  if (missing.length > 0) {
    throw new Error(
      "CRITICAL CONFIGURATION ERROR: XPay is enabled (XPAY_ENABLED=true) but these " +
        `environment variables are missing or empty: ${missing.join(", ")}. ` +
        "Either supply them, or set XPAY_ENABLED=false to serve checkout without " +
        "online payments. The application will not start with a payment gateway it " +
        "cannot authenticate.",
    );
  }

  if (environmentReport.problems.length > 0) {
    const mismatch =
      `XPay environment mismatch (detected mode: ${mode}): ` +
      `${environmentReport.problems.join("; ")}. ` +
      'Mixing test and live artefacts is a documented cause of "Invalid credentials".';

    // Production refuses to serve a checkout that cannot take money; development
    // logs loudly instead, so a local experiment is surfaced but not blocked.
    if (process.env.NODE_ENV === "production") {
      throw new Error(`CRITICAL CONFIGURATION ERROR: ${mismatch}`);
    }
    logger.warn(`[xpay] ${mismatch}`);
  }
}

// ── Exported configuration ───────────────────────────────────────────────────

export const XPAY_CONFIG = Object.freeze({
  mode,
  enabled,
  isProduction: process.env.NODE_ENV === "production",

  // Credentials (server-only, except where noted).
  // `?? ''` rather than `undefined`: when XPay is enabled the boot check above
  // has already guaranteed these are non-empty, and when it is disabled callers
  // (and the signature service's default parameters) still get a definite string.
  apiBaseUrl: apiBaseUrl ?? "",
  apiKey: apiKey ?? "",
  /** Publishable — may be sent to the browser via GET /payments/xpay/config */
  publishableKey: publishableKey ?? "",
  /** Publishable — required by the client-side element */
  accountId: accountId ?? "",
  apiSignatureSecret: apiSignatureSecret ?? "",
  webhookHmacSecret: webhookHmacSecret ?? "",
  sdkUrl,

  // Behaviour
  currency: firstNonEmpty(process.env.XPAY_CURRENCY) ?? "PKR",
  timeoutMs: toPositiveInt(process.env.XPAY_TIMEOUT_MS, 20_000),
  retrieveTimeoutMs: toPositiveInt(process.env.XPAY_RETRIEVE_TIMEOUT_MS, 10_000),

  // Reconciliation & sweeps
  reconcileAfterMinutes: toPositiveInt(process.env.XPAY_RECONCILE_AFTER_MINUTES, 30),
  orderAbandonHours: toPositiveInt(process.env.XPAY_ORDER_ABANDON_HOURS, 6),
  reconcileBatchSize: toPositiveInt(process.env.XPAY_RECONCILE_BATCH_SIZE, 100),

  // Attempt / idempotency controls (A6, B1, B2, C3)
  maxAttemptsPerOrder: toPositiveInt(process.env.XPAY_MAX_ATTEMPTS_PER_ORDER, 5),
  intentStaleMinutes: toPositiveInt(process.env.XPAY_INTENT_STALE_MINUTES, 15),
  intentLockTtlSeconds: toPositiveInt(process.env.XPAY_INTENT_LOCK_TTL_SECONDS, 60),

  // Webhook ingestion limits
  webhookMaxBodyBytes: toPositiveInt(process.env.XPAY_WEBHOOK_MAX_BODY_BYTES, 65_536),
  webhookMaxAttempts: toPositiveInt(process.env.XPAY_WEBHOOK_MAX_ATTEMPTS, 8),

  // Circuit breaker (in-memory, per process)
  breaker: {
    failureThreshold: toPositiveInt(process.env.XPAY_BREAKER_FAILURE_THRESHOLD, 5),
    cooldownMs: toPositiveInt(process.env.XPAY_BREAKER_COOLDOWN_MS, 60_000),
    successThreshold: toPositiveInt(process.env.XPAY_BREAKER_SUCCESS_THRESHOLD, 2),
  },

  // Daily money-reconciliation report (D5)
  reconcileReport: {
    enabled: toBool(process.env.XPAY_RECONCILE_REPORT_ENABLED, true),
    recipients: (firstNonEmpty(process.env.XPAY_RECONCILE_REPORT_RECIPIENTS) ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter((value) => value.length > 0),
  },

  /** Log-safe environment description (no secrets) — boot logging and /config */
  environment: environmentReport,
});

/** Convenience guard for callers that need "is the gateway usable at all". */
export const isXPayEnabled = (): boolean => XPAY_CONFIG.enabled;
