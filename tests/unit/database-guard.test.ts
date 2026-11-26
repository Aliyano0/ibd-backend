/** The guard that keeps tests off a remote database (spec 051 §7.1). The hosts here do not exist. */
import { describe, expect, it } from "@jest/globals";
import { assertSafeTestDatabase } from "../helpers/database-guard.js";

const url = (host: string, query = "") => `postgresql://user:secret-pw@${host}/db${query}`;
const REMOTE = "ep-example-pooler.region.db.example.invalid";

describe("test database guard", () => {
  it.each(["localhost:5432", "127.0.0.1:5433", "[::1]:5432", "LOCALHOST"])(
    "allows a database on %s",
    (host) => {
      expect(() => assertSafeTestDatabase({ DATABASE_URL: url(host) })).not.toThrow();
    },
  );

  it("allows a Unix socket, and no database at all", () => {
    expect(() =>
      assertSafeTestDatabase({ DATABASE_URL: "postgresql:///db?host=/var/run/postgresql" }),
    ).not.toThrow();
    expect(() => assertSafeTestDatabase({})).not.toThrow();
  });

  it.each([
    ["a hosted database", url(REMOTE, "?sslmode=verify-full")],
    ["a name that only starts like a local one", url("localhost.example.invalid")],
    ["a local-looking address with a remote ?host=", url("localhost", `?host=${REMOTE}`)],
    ["a remote ?hostaddr=", url("127.0.0.1", "?hostaddr=203.0.113.7")],
    ["another machine on the network", url("192.168.1.20:5432")],
    ["an address with no host", "postgresql:///db"],
    ["something that is not an address", "not a url"],
  ])("refuses %s", (_label, value) => {
    expect(() => assertSafeTestDatabase({ DATABASE_URL: value })).toThrow(/Tests refused/);
  });

  it.each(["DATABASE_URL", "DIRECT_URL"] as const)(
    "refuses when only %s is remote",
    (remoteName) => {
      const env = { DATABASE_URL: url("localhost"), DIRECT_URL: url("localhost") };
      env[remoteName] = url(REMOTE);

      expect(() => assertSafeTestDatabase(env)).toThrow(`${remoteName} -> ${REMOTE}`);
    },
  );

  it("never repeats the user name, password or connection string", () => {
    let message = "";
    try {
      assertSafeTestDatabase({ DATABASE_URL: url(REMOTE) });
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).toContain(REMOTE);
    expect(message).not.toMatch(/secret-pw|user:|\/db/);
  });

  it("allows exactly the host the shell named, and no other", () => {
    expect(() => assertSafeTestDatabase({ DATABASE_URL: url(REMOTE) }, REMOTE)).not.toThrow();
    expect(() => assertSafeTestDatabase({ DATABASE_URL: url(`other.${REMOTE}`) }, REMOTE)).toThrow(
      /Tests refused/,
    );
    expect(() => assertSafeTestDatabase({ DATABASE_URL: url(REMOTE) }, "true")).toThrow();
  });
});
