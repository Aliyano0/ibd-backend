/**
 * Tracks when the application last used the database for *real* work.
 *
 * Neon (free tier) suspends compute after 5 minutes without a query, and every compute-hour is
 * billed. Anything that polls the database on a timer therefore keeps the compute awake around
 * the clock — which is exactly what happened when Grafana Cloud began scraping `/metrics` every
 * 60 s and each scrape ran four `count()` queries.
 *
 * This module is the signal that lets monitoring *piggyback* on activity instead of causing it:
 * a monitoring query may run when the database was used moments ago (it is awake anyway), and
 * must otherwise serve a cached value.
 *
 * Monitoring queries are wrapped in `withoutDbActivity` so they are not counted as activity —
 * otherwise a refresh would mark the database hot and justify the next refresh, forever.
 */

let lastActivityAt = 0;
let suppressed = 0;

/** Called from the pool's `acquire` event: a client was checked out, so a query is about to run. */
export const markDbActivity = (): void => {
  if (suppressed === 0) lastActivityAt = Date.now();
};

/** Milliseconds since the last real database use, or `Infinity` if there has been none. */
export const msSinceDbActivity = (): number =>
  lastActivityAt === 0 ? Infinity : Date.now() - lastActivityAt;

/**
 * Runs `fn` without counting its queries as activity.
 *
 * Counter-based so overlapping monitoring queries nest correctly. A real query that happens to
 * overlap is not counted either; that errs toward "looks idle", which only means a cached gauge
 * stays cached a little longer.
 */
export const withoutDbActivity = async <T>(fn: () => Promise<T>): Promise<T> => {
  suppressed += 1;
  try {
    return await fn();
  } finally {
    suppressed -= 1;
  }
};
