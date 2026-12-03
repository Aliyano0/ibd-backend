import type { Request, Response, NextFunction } from "express";
import multer from "multer";
import { toUploadError } from "./upload.middleware.js";
import { ApiError } from "@utils/errors.js";
import { sendError } from "@utils/response.js";
import { HTTP_STATUS, ERROR_CODES } from "@utils/constants.js";
import logger from "@utils/logger.js";
import { redactForLogs } from "@utils/log-redaction.js";
import type {
  PrismaClientKnownRequestError,
  ZodError,
  ZodIssue,
  FormattedZodError,
} from "../types/common.js";

/**
 * Global error handling middleware
 * Must be the last middleware in the chain
 */
/** Messages pg / pg-pool use when the database does not answer in time (spec 059 D-02). */
const DATABASE_TIMEOUT_MESSAGES = [
  "Connection terminated due to connection timeout",
  "timeout exceeded when trying to connect",
  "Query read timeout",
];

/** True for a database timeout, also when Prisma's driver adapter wrapped the pg error. */
export const isDatabaseTimeout = (err: unknown): boolean => {
  for (let e: unknown = err, depth = 0; e && depth < 4; depth += 1) {
    const message = (e as { message?: unknown }).message;
    if (typeof message === "string" && DATABASE_TIMEOUT_MESSAGES.some((m) => message.includes(m))) {
      return true;
    }
    e = (e as { cause?: unknown }).cause;
  }
  return false;
};

