/**
 * Spec 061 §9 D4: report periods start at 00:00 Karachi time (UTC+5), not at the server's midnight.
 * Production runs in UTC, where the old `new Date(y, m, d)` started a day at 05:00 Karachi time and an order placed
 * at 02:00 Karachi time fell into the previous day. The helpers are pure UTC arithmetic, so these cases give the same
 * answer on any server; run them under `TZ=UTC` and `TZ=Asia/Karachi` to see it.
 */
import { describe, it, expect } from "@jest/globals";
import {
  reportPeriodStart,
  startOfKarachiDay,
  startOfKarachiMonth,
  startOfKarachiYear,
} from "@utils/karachi-time.js";

const iso = (d: Date) => d.toISOString();

describe("Karachi period starts (spec 061 D4)", () => {
  // 02:00 on 15 March in Karachi is 21:00 on 14 March in UTC
  const earlyMorning = new Date("2026-03-14T21:00:00Z");

  it("starts the day at 00:00 Karachi time", () => {
    expect(iso(startOfKarachiDay(earlyMorning))).toBe("2026-03-14T19:00:00.000Z");
  });

  it("keeps an order placed at 02:00 Karachi time inside its own day", () => {
    expect(startOfKarachiDay(earlyMorning).getTime()).toBeLessThanOrEqual(earlyMorning.getTime());
    expect(reportPeriodStart("daily", earlyMorning).getTime()).toBeLessThanOrEqual(
      earlyMorning.getTime(),
    );
  });

  it("starts the month on the 1st at 00:00 Karachi time", () => {
    expect(iso(startOfKarachiMonth(earlyMorning))).toBe("2026-02-28T19:00:00.000Z");
  });

  it("uses the Karachi month when UTC is still in the previous month", () => {
    // 1 April 03:00 Karachi is 31 March 22:00 UTC: April has begun in Karachi
    const at = new Date("2026-03-31T22:00:00Z");
    expect(iso(startOfKarachiMonth(at))).toBe("2026-03-31T19:00:00.000Z");
  });

  it("starts the year on 1 January at 00:00 Karachi time", () => {
    expect(iso(startOfKarachiYear(earlyMorning))).toBe("2025-12-31T19:00:00.000Z");
    // 1 January 01:00 Karachi is 31 December 20:00 UTC: the new year has begun in Karachi
    expect(iso(startOfKarachiYear(new Date("2026-12-31T20:00:00Z")))).toBe(
      "2026-12-31T19:00:00.000Z",
    );
  });

  describe("reportPeriodStart", () => {
    const now = new Date("2026-03-15T10:00:00Z");

    it.each([
      ["daily", "2026-03-14T19:00:00.000Z"],
      ["weekly", "2026-03-08T10:00:00.000Z"],
      ["monthly", "2026-02-28T19:00:00.000Z"],
      ["yearly", "2025-12-31T19:00:00.000Z"],
    ])("%s starts at %s", (period, expected) => {
      expect(iso(reportPeriodStart(period, now))).toBe(expected);
    });

    it("counts a custom or missing period as monthly, as before", () => {
      expect(iso(reportPeriodStart("custom", now))).toBe("2026-02-28T19:00:00.000Z");
      expect(iso(reportPeriodStart(undefined, now))).toBe("2026-02-28T19:00:00.000Z");
    });
  });
});
