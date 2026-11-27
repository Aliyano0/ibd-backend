import morgan from "morgan";
import { v4 as uuidv4 } from "uuid";
import type { Request, Response, NextFunction } from "express";
import logger from "@utils/logger.js";
import DatabaseClient from "@config/database.js";
import { ipForLog } from "@utils/ip-for-log.js";

// Track if this is the first request after server start
let firstRequestProcessed = false;
const serverStartTime = Date.now();

/**
 * Add request ID to all requests for tracing
 */
export const requestIdMiddleware = (req: Request, _res: Response, next: NextFunction): void => {
  req.id = uuidv4();
  next();
};

/**
 * Morgan stream to integrate with Winston logger
 */
const morganStream = {
  write: (message: string) => {
    // Remove trailing newline from morgan message
    logger.http(message.trim());
  },
};

/**
 * Custom Morgan token for request ID
 */
morgan.token("request-id", (req: Request) => req.id || "no-id");

/** The client address as it may be logged: hashed when IP_HASH_SECRET is set (spec 051). */
morgan.token("client-ip", (req: Request) => ipForLog(req.ip) ?? "-");

/**
 * Development format: detailed with colors
 */
export const developmentFormat =
  ":method :url :status :response-time ms - :res[content-length] [:request-id]";

/**
 * Production format: structured JSON-like format
 */
export const productionFormat =
  ':request-id :client-ip :method :url :status :res[content-length] :response-time ms ":user-agent"';

/**
 * Skip health check logs in production to reduce noise
 */
const shouldSkipLogging = (req: Request, _res: Response): boolean => {
  const skipPaths = ["/api/v1/health", "/health", "/ping"];
  return process.env.NODE_ENV === "production" && skipPaths.includes(req.path);
};

/**
 * HTTP Request logger using Morgan
 */
export const httpLogger = morgan(
  process.env.NODE_ENV === "production" ? productionFormat : developmentFormat,
  {
    stream: morganStream,
    skip: shouldSkipLogging,
  },
);

/**
 * Enhanced request logging middleware with additional context
 */
export const requestLogger = (req: Request, res: Response, next: NextFunction): void => {
  const startTime = Date.now();
  const isFirstRequest = !firstRequestProcessed;
  const timeSinceStart = Date.now() - serverStartTime;

  // Check database connection status
  let dbConnected: boolean;
  try {
    DatabaseClient.getInstance();
    dbConnected = true;
  } catch {
    dbConnected = false;
  }

  // Log incoming request with details
  logger.info("Incoming request", {
    requestId: req.id,
    method: req.method,
    path: req.path,
    query: Object.keys(req.query).length > 0 ? req.query : undefined,
    ip: ipForLog(req.ip),
    userAgent: req.get("user-agent"),
    contentType: req.get("content-type"),
    contentLength: req.get("content-length"),
    isFirstRequest,
    timeSinceServerStart: `${timeSinceStart}ms`,
    dbConnected,
  });

  // Mark first request as processed
  if (!firstRequestProcessed) {
    firstRequestProcessed = true;
    logger.info("First request processed", {
      requestId: req.id,
      timeSinceServerStart: `${timeSinceStart}ms`,
      path: req.path,
    });
  }

  // Capture response finish event
  res.on("finish", () => {
    const duration = Date.now() - startTime;
    const logLevel = res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info";

    logger[logLevel]("Request completed", {
      requestId: req.id,
      method: req.method,
      path: req.path,
      statusCode: res.statusCode,
      duration: `${duration}ms`,
      contentLength: res.get("content-length"),
      isFirstRequest,
    });

    // Log warning if first request took too long
    if (isFirstRequest && duration > 3000) {
      logger.warn("First request was slow", {
        requestId: req.id,
        duration: `${duration}ms`,
        recommendation: "Consider implementing connection warmup or caching",
      });
    }
  });

  next();
};

/**
 * Performance monitoring middleware
 * Logs slow requests (> 1000ms)
 */
export const performanceLogger = (req: Request, res: Response, next: NextFunction): void => {
  const startTime = Date.now();

  res.on("finish", () => {
    const duration = Date.now() - startTime;

    // Log slow requests
    if (duration > 1000) {
      logger.warn("Slow request detected", {
        requestId: req.id,
        method: req.method,
        path: req.path,
        duration: `${duration}ms`,
        statusCode: res.statusCode,
      });
    }

    // Log very slow requests with higher severity
    if (duration > 5000) {
      logger.error("Very slow request detected", {
        requestId: req.id,
        method: req.method,
        path: req.path,
        duration: `${duration}ms`,
        statusCode: res.statusCode,
        warning: "Performance issue detected - investigate this endpoint",
      });
    }
  });

  next();
};

/**
 * Error request logger
 * Logs detailed information about failed requests
 */
export const errorRequestLogger = (
  err: Error,
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  logger.error("Request error", {
    requestId: req.id,
    method: req.method,
    path: req.path,
    error: {
      name: err.name,
      message: err.message,
      stack: process.env.NODE_ENV === "development" ? err.stack : undefined,
    },
    ip: ipForLog(req.ip),
    userAgent: req.get("user-agent"),
  });

  next(err);
};

// Extend Express Request type to include request ID
declare global {
  namespace Express {
    interface Request {
      id?: string;
    }
  }
}