export const errorHandler = (
  err: Error | ApiError,
  req: Request,
  res: Response,
  _next: NextFunction,
): void => {
  // Log error.
  //
  // M1 (Spec 041 §7.7): `req.body` used to be logged verbatim, which wrote
  // guest-checkout details (name, email, phone, and bank-transfer receipt tokens)
  // into the log files. The PaymentIntent payload carries the same customer PII
  // by design, so the exposure would have grown with this feature.
  // `redactForLogs` keeps the shape useful for debugging while masking PII and
  // credential keys. Auth/XSRF headers are never logged by this handler at all,
  // so they cannot leak here.
  logger.error("Error occurred:", {
    requestId: req.id,
    error: err.message,
    stack: err.stack,
    path: req.path,
    method: req.method,
    body: redactForLogs(req.body),
    query: redactForLogs(req.query),
    // Spec 041 §7.7 (M1, logging & PII hygiene): the field-level cause, when there is one.
    //
    // M1 removed `req.body`/`req.query` from this log; it left the *reason* a typed
    // error was raised out too, so a rejected enum member — a client sending
    // `paymentMethod: 'XPAY'`, say — logged as a bare "Validation failed" with no hint
    // of which field failed, and the cause had to be read out of the response body or
    // the validator. `details` is already returned to the client by `sendError`, so
    // including it here (redacted, like the body above) adds no exposure the caller
    // does not already have.
    ...(err instanceof ApiError && err.details !== undefined
      ? { details: redactForLogs(err.details) }
      : {}),
  });

  // A file multer refused (too large, too many, wrong field) is the caller's mistake, not ours.
  if (err instanceof multer.MulterError) {
    const uploadError = toUploadError(err);
    sendError(res, uploadError.statusCode, uploadError.message, uploadError.code);
    return;
  }

  // Spec 053 §7: a body over the parser limit is the caller's mistake. Without
  // this branch body-parser's `entity.too.large` fell through as a 500, giving
  // clients no idea that the request was simply too big.
  const parseError = err as Error & { type?: string; status?: number; statusCode?: number };
  if (
    parseError.type === "entity.too.large" ||
    parseError.status === HTTP_STATUS.PAYLOAD_TOO_LARGE ||
    parseError.statusCode === HTTP_STATUS.PAYLOAD_TOO_LARGE
  ) {
    sendError(
      res,
      HTTP_STATUS.PAYLOAD_TOO_LARGE,
      "Request body is too large",
      ERROR_CODES.PAYLOAD_TOO_LARGE,
    );
    return;
  }

  // Spec 059: a body that is not valid JSON, or a URL with broken %-encoding (`/products/%E0%A4%A`), is the
  // caller's mistake as well. Both fell through as a 500, so junk traffic counted as server errors on the
  // 5xx alerts and leaked the parser's message in development.
  if (parseError.type === "entity.parse.failed" || err instanceof URIError) {
    sendError(
      res,
      HTTP_STATUS.BAD_REQUEST,
      "The request could not be read",
      ERROR_CODES.INVALID_INPUT,
    );
    return;
  }

  // Spec 059 (D-02): the database did not answer in time (the pool's connect timeout or the driver's
  // `query_timeout`). That is "try again shortly", not a bug: 503 lets alerts tell it apart from a code fault.
  if (isDatabaseTimeout(err)) {
    sendError(
      res,
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      "The service is busy. Please try again in a moment.",
      ERROR_CODES.SERVICE_UNAVAILABLE,
    );
    return;
  }

  // Handle known ApiError
  if (err instanceof ApiError) {
    sendError(res, err.statusCode, err.message, err.code, err.details);
    return;
  }

  // Handle Prisma errors with detailed mapping
  if (err.name === "PrismaClientKnownRequestError") {
    const prismaError = err as PrismaClientKnownRequestError;

    switch (prismaError.code) {
      case "P2002": {
        // Unique constraint violation
        const field = prismaError.meta?.target?.[0] || "field";
        sendError(
          res,
          HTTP_STATUS.CONFLICT,
          `A record with this ${field} already exists`,
          ERROR_CODES.DUPLICATE_ENTRY,
          { field, value: prismaError.meta?.target },
        );
        return;
      }

      case "P2025": // Record not found
        sendError(
          res,
          HTTP_STATUS.NOT_FOUND,
          "The requested record was not found",
          ERROR_CODES.NOT_FOUND,
        );
        return;

      case "P2003": // Foreign key constraint failed
        sendError(
          res,
          HTTP_STATUS.BAD_REQUEST,
          "Related record not found",
          ERROR_CODES.INVALID_INPUT,
          { field: prismaError.meta?.field_name },
        );
        return;

      case "P2014": // Invalid relation
        sendError(
          res,
          HTTP_STATUS.BAD_REQUEST,
          "Invalid relationship between records",
          ERROR_CODES.INVALID_INPUT,
        );
        return;

      default:
        sendError(
          res,
          HTTP_STATUS.BAD_REQUEST,
          "Database operation failed",
          ERROR_CODES.DATABASE_ERROR,
          process.env.NODE_ENV === "development" ? { code: prismaError.code } : undefined,
        );
        return;
    }
  }

  // Handle Prisma validation errors
  if (err.name === "PrismaClientValidationError") {
    sendError(res, HTTP_STATUS.BAD_REQUEST, "Invalid data provided", ERROR_CODES.VALIDATION_ERROR);
    return;
  }

  // Handle validation errors (from Zod or other validators)
  if (err.name === "ZodError") {
    const zodError = err as ZodError;
    const formattedErrors: FormattedZodError[] = zodError.errors.map((e: ZodIssue) => ({
      field: e.path.join("."),
      message: e.message,
    }));

    sendError(
      res,
      HTTP_STATUS.UNPROCESSABLE_ENTITY,
      "Validation failed",
      ERROR_CODES.VALIDATION_ERROR,
      formattedErrors,
    );
    return;
  }

  // Handle JWT errors
  if (err.name === "JsonWebTokenError") {
    sendError(res, HTTP_STATUS.UNAUTHORIZED, "Invalid token", ERROR_CODES.TOKEN_INVALID);
    return;
  }

  if (err.name === "TokenExpiredError") {
    sendError(res, HTTP_STATUS.UNAUTHORIZED, "Token expired", ERROR_CODES.TOKEN_EXPIRED);
    return;
  }

  // Handle unknown errors
  const message = process.env.NODE_ENV === "production" ? "Internal server error" : err.message;

  sendError(
    res,
    HTTP_STATUS.INTERNAL_SERVER_ERROR,
    message,
    ERROR_CODES.INTERNAL_ERROR,
    process.env.NODE_ENV === "production" ? undefined : err.stack,
  );
};

/**
 * Handle 404 - Route not found
 */
export const notFoundHandler = (req: Request, res: Response): void => {
  sendError(
    res,
    HTTP_STATUS.NOT_FOUND,
    `Route ${req.method} ${req.path} not found`,
    ERROR_CODES.NOT_FOUND,
  );
};
