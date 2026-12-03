import { Router, type Request, type Response } from "express";
import { sendSuccess } from "@utils/response.js";
import { APP_CONFIG } from "@utils/constants.js";
import DatabaseClient from "@config/database.js";
import logger from "@utils/logger.js";

const router = Router();

/** Spec 059 (D-02): how long `/health/db` waits for the database before answering 503. */
export const DB_HEALTH_TIMEOUT_MS = 3000;

/**
 * GET /api/v1/health
 * Basic health check endpoint
 */
router.get("/", (_req: Request, res: Response) => {
  sendSuccess(
    res,
    {
      status: "healthy",
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      environment: process.env.NODE_ENV || "development",
      version: APP_CONFIG.VERSION,
      apiVersion: APP_CONFIG.API_VERSION,
    },
    "Service is healthy",
  );
});

/**
 * GET /api/v1/health/db
 * Database health check endpoint
 */
router.get("/db", async (_req: Request, res: Response) => {
  const startTime = Date.now();

  try {
    const prisma = DatabaseClient.getInstance();

    // Execute a simple query to verify database connectivity. Spec 059 (D-02): bounded, so a stalled database
    // gives uptime checks a quick 503 instead of a request that never answers.
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        prisma.$queryRaw`SELECT 1 as health_check`,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Database did not answer within ${DB_HEALTH_TIMEOUT_MS} ms`)),
            DB_HEALTH_TIMEOUT_MS,
          );
          timer.unref();
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }

    const responseTime = Date.now() - startTime;

    logger.info("Database health check passed", { responseTime });

    sendSuccess(
      res,
      {
        status: "healthy",
        database: "connected",
        responseTime: `${responseTime}ms`,
        timestamp: new Date().toISOString(),
      },
      "Database connection is healthy",
    );
  } catch (error) {
    const responseTime = Date.now() - startTime;

    logger.error("Database health check failed", {
      error: error instanceof Error ? error.message : String(error),
      responseTime,
    });

    res.status(503).json({
      success: false,
      message: "Database connection failed",
      error: {
        code: "DATABASE_ERROR",
        responseTime: `${responseTime}ms`,
        details: process.env.NODE_ENV === "production" ? undefined : error,
      },
    });
  }
});

export default router;
