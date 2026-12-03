/**
 * Takes turns between the suites that change the shop's deal settings.
 *
 * Jest runs test files in parallel against one database, but the deal suites all flip the same global feature
 * switches (`timedSales`, `quantityDeals`, `spendAndSave`) and read "the next boundary" across whole tables. Run
 * side by side they trample each other (a switch one suite turned off, another needs on). A Postgres advisory lock
 * on its own connection makes them wait for each other, whichever worker they run in. The lock belongs to the
 * connection, so it is released even if a suite crashes without cleaning up.
 *
 * Use: `beforeAll(acquireDealStateLock, DEAL_LOCK_WAIT_MS)` first, and `await releaseDealStateLock()` in the last
 * cleanup. Only call it from a DB-backed suite (`describeDb`).
 */
import pg from "pg";

/** Any fixed number; named after spec 057. */
const LOCK_KEY = 57_057;
/** Longest a suite waits for the others to finish. */
export const DEAL_LOCK_WAIT_MS = 15 * 60 * 1000;

let holder: pg.Client | null = null;

export const acquireDealStateLock = async (): Promise<void> => {
  if (holder) return;
  const client = new pg.Client({
    connectionString: process.env.DATABASE_URL || process.env.DIRECT_URL,
  });
  await client.connect();
  await client.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
  holder = client;
};

export const releaseDealStateLock = async (): Promise<void> => {
  const client = holder;
  holder = null;
  if (!client) return;
  try {
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
  } finally {
    await client.end();
  }
};
