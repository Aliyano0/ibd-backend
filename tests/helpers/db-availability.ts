/**
 * Whether a DB-backed suite can run here.
 *
 * The suites in `tests/integration/*.db.test.ts` reach a real Postgres, which is not
 * available in every environment. Two failure modes are worth distinguishing:
 *
 *  · **No database configured** (CI with no service container): `tests/setup.ts`
 *    injects a placeholder URL. Reporting that as *skipped* is honest; reporting it
 *    as a 20-second connection timeout looks like a broken build.
 *  · **A database configured but unreachable**: that is a real failure and must stay
 *    loud. This helper deliberately does NOT swallow it — the suite runs and fails.
 *
 * `DIRECT_URL` counts as configured too, because `database.ts` falls back to it, so a
 * deployment or CI that defines only the direct URL still runs the DB suites.
 */
const PLACEHOLDER_MARKER = 'not-configured';

/** The URL a DB-backed suite will connect with. Empty when nothing is configured. */
export const testDatabaseUrl = (): string => process.env.DATABASE_URL || process.env.DIRECT_URL || '';

/** True when the configured URL is our "no database here" placeholder. */
export const isPlaceholderDatabase = (url = testDatabaseUrl()): boolean =>
  url.includes(PLACEHOLDER_MARKER);

/** True when DB-backed suites should run. */
export const dbTestsAvailable = (): boolean => {
  const url = testDatabaseUrl();
  return url.length > 0 && !isPlaceholderDatabase(url);
};

/** `describe` for DB-backed suites that skip cleanly when there is no database. */
export const describeDb = dbTestsAvailable() ? describe : describe.skip;

/** Loud one-liner so a skipped suite is visible rather than silently green. */
export const announceSkippedDbSuite = (suite: string): void => {
  if (!dbTestsAvailable()) {
    // eslint-disable-next-line no-console
    console.warn(
      `[${suite}] SKIPPED: no test database configured. Set DATABASE_URL (or DIRECT_URL) ` +
        'to run these DB-backed suites.',
    );
  }
};