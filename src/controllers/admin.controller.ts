import type { Request, Response, NextFunction } from "express";
import * as adminService from "@services/admin.service.js";
import { sendSuccess } from "@utils/response.js";
import { getStringParam } from "@utils/request.js";
import { getDashboardOverview as getOverview } from "@services/dashboard-overview.service.js";
import type {
  DashboardStatsQuery,
  UserListQuery,
  UpdateUserRoleData,
  UpdateUserStatusData,
  LowStockQuery,
} from "@validators/admin.validator.js";
import {
  dashboardStatsQuerySchema,
  reportsQuerySchema,
  userListQuerySchema,
} from "@validators/admin.validator.js";

/**
 * Dashboard overview — needs-attention counts, today, trend, recent orders (admin + moderator, spec 048)
 */
export const getDashboardOverview = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const days = (req.query as { days?: string }).days === "30" ? 30 : 7;
    sendSuccess(res, await getOverview(days));
  } catch (error) {
    next(error);
  }
};

/**
 * Get dashboard statistics
 */
export const getDashboardStats = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    // Parsed here too: `validate()` leaves the query as text, and the stats need real dates (spec 061 D1)
    const query: DashboardStatsQuery = dashboardStatsQuerySchema.parse(req.query);
    const stats = await adminService.getDashboardStats(query);
    sendSuccess(res, stats);
  } catch (error) {
    next(error);
  }
};

/**
 * Get low stock products
 */
export const getLowStockProducts = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const query = req.query as unknown as LowStockQuery;
    const result = await adminService.getLowStockProducts(query);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/**
 * Get all users
 */
export const getUsers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    // Parsed here too: `validate()` leaves the query as text, and `isActive` must reach Prisma as a boolean
    const query: UserListQuery = userListQuerySchema.parse(req.query);
    const result = await adminService.getUsers(query);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/**
 * Update user role
 */
export const updateUserRole = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "user ID");
    const data = req.body as UpdateUserRoleData;
    const user = await adminService.updateUserRole(id, data);
    sendSuccess(res, user, "User role updated successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Update user status
 */
export const updateUserStatus = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "user ID");
    const data = req.body as UpdateUserStatusData;
    const user = await adminService.updateUserStatus(id, data);
    sendSuccess(res, user, "User status updated successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Generate reports
 */
export const generateReports = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    // Parsed here too: `validate()` leaves the query as text, and the reports need real dates
    const query = reportsQuerySchema.parse(req.query);

    let report;
    switch (query.type) {
      case "sales":
        report = await adminService.generateSalesReport(query);
        break;
      case "inventory":
        report = await adminService.generateInventoryReport();
        break;
      case "customers":
        report = await adminService.generateCustomerReport(query);
        break;
      default:
        throw new Error("Invalid report type");
    }

    // If CSV format requested, convert to CSV
    if (query.format === "csv") {
      // For now, return JSON with a note about CSV conversion
      // In production, you'd convert the data to CSV format
      sendSuccess(res, { ...report, note: "CSV export to be implemented" });
    } else {
      sendSuccess(res, report);
    }
  } catch (error) {
    next(error);
  }
};
