/**
 * Response cache for the public catalogue (spec 050).
 *
 * **Why it exists.**  Neon's free plan suspends the compute 5 minutes after the last query. The
 * storefront's public reads — category tree, product pages, variants, shipping methods, store
 * settings — each ran a query on every request, so steady browsing (and Vercel re-rendering pages)
 * kept the compute awake around the clock. Answering those reads from memory means browsing alone
 * no longer touches the database.
 *
 * **Rules.**
 *  · Only anonymous GETs are cached. A request carrying `Authorization` may be a staff member who is
 *    allowed to see hidden products and variants, so it always goes to the database and its answer
 *    is never stored.
 *  · Only `200` answers are stored; errors and 404s are not.
 *  · The key is the full URL, query string included. Entries are capped (`MAX_ENTRIES`, oldest
 *    first out) so a crawler requesting endless `?search=` variations cannot grow memory without
 *    bound.
 *  · `ttlSeconds: null` means "until the next write" — used for the category tree, which the owner
 *    changes rarely and only through the admin screens.
 *
 * **Freshness** comes from {@link clearPublicCacheOnWrite}, not from the TTL: every successful
 * write request (other than login, cart and profile traffic) empties the whole cache, and so do the
 * background jobs that change stock. A write means the database is awake anyway, so refilling
 * costs nothing extra. The TTL is only the bound for changes made outside the API (a script or a
 * manual edit in the database).
 */

import type { NextFunction, Request, Response } from "express";
import { cache as innerCache } from "@utils/cache.js";
import logger from "@utils/logger.js";

/**
 * Default lifetime for catalogue answers, in seconds: one day (it was one hour until 2026-12-21). Writes and the start
 * or end of a timed deal clear the cache long before this. With an hour, every page and filter in use went back to the
 * database hourly, and each of those reads held the Neon compute awake for five minutes (spec 050 §3.6).
 */
export const PUBLIC_CACHE_TTL_SECONDS = 86_400;

/** Upper bound on stored answers; the oldest entry is dropped first. */
export const MAX_ENTRIES = 500;

interface Entry {
  body: unknown;
  expiresAt: number; // Infinity = until the next write
}

const entries = new Map<string, Entry>();

const now = (): number => Date.now();

/** Number of answers currently stored (for tests and diagnostics). */
export const publicCacheSize = (): number => entries.size;

/**
 * Empties the public cache, and the product/category caches the services keep underneath it.
 *
 * The inner caches must go too: otherwise the first read after a write could refill this cache from
 * a service cache that had not been told about the change, and keep that stale answer for a day.
 */
export const invalidatePublicCache = (reason: string): void => {
  const dropped = entries.size;
  entries.clear();
  innerCache.deletePattern("products:*");
  innerCache.deletePattern("categories:*");
  if (dropped > 0) {
    logger.debug("[PublicCache] cleared", { reason, dropped });
  }
};

const read = (key: string): Entry | undefined => {
  const entry = entries.get(key);
  if (!entry) return undefined;
  if (now() >= entry.expiresAt) {
    entries.delete(key);
    return undefined;
  }
  return entry;
};

const store = (key: string, body: unknown, ttlSeconds: number | null): void => {
  // Re-inserting moves the key to the end, so the Map's first key is always the oldest.
  entries.delete(key);
  while (entries.size >= MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
  entries.set(key, {
    body,
    expiresAt: ttlSeconds === null ? Number.POSITIVE_INFINITY : now() + ttlSeconds * 1000,
  });
};

/**
 * Route middleware: answer an anonymous GET from memory, or let it through and remember the answer.
 *
 * Mount it before the handler: `router.get('/x', cachePublicResponse(), handler)`.
 */
export const cachePublicResponse =
  (ttlSeconds: number | null = PUBLIC_CACHE_TTL_SECONDS) =>
  (req: Request, res: Response, next: NextFunction): void => {
    if (req.method !== "GET" || req.headers.authorization) {
      next();
      return;
    }

    const key = req.originalUrl;
    const hit = read(key);
    if (hit) {
      res.set("X-Cache", "HIT");
      res.status(200).json(hit.body);
      return;
    }

    const send = res.json.bind(res);
    res.json = (body: unknown) => {
      if (res.statusCode === 200) {
        store(key, body, ttlSeconds);
      }
      res.set("X-Cache", "MISS");
      return send(body);
    };

    next();
  };

/**
 * Write paths that never change catalogue data. They are the frequent ones (logins, token refresh,
 * carts, wishlists, drafts), so letting them clear the cache would empty it for nothing.
 * Everything else that writes — admin screens, orders (stock), reviews, webhooks — clears it.
 */
const NON_CATALOGUE_WRITE_PREFIXES = [
  "/auth",
  "/csrf-token",
  "/users",
  "/cart",
  "/orders/draft",
  "/orders/track",
  "/promo-codes/validate",
  "/inquiries",
  "/webhooks/brevo",
  // Spec 072: opening a review link is a POST, and a review sent with one waits for approval (which does clear it).
  "/review-invites",
  "/admin/review-links",
];

/** `/admin/orders/:orderId/review-link` (spec 072); the other order writes change stock */
const ORDER_REVIEW_LINK = /^\/admin\/orders\/[^/]+\/review-link\/?$/;

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const isCatalogueWrite = (method: string, path: string, apiPrefix: string): boolean => {
  if (READ_METHODS.has(method)) return false;
  if (!path.startsWith(apiPrefix)) return false;
  const rest = path.slice(apiPrefix.length);
  if (ORDER_REVIEW_LINK.test(rest)) return false;
  return !NON_CATALOGUE_WRITE_PREFIXES.some(
    (prefix) => rest === prefix || rest.startsWith(`${prefix}/`) || rest.startsWith(`${prefix}?`),
  );
};

/**
 * App-level middleware: after a successful write, empty the public cache.
 *
 * The cache is cleared just before the response is sent (by wrapping `res.end`), not on `finish`:
 * the frontend re-reads as soon as it gets the answer, and that read must not find the old entry.
 */
export const clearPublicCacheOnWrite =
  (apiPrefix: string) =>
  (req: Request, res: Response, next: NextFunction): void => {
    const path = req.originalUrl.split("?")[0] ?? "";
    if (!isCatalogueWrite(req.method, path, apiPrefix)) {
      next();
      return;
    }

    const end = res.end.bind(res) as (...args: unknown[]) => Response;
    (res as unknown as { end: (...args: unknown[]) => Response }).end = (...args: unknown[]) => {
      if (res.statusCode < 400) {
        invalidatePublicCache(`${req.method} ${path}`);
      }
      return end(...args);
    };

    next();
  };

/** Test seam: the same predicate the middleware uses. */
export const __isCatalogueWriteForTests = isCatalogueWrite;
