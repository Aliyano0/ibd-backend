/**
 * Karachi days (UTC+5, no daylight saving): the days the shop owner counts in (spec 048).
 * The server runs in UTC in production, where a plain `new Date(y, m, d)` day starts at 05:00 Karachi time.
 */
export const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;

/** 00:00 Karachi time of the day containing `at`, as a real instant. */
export const startOfKarachiDay = (at: Date): Date =>
  new Date(Math.floor((at.getTime() + PKT_OFFSET_MS) / DAY_MS) * DAY_MS - PKT_OFFSET_MS);

/** 00:00 Karachi time on the 1st of the month containing `at`. */
export const startOfKarachiMonth = (at: Date): Date => {
  const karachi = new Date(at.getTime() + PKT_OFFSET_MS);
  return new Date(Date.UTC(karachi.getUTCFullYear(), karachi.getUTCMonth(), 1) - PKT_OFFSET_MS);
};

/** 00:00 Karachi time on 1 January of the year containing `at`. */
export const startOfKarachiYear = (at: Date): Date => {
  const karachi = new Date(at.getTime() + PKT_OFFSET_MS);
  return new Date(Date.UTC(karachi.getUTCFullYear(), 0, 1) - PKT_OFFSET_MS);
};

/** `YYYY-MM-DD` of a Karachi day (the bucket label). */
export const karachiDayLabel = (at: Date): string =>
  new Date(at.getTime() + PKT_OFFSET_MS).toISOString().slice(0, 10);

/**
 * Where a report period starts (spec 061 D4). `weekly` is the last 7 × 24 hours, as before; the others start at
 * 00:00 Karachi time. An unknown period counts as `monthly`.
 */
export const reportPeriodStart = (period: string | undefined, now: Date): Date => {
  switch (period) {
    case "daily":
      return startOfKarachiDay(now);
    case "weekly":
      return new Date(now.getTime() - 7 * DAY_MS);
    case "yearly":
      return startOfKarachiYear(now);
    default:
      return startOfKarachiMonth(now);
  }
};
