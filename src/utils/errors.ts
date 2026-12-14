import { HTTP_STATUS, ERROR_CODES } from "./constants.js";

/**
 * Base API Error class
 */
export class ApiError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
    public details?: unknown,
    public isOperational = true,
  ) {
    super(message);
    this.name = this.constructor.name;
    Error.captureStackTrace(this, this.constructor);
  }
}

/**
 * 400 Bad Request
 */
export class BadRequestError extends ApiError {
  constructor(
    message = "Bad Request",
    code: string = ERROR_CODES.INVALID_INPUT,
    details?: unknown,
  ) {
    super(HTTP_STATUS.BAD_REQUEST, code, message, details);
  }
}

/**
 * 401 Unauthorized
 */
export class UnauthorizedError extends ApiError {
  constructor(
    message = "Unauthorized",
    code: string = ERROR_CODES.UNAUTHORIZED,
    details?: unknown,
  ) {
    super(HTTP_STATUS.UNAUTHORIZED, code, message, details);
  }
}

/**
 * 403 Forbidden
 */
export class ForbiddenError extends ApiError {
  constructor(message = "Forbidden", code = ERROR_CODES.FORBIDDEN, details?: unknown) {
    super(HTTP_STATUS.FORBIDDEN, code, message, details);
  }
}

/**
 * 404 Not Found
 */
export class NotFoundError extends ApiError {
  constructor(message = "Resource not found", code = ERROR_CODES.NOT_FOUND, details?: unknown) {
    super(HTTP_STATUS.NOT_FOUND, code, message, details);
  }
}

/**
 * 409 Conflict
 */
export class ConflictError extends ApiError {
  constructor(
    message = "Resource already exists",
    code = ERROR_CODES.ALREADY_EXISTS,
    details?: unknown,
  ) {
    super(HTTP_STATUS.CONFLICT, code, message, details);
  }
}

/**
 * 422 Validation Error
 */
export class ValidationError extends ApiError {
  constructor(message = "Validation failed", details?: unknown) {
    super(HTTP_STATUS.UNPROCESSABLE_ENTITY, ERROR_CODES.VALIDATION_ERROR, message, details);
  }
}

/**
 * 429 Too Many Requests
 */
export class RateLimitError extends ApiError {
  constructor(message = "Too many requests", details?: unknown) {
    super(HTTP_STATUS.TOO_MANY_REQUESTS, ERROR_CODES.RATE_LIMIT_EXCEEDED, message, details);
  }
}

/**
 * 500 Internal Server Error
 */
export class InternalServerError extends ApiError {
  constructor(
    message = "Internal server error",
    code = ERROR_CODES.INTERNAL_ERROR,
    details?: unknown,
  ) {
    super(HTTP_STATUS.INTERNAL_SERVER_ERROR, code, message, details, false);
  }
}
