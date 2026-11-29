/** Where a PostgreSQL connection string leads, for the checks that keep tests and scripts off the wrong database. */

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
export const UNREADABLE_HOST = "(unreadable address)";

/** A path is a Unix socket, which cannot leave the machine. */
export const isLocalHost = (host: string): boolean => LOCAL_HOSTS.has(host) || host.startsWith("/");

/** Every host a connection string can send the client to. */
export const databaseHosts = (connectionString: string): string[] => {
  try {
    const url = new URL(connectionString);
    // `?host=` replaces the address before the path, so `@localhost/db?host=elsewhere` goes elsewhere.
    const overrides = [...url.searchParams]
      .filter(([key]) => key === "host" || key === "hostaddr")
      .map(([, value]) => value.toLowerCase());
    if (overrides.length > 0) return overrides;
    // No host at all would leave the choice to PGHOST.
    return [decodeURIComponent(url.hostname).toLowerCase() || UNREADABLE_HOST];
  } catch {
    return [UNREADABLE_HOST];
  }
};
