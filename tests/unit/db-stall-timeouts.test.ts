/**
 * Spec 059 (D-02): a stalled database must turn into quick errors, not requests that never end.
 *
 * The chaos run paused the database for 25 s: every DB-backed request hung for the whole pause and
 * `GET /health/db` gave no answer in 20 s. Pinned here:
 *  · the pool's client-side query limit (`DATABASE_QUERY_TIMEOUT_MS`, default 20 s, `0` = off);
 *  · `/health/db` answers 503 within its 3 s bound when the query never returns, and 200 when it does.
 */
import { describe, expect, it, jest } from "@jest/globals";
import express from "express";
import request from "supertest";

jest.mock("@utils/logger.js");

let queryRaw: () => Promise<unknown> = () => Promise.resolve([{ health_check: 1 }]);
jest.unstable_mockModule("@config/database.js", () => ({
  default: { getInstance: () => ({ $queryRaw: () => queryRaw() }) },
  DEFAULT_QUERY_TIMEOUT_MS: 20_000,
  queryTimeoutMs: () => 20_000,
}));

const { default: healthRoutes, DB_HEALTH_TIMEOUT_MS } =
  await import("../../src/routes/health.routes.js");
const { queryTimeoutMs, DEFAULT_QUERY_TIMEOUT_MS } =
  await import("../../src/config/database.js").then(async () =>
    jest.requireActual<typeof import("../../src/config/database.js")>(
      "../../src/config/database.js",
    ),
  );

const app = express();
app.use("/health", healthRoutes);

describe("query limit setting (DATABASE_QUERY_TIMEOUT_MS)", () => {
  it("defaults to 20 s", () => {
    expect(DEFAULT_QUERY_TIMEOUT_MS).toBe(20_000);
    expect(queryTimeoutMs({})).toBe(20_000);
    expect(queryTimeoutMs({ DATABASE_QUERY_TIMEOUT_MS: "  " })).toBe(20_000);
  });

  it("takes a number of milliseconds, 0 turns it off, junk falls back to the default", () => {
    expect(queryTimeoutMs({ DATABASE_QUERY_TIMEOUT_MS: "15000" })).toBe(15_000);
    expect(queryTimeoutMs({ DATABASE_QUERY_TIMEOUT_MS: "0" })).toBeUndefined();
    expect(queryTimeoutMs({ DATABASE_QUERY_TIMEOUT_MS: "-5" })).toBe(20_000);
    expect(queryTimeoutMs({ DATABASE_QUERY_TIMEOUT_MS: "soon" })).toBe(20_000);
  });
});

describe("GET /health/db bound", () => {
  it("answers 503 within its bound while the database does not answer", async () => {
    queryRaw = () => new Promise(() => {}); // a stalled database: never settles
    // `performance.now()`, not `Date.now()`: the clock of a busy or virtual machine can step during a full run
    const started = performance.now();
    const response = await request(app).get("/health/db").expect(503);
    const took = performance.now() - started;

    expect(response.body.success).toBe(false);
    expect(response.body.error.code).toBe("DATABASE_ERROR");
    expect(took).toBeGreaterThanOrEqual(DB_HEALTH_TIMEOUT_MS - 50);
    // The point is "answers long before the 20 s query limit". The margin is wide because a full run keeps every
    // core busy, and a timer can fire seconds late (spec 061 D9: 5.7 s seen against a 4.5 s limit, twice).
    expect(took).toBeLessThan(DB_HEALTH_TIMEOUT_MS + 5000);
  }, 15_000);

  it("answers 200 when the database does", async () => {
    queryRaw = () => Promise.resolve([{ health_check: 1 }]);
    const response = await request(app).get("/health/db").expect(200);
    expect(response.body.data.database).toBe("connected");
  });
});

describe("database timeouts answer 503 (spec 059 D-02)", () => {
  it.each([
    "Connection terminated due to connection timeout",
    "timeout exceeded when trying to connect",
    "Query read timeout",
  ])("%s -> 503 SERVICE_UNAVAILABLE", async (message) => {
    const { errorHandler } = await import("../../src/middleware/error.middleware.js");
    const failing = express();
    failing.get("/x", () => {
      throw new Error(message);
    });
    failing.get("/wrapped", () => {
      throw new Error("Adapter failure", { cause: new Error(message) });
    });
    failing.use(errorHandler);
    for (const path of ["/x", "/wrapped"]) {
      const response = await request(failing).get(path).expect(503);
      expect(response.body.error.code).toBe("SERVICE_UNAVAILABLE");
      expect(JSON.stringify(response.body)).not.toMatch(/timeout|terminated/i);
    }
  });

  it("any other error stays a 500", async () => {
    const { errorHandler } = await import("../../src/middleware/error.middleware.js");
    const failing = express();
    failing.get("/x", () => {
      throw new Error("something else broke");
    });
    failing.use(errorHandler);
    await request(failing).get("/x").expect(500);
  });
});
