/**
 * The skip logic for DB-backed suites (tests/helpers/db-availability.ts).
 *
 * This is small but load-bearing: it decides whether 13 tests that touch real rows
 * actually run or silently skip. Two things must not regress:
 *
 *  1. **No database ⇒ skip**, not a 20-second connection timeout that reads like a
 *     broken build. That is what the placeholder from tests/setup.ts signals.
 *  2. **DIRECT_URL-only environments still run.** `database.ts` falls back to it, so a
 *     deployment or CI that defines only the direct URL must not skip the suites —
 *     otherwise coverage quietly disappears exactly where it is least visible.
 *
 * And the opposite must hold too: a *real* URL that is merely unreachable is a real
 * failure, so this must not classify it as "skip".
 */

import { jest } from '@jest/globals';
import {
  dbTestsAvailable,
  isPlaceholderDatabase,
  testDatabaseUrl,
} from '../helpers/db-availability.js';

describe('db-availability (DB-backed suite gating)', () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalDirectUrl = process.env.DIRECT_URL;

  const setUrls = (databaseUrl: string | undefined, directUrl: string | undefined): void => {
    if (databaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = databaseUrl;

    if (directUrl === undefined) delete process.env.DIRECT_URL;
    else process.env.DIRECT_URL = directUrl;
  };

  afterEach(() => {
    setUrls(originalDatabaseUrl, originalDirectUrl);
  });

  it('is unavailable when only the setup placeholder is configured', () => {
    // What tests/setup.ts injects when there is no database at all.
    setUrls('postgresql://placeholder:placeholder@localhost:5432/not-configured', undefined);

    expect(isPlaceholderDatabase()).toBe(true);
    expect(dbTestsAvailable()).toBe(false);
  });

  it('is unavailable when nothing is configured', () => {
    setUrls(undefined, undefined);

    expect(testDatabaseUrl()).toBe('');
    expect(dbTestsAvailable()).toBe(false);
  });

  it('runs the suites from DIRECT_URL alone, because database.ts falls back to it', () => {
    setUrls(
      undefined,
      'postgresql://user:pass@ep-xxx.c-2.region.aws.neon.tech/db?sslmode=require',
    );

    expect(dbTestsAvailable()).toBe(true);
  });

  it('prefers DATABASE_URL when both are set', () => {
    setUrls(
      'postgresql://user:pass@ep-xxx-pooler.c-2.region.aws.neon.tech/db?sslmode=require',
      'postgresql://user:pass@ep-xxx.c-2.region.aws.neon.tech/db?sslmode=require',
    );

    expect(testDatabaseUrl()).toContain('-pooler');
    expect(dbTestsAvailable()).toBe(true);
  });

  it('treats a real but unreachable URL as available, so a genuine failure stays loud', () => {
    // Never skip a real URL: skipping would hide a broken database behind green tests.
    setUrls('postgresql://user:pass@localhost:5432/some_real_db', undefined);

    expect(isPlaceholderDatabase()).toBe(false);
    expect(dbTestsAvailable()).toBe(true);
  });
});