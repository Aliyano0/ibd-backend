/**
 * Tests create, change and delete rows, so they refuse to run against a database that is not on this machine
 * (spec 051 §7.1). `.env` has pointed at the dev and at the PRODUCTION database before; plain `npm test` reads it.
 *
 * To use a remote test database on purpose, name its host in the shell for that one command:
 *   ALLOW_REMOTE_TEST_DATABASE_HOST=<host> npm test
 */
import { databaseHosts, isLocalHost } from "../../src/utils/database-host.js";

export const OPT_OUT_VARIABLE = "ALLOW_REMOTE_TEST_DATABASE_HOST";

/**
 * Throws when `DATABASE_URL` or `DIRECT_URL` leads off this machine. Both are checked: the app prefers the first,
 * Prisma Migrate the second. The message names the host only, never the connection string.
 */
export const assertSafeTestDatabase = (
  env: { DATABASE_URL?: string | undefined; DIRECT_URL?: string | undefined },
  allowedHost?: string,
): void => {
  const refused = (["DATABASE_URL", "DIRECT_URL"] as const).flatMap((name) => {
    const value = env[name];
    if (!value) return [];
    return databaseHosts(value)
      .filter((host) => !isLocalHost(host) && host !== allowedHost?.trim().toLowerCase())
      .map((host) => `${name} -> ${host}`);
  });
  if (refused.length === 0) return;

  throw new Error(
    [
      `Tests refused: the database is not on this machine (${refused.join(", ")}).`,
      "Tests change and delete data. Nothing was run.",
      "  Without a database:   DOTENV_CONFIG_PATH=/dev/null npm test",
      "  With a local one:     DOTENV_CONFIG_PATH=/dev/null DATABASE_URL=postgresql://USER:PASS@127.0.0.1:PORT/DB npm test",
      `  Remote, on purpose:   ${OPT_OUT_VARIABLE}=<host> npm test   (set it in the shell; .env is ignored for this)`,
    ].join("\n"),
  );
};
