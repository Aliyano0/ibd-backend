/**
 * A `/metrics` scrape must not wake the Neon compute.
 *
 * Grafana Cloud scrapes every 60 s and Neon suspends after 5 idle minutes, so any scrape that
 * queries the database keeps the compute awake 24/7. The database-derived gauges are therefore
 * served from a cache that is refreshed only when the database is already awake (or very stale).
 * The database is stubbed; time is controlled with fake timers.
 */
import { jest, describe, it, expect, beforeAll, afterAll } from "@jest/globals";

jest.mock("@utils/logger.js");

let paymentValue = 3;
const paymentCount = jest.fn(async (..._args: unknown[]) => paymentValue);
const dbCall = jest.fn(async (..._args: unknown[]) => 0);

jest.unstable_mockModule("@config/database.js", () => ({
  prisma: {
    payment: { count: paymentCount },
    processedWebhookEvent: { count: dbCall },
    product: { count: dbCall },
    $queryRaw: jest.fn(async () => [{ count: 0n }]),
  },
}));

const { renderMetrics } = await import("@utils/metrics.js");
const { markDbActivity } = await import("@utils/db-activity.js");

const scrape = async (): Promise<string> => (await renderMetrics()).body;
const pendingGauge = (body: string): number | undefined => {
  const match = /^xpay_pending_older_than_2h (\d+)$/m.exec(body);
  return match ? Number(match[1]) : undefined;
};
const queriesIssued = (): number => paymentCount.mock.calls.length;

describe("database-derived gauges and Neon autosuspend", () => {
  // One continuous clock for the whole file: the gauge cache is module state, so rewinding time
  // between tests would make an earlier test's cache look like it was written in the future.
  beforeAll(() => {
    jest.useFakeTimers({
      now: new Date("2026-10-20T00:00:00Z"),
      doNotFake: ["nextTick", "setImmediate"],
    });
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  it("queries once on the first scrape and serves the value", async () => {
    const before = queriesIssued();
    const body = await scrape();

    expect(queriesIssued()).toBe(before + 1);
    expect(pendingGauge(body)).toBe(3);
  });

  it("does not query again on scrapes while the database is idle", async () => {
    await scrape();
    const before = queriesIssued();

    for (let minute = 0; minute < 30; minute += 1) {
      jest.advanceTimersByTime(60_000);
      expect(pendingGauge(await scrape())).toBe(3);
    }

    expect(queriesIssued()).toBe(before);
  });

  it("refreshes opportunistically when the database was just used for real work", async () => {
    await scrape();
    paymentValue = 5;
    jest.advanceTimersByTime(90_000);
    const before = queriesIssued();

    markDbActivity();
    const body = await scrape();

    expect(queriesIssued()).toBe(before + 1);
    expect(pendingGauge(body)).toBe(5);
  });

  it("does not count its own refresh as activity, so it cannot sustain itself", async () => {
    await scrape();
    jest.advanceTimersByTime(90_000);
    markDbActivity();
    await scrape(); // refreshes, because the database was hot

    // The refresh ran queries of its own. If those had counted as activity, the next scrape a
    // minute later would still see a hot database and refresh again, indefinitely.
    jest.advanceTimersByTime(60_000);
    const before = queriesIssued();
    await scrape();

    expect(queriesIssued()).toBe(before);
  });

  it("re-checks a quiet database once the staleness bound passes", async () => {
    await scrape();
    const before = queriesIssued();

    jest.advanceTimersByTime(2 * 3600_000 + 1000);
    await scrape();

    expect(queriesIssued()).toBe(before + 1);
  });

  it("keeps the last good value, rather than dropping the series, when a refresh fails", async () => {
    const lastGood = pendingGauge(await scrape());
    expect(lastGood).toBeDefined();
    jest.advanceTimersByTime(2 * 3600_000 + 1000);
    paymentCount.mockRejectedValueOnce(new Error("connection terminated"));

    expect(pendingGauge(await scrape())).toBe(lastGood);
  });

  it("reports how stale the cached gauges are", async () => {
    // Pin every gauge's refresh to "now" first (the previous test left one failed refresh behind).
    jest.advanceTimersByTime(2 * 3600_000 + 1000);
    await scrape();
    jest.advanceTimersByTime(600_000);

    const body = await scrape();
    const match = /^ibd_db_gauges_age_seconds (\d+(?:\.\d+)?)$/m.exec(body);

    expect(match).not.toBeNull();
    expect(Number(match![1])).toBeGreaterThanOrEqual(600);
  });
});
