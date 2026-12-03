import crypto from "crypto";

/**
 * Spec 053 §3. Tokens used as lookup keys are stored as SHA-256 digests, never
 * in plain text. The same helper is used for refresh, verification and reset
 * tokens (and for draft resume links, which already did this).
 */
export const hashToken = (rawToken: string): string =>
  crypto.createHash("sha256").update(rawToken).digest("hex");
