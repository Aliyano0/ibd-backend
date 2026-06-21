import type { Request, Response, NextFunction } from 'express';
import { ApiError } from '@utils/errors.js';
import { sendError } from '@utils/response.js';
import { HTTP_STATUS, ERROR_CODES } from '@utils/constants.js';
import logger from '@utils/logger.js';

/**
 * Global error handling middleware
 * Must be the last middleware in the chain
 */
export const errorHandler = (
  err: Error | ApiError,
  req: Request,
  res: Response,
  _next: NextFunction,
): void => {
  // Log error
  logger.error('Error occurred:', {
    error: err.message,
    stack: err.stack,
    path: req.path,
    method: req.method,
    body: req.body,
  });

  // Handle known ApiError
  if (err instanceof ApiError) {
    sendError(res, err.statusCode, err.message, err.code, err.details);
    return;
  }

  // Handle Prisma errors
  if (err.name === 'PrismaClientKnownRequestError') {
    sendError(res, HTTP_STATUS.BAD_REQUEST, 'Database error occurred', ERROR_CODES.DATABASE_ERROR);
    return;
  }

  // Handle validation errors (from Zod or other validators)
  if (err.name === 'ZodError') {
    sendError(res, HTTP_STATUS.UNPROCESSABLE_ENTITY, 'Validation failed', ERROR_CODES.VALIDATION_ERROR, err);
    return;
  }

  // Handle JWT errors
  if (err.name === 'JsonWebTokenError') {
    sendError(res, HTTP_STATUS.UNAUTHORIZED, 'Invalid token', ERROR_CODES.TOKEN_INVALID);
    return;
  }

  if (err.name === 'TokenExpiredError') {
    sendError(res, HTTP_STATUS.UNAUTHORIZED, 'Token expired', ERROR_CODES.TOKEN_EXPIRED);
    return;
  }

  // Handle unknown errors
  const message = process.env.NODE_ENV === 'production'
    ? 'Internal server error'
    : err.message;

  sendError(
    res,
    HTTP_STATUS.INTERNAL_SERVER_ERROR,
    message,
    ERROR_CODES.INTERNAL_ERROR,
    process.env.NODE_ENV === 'production' ? undefined : err.stack,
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
