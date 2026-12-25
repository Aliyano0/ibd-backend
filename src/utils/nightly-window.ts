/**
 * The one time of night when background work may wake the database (spec 073).
 *
 * Neon stops 5 minutes after the last query. The nightly jobs all start within 5 minutes, so together they wake it once a day.
 * Four in the morning, Pakistan time: quiet, and late enough that a cart left by 22:00 gets its reminder the same night.
 *
 * Always give node-cron {@link NIGHTLY_TIMEZONE}: the server's own clock is UTC, where "2 AM" was 7 in the morning here.
 */
export const NIGHTLY_HOUR = 4;
export const NIGHTLY_TIMEZONE = "Asia/Karachi";

/** Cron expression for `minute` past the nightly hour. */
export const nightlyAt = (minute: number): string => `${minute} ${NIGHTLY_HOUR} * * *`;

/** Pakistan is 5 hours ahead of UTC all year. */
const KARACHI_OFFSET_MS = 5 * 60 * 60 * 1000;

/** The first minute of the nightly hour, whatever the server's own time zone. */
export const isNightlyStart = (now: Date): boolean => {
  const karachi = new Date(now.getTime() + KARACHI_OFFSET_MS);
  return karachi.getUTCHours() === NIGHTLY_HOUR && karachi.getUTCMinutes() === 0;
};
