import { z } from "zod";

// Dashboard stats query parameters
export const dashboardStatsQuerySchema = z.object({
  period: z.enum(["daily", "weekly", "monthly", "yearly"]).optional().default("monthly"),
  startDate: z.coerce.date().optional(),
  endDate: z.coerce.date().optional(),
});

export type DashboardStatsQuery = z.infer<typeof dashboardStatsQuerySchema>;

// Dashboard overview (spec 048): trend length in days
export const dashboardOverviewQuerySchema = z.object({
  days: z.enum(["7", "30"]).optional().default("7"),
});

const PLAIN_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A report date. A plain day (`2025-01-31`) means that whole day in Karachi (UTC+5, no daylight saving), the days the
 * dashboard counts in: `time` is its first instant for a start and its last for an end. A date with a time is taken
 * as written.
 */
const reportDate = (time: string) =>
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

// Reports query parameters
export const reportsQuerySchema = z.object({
  type: z.enum(["sales", "inventory", "customers"]),
  period: z.enum(["daily", "weekly", "monthly", "custom"]).optional().default("monthly"),
  startDate: reportDate("00:00:00.000"),
  endDate: reportDate("23:59:59.999"),
  format: z.enum(["json", "csv"]).optional().default("json"),
});

export type ReportsQuery = z.infer<typeof reportsQuerySchema>;

// User list query parameters
export const userListQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
  search: z.string().optional(),
  role: z.enum(["USER", "ADMIN", "MODERATOR"]).optional(),
  isActive: z.coerce.boolean().optional(),
  sortBy: z.string().optional().default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).optional().default("desc"),
});

export type UserListQuery = z.infer<typeof userListQuerySchema>;

// Update user role
export const updateUserRoleSchema = z.object({
  role: z.enum(["USER", "ADMIN", "MODERATOR"]),
});

export type UpdateUserRoleData = z.infer<typeof updateUserRoleSchema>;

// Update user status
export const updateUserStatusSchema = z.object({
  isActive: z.boolean(),
});

export type UpdateUserStatusData = z.infer<typeof updateUserStatusSchema>;

// Low stock query parameters
export const lowStockQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
  threshold: z.coerce.number().int().positive().optional(),
});

export type LowStockQuery = z.infer<typeof lowStockQuerySchema>;
