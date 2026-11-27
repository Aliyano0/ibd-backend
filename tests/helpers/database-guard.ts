/**
 * Tests create, change and delete rows, so they refuse to run against a database that is not on this machine
 * (spec 051 §7.1). `.env` has pointed at the dev and at the PRODUCTION database before; plain `npm test` reads it.
 *
 * To use a remote test database on purpose, name its host in the shell for that one command:
 *   ALLOW_REMOTE_TEST_DATABASE_HOST=<host> npm test
 */
export const OPT_OUT_VARIABLE = "ALLOW_REMOTE_TEST_DATABASE_HOST";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const UNREADABLE = "(unreadable address)";

/** A path is a Unix socket, which cannot leave the machine. */
const isLocal = (host: string): boolean => LOCAL_HOSTS.has(host) || host.startsWith("/");

/** Every host a connection string can send the client to. */
const hostsOf = (connectionString: string): string[] => {
  try {
    const url = new URL(connectionString);
    // `?host=` replaces the address before the path, so `@localhost/db?host=elsewhere` goes elsewhere.
    const overrides = [...url.searchParams]
      .filter(([key]) => key === "host" || key === "hostaddr")
      .map(([, value]) => value.toLowerCase());
    if (overrides.length > 0) return overrides;
    // No host at all would leave the choice to PGHOST.
    return [decodeURIComponent(url.hostname).toLowerCase() || UNREADABLE];
  } catch {
    return [UNREADABLE];
  }
};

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
    return hostsOf(value)
      .filter((host) => !isLocal(host) && host !== allowedHost?.trim().toLowerCase())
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
