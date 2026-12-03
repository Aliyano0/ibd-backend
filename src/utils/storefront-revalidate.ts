/**
 * Tells the storefront its cached catalogue is out of date (spec 057 §7.3).
 *
 * A sale that starts or ends by the clock causes no write, so nothing else would clear the storefront's 24-hour
 * catalogue cache. The API calls a signed storefront address at each boundary. The storefront refuses anything
 * unsigned or older than a few minutes; it keeps the same recipe (ibd-frontend/lib/revalidate-signing.ts).
 *
 *   signature = HMAC-SHA256(secret, `${timestamp}.POST.${path}`), hex, timestamp in milliseconds
 *
 * `STOREFRONT_REVALIDATE_SECRET` is its own secret (not the signing secret of ordinary API calls), at least 32
 * characters, set on both sides. `STOREFRONT_REVALIDATE_URL` is the storefront's origin. Either missing: skipped.
 */
import { createHmac } from "node:crypto";
import logger from "@utils/logger.js";

export const REVALIDATE_PATH = "/api/revalidate-catalog";
export const REVALIDATE_TIMESTAMP_HEADER = "x-revalidate-timestamp";
export const REVALIDATE_SIGNATURE_HEADER = "x-revalidate-signature";

export const signRevalidate = (secret: string, timestamp: string, path = REVALIDATE_PATH): string =>
  createHmac("sha256", secret).update(`${timestamp}.POST.${path}`).digest("hex");

/** True when the storefront answered 2xx. Never throws: a failed call is logged and the caller carries on. */
export const notifyStorefrontCatalogChanged = async (
  env: NodeJS.ProcessEnv = process.env,
  now: () => number = Date.now,
): Promise<boolean> => {
  const origin = env.STOREFRONT_REVALIDATE_URL?.trim();
  const secret = env.STOREFRONT_REVALIDATE_SECRET?.trim();
  if (!origin || !secret) {
    logger.info(
      "[Deals] Storefront revalidation not configured; storefront cache clears on its own timer",
    );
    return false;
  }
  if (secret.length < 32) {
    logger.error(
      "[Deals] STOREFRONT_REVALIDATE_SECRET must be at least 32 characters; call skipped",
    );
    return false;
  }

  const timestamp = String(now());
  try {
    const response = await fetch(`${origin.replace(/\/+$/, "")}${REVALIDATE_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [REVALIDATE_TIMESTAMP_HEADER]: timestamp,
        [REVALIDATE_SIGNATURE_HEADER]: signRevalidate(secret, timestamp),
      },
      body: JSON.stringify({ tag: "catalog" }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      logger.warn("[Deals] Storefront refused the cache-clearing call", {
        status: response.status,
      });
      return false;
    }
    return true;
  } catch (error) {
    logger.warn("[Deals] Could not reach the storefront to clear its cache", {
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
};
