import type { UserRole } from "@/src/types/common.types.js";

/**
 * Spec 053 §3. A short-lived cache of the user row consulted by `authenticate`.
 * Neon compute is limited, so a row is read at most once per user per minute.
 * Every revoking change calls `dropCachedAuthUser`, so a raised tokenVersion,
 * deactivation or role change takes effect on the next request rather than
 * waiting for the TTL.
 */

export interface CachedAuthUser {
  id: string;
  email: string;
  role: UserRole;
  tokenVersion: number;
  isActive: boolean;
}

export const AUTH_USER_CACHE_TTL_MS = 60_000;

const cache = new Map<string, { user: CachedAuthUser; expiresAt: number }>();

export const getCachedAuthUser = (id: string): CachedAuthUser | undefined => {
  const hit = cache.get(id);
  if (!hit) return undefined;
  if (hit.expiresAt <= Date.now()) {
    cache.delete(id);
    return undefined;
  }
  return hit.user;
};

export const setCachedAuthUser = (id: string, user: CachedAuthUser): void => {
  cache.set(id, { user, expiresAt: Date.now() + AUTH_USER_CACHE_TTL_MS });
};

export const dropCachedAuthUser = (id: string): void => {
  cache.delete(id);
};

/**
 * Spec 071. Whether a login (`sessions` row) still exists, remembered like the user row above.
 * Logging out writes `false` instead of removing the entry: a request that read the row just before it was deleted
 * would otherwise put `true` back and keep the login alive for another minute.
 */
const sessions = new Map<string, { live: boolean; expiresAt: number }>();

/** Expired entries are removed when the map reaches this size, so it cannot grow for ever. */
const MAX_SESSION_ENTRIES = 5_000;

export const getCachedSessionLive = (sessionId: string): boolean | undefined => {
  const hit = sessions.get(sessionId);
  return hit && hit.expiresAt > Date.now() ? hit.live : undefined;
};

export const setCachedSessionLive = (sessionId: string, live: boolean): void => {
  if (live && getCachedSessionLive(sessionId) === false) return;
  const now = Date.now();
  if (sessions.size >= MAX_SESSION_ENTRIES) {
    for (const [id, entry] of sessions) if (entry.expiresAt <= now) sessions.delete(id);
  }
  sessions.set(sessionId, { live, expiresAt: now + AUTH_USER_CACHE_TTL_MS });
};

/** Test-only: start each suite with an empty cache. */
export const clearAuthUserCache = (): void => {
  cache.clear();
  sessions.clear();
};
