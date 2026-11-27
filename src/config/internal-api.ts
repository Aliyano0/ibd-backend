/**
 * Settings for the signed storefront-to-API channel (spec 051). Read from the environment when asked, not at import,
 * so tests and the boot sequence control when it happens.
 *
 *   INTERNAL_API_HMAC_SECRET            the shared signing secret (>= 32 characters). Also set on the storefront.
 *   INTERNAL_API_HMAC_SECRET_PREVIOUS   the old secret, accepted for the length of a rotation (see the runbook).
 *   INTERNAL_API_SIGNATURE_MODE         off | log | enforce
 *   IP_HASH_SECRET                      keys the IP hash used in logs and abuse records (>= 32 characters).
 *
 * Modes:
 *   off      nothing is checked. The default when no secret is configured, so deploying this code changes nothing.
 *   log      every call is checked and a failure is logged with its reason, but the call goes through. The default
 *            once a secret is configured. Run here until the log shows no failures from the storefront.
 *   enforce  a call without a valid signature gets 403 INVALID_INTERNAL_SIGNATURE.
 *
 * A half-configured setup refuses to boot rather than run unprotected: enforcing or logging without a secret, or a
 * secret that is too short, is an error at startup (the same fail-fast rule as CSRF_SECRET).
 */

export type SignatureMode = "off" | "log" | "enforce";

export interface InternalApiConfig {
  mode: SignatureMode;
  /** Secrets that verify a signature: the current one first, then the previous one during a rotation. */
  secrets: string[];
  ipHashSecret: string | undefined;
  /** True in production: a visitor IP that is not public is then refused (the real IP was lost on the way). */
  production: boolean;
}

export const MIN_SECRET_LENGTH = 32;

const MODES: readonly SignatureMode[] = ["off", "log", "enforce"];

function readSecret(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]?.trim();
  if (!value) return undefined;
  if (value.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `CRITICAL SECURITY ERROR: ${name} must be at least ${MIN_SECRET_LENGTH} characters long.`,
    );
  }
  return value;
}

export function getInternalApiConfig(env: NodeJS.ProcessEnv = process.env): InternalApiConfig {
  const current = readSecret(env, "INTERNAL_API_HMAC_SECRET");
  const previous = readSecret(env, "INTERNAL_API_HMAC_SECRET_PREVIOUS");
  const ipHashSecret = readSecret(env, "IP_HASH_SECRET");

  const requested = env.INTERNAL_API_SIGNATURE_MODE?.trim().toLowerCase();
  if (requested && !MODES.includes(requested as SignatureMode)) {
    throw new Error(
      `INTERNAL_API_SIGNATURE_MODE must be one of ${MODES.join(", ")} (got "${requested}").`,
    );
  }
  const mode: SignatureMode = (requested as SignatureMode | undefined) ?? (current ? "log" : "off");

  const production = env.NODE_ENV === "production";

  if (mode !== "off") {
    if (!current) {
      throw new Error(
        `CRITICAL SECURITY ERROR: INTERNAL_API_SIGNATURE_MODE=${mode} needs INTERNAL_API_HMAC_SECRET.`,
      );
    }
    if (production && !ipHashSecret) {
      throw new Error(
        "CRITICAL SECURITY ERROR: IP_HASH_SECRET must be set in production when request signing is on.",
      );
    }
  }

  return {
    mode,
    secrets: [current, previous].filter((secret): secret is string => secret !== undefined),
    ipHashSecret,
    production,
  };
}
