import { z } from "zod";
import { orderFilterFields } from "./shared/order-filter-fields.js";
import { reportDate } from "./shared/report-date.js";

// Dashboard stats query parameters
export const dashboardStatsQuerySchema = z.object({
  period: z.enum(["daily", "weekly", "monthly", "yearly"]).optional().default("monthly"),
  startDate: reportDate("00:00:00.000"),
  endDate: reportDate("23:59:59.999"),
});

export type DashboardStatsQuery = z.infer<typeof dashboardStatsQuerySchema>;

// Dashboard overview (spec 048): trend length in days
export const dashboardOverviewQuerySchema = z.object({
  days: z.enum(["7", "30"]).optional().default("7"),
});

// Dashboard "latest orders", filtered (spec 064)
export const dashboardOrdersQuerySchema = z.object(orderFilterFields);

// Reports query parameters
export const reportsQuerySchema = z.object({
  type: z.enum(["sales", "inventory", "customers"]),
  period: z.enum(["daily", "weekly", "monthly", "custom"]).optional().default("monthly"),
  startDate: reportDate("00:00:00.000"),
  endDate: reportDate("23:59:59.999"),
  format: z.enum(["json", "csv"]).optional().default("json"),
  /** Sales report only (spec 064) */
  ...orderFilterFields,
  /** CSV only: the customers, or the products, the screen is showing */
  onlyWithOrders: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
  stockStatus: z.enum(["IN_STOCK", "LOW_STOCK", "OUT_OF_STOCK"]).optional(),
});

export type ReportsQuery = z.infer<typeof reportsQuerySchema>;

// User list query parameters
export const userListQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(20),
  search: z.string().optional(),
  role: z.enum(["USER", "ADMIN", "MODERATOR"]).optional(),
  // Not `z.coerce.boolean()`: it reads the text "false" as true (spec 061 D2)
  isActive: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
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
