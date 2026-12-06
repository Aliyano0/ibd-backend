import { z } from "zod";

const PLAIN_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A report date. A plain day (`2025-01-31`) means that whole day in Karachi (UTC+5, no daylight saving), the days the
 * dashboard counts in: `time` is its first instant for a start and its last for an end. A date with a time is taken
 * as written.
 */
export const reportDate = (time: string) =>
  z
    .preprocess(
      (value) => {
        if (typeof value !== "string" || !PLAIN_DAY.test(value)) return value;
        // `new Date` rolls an impossible day over (30 February becomes 2 March): refuse it instead
        const day = new Date(`${value}T00:00:00Z`);
        const real = !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value);
        return new Date(real ? `${value}T${time}+05:00` : Number.NaN);
      },
      z.coerce.date({ message: "Invalid date" }),
    )
    .optional();
