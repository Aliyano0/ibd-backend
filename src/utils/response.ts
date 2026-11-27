import { type Request, type Response } from "express";
import { HTTP_STATUS } from "./constants.js";

interface ApiResponse<T = unknown> {
  success: boolean;
  message: string;
  data?: T;
  meta?: PaginationMeta;
}

interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

interface ErrorResponse {
  success: false;
  message: string;
  error: {
    code: string;
    /**
     * Spec 041 §12.5 (D2) — the support reference.
     *
     * It is the **request id and nothing else**: the same value the request is
     * already logged under, so a support conversation ("it didn't work") turns
     * into a one-line log lookup. Never a stack, never an XPay id, never an
     * internal id the customer does not own.
     *
     * Absent when no request id was assigned — i.e. `requestIdMiddleware` did not
     * run, as in a direct unit call to `sendError`. Absent is correct there; an
     * empty string would render as a blank "Reference:" line in the UI.
     */
    reference?: string;
    details?: unknown;
  };
}

/**
 * Send success response
 */
export const sendSuccess = <T>(
  res: Response,
  data: T,
  message = "Success",
  statusCode: number = HTTP_STATUS.OK,
): Response => {
  const response: ApiResponse<T> = {
    success: true,
    message,
    data,
  };
  return res.status(statusCode).json(response);
};

/**
 * Send success response with pagination
 */
export const sendSuccessWithPagination = <T>(
  res: Response,
  data: T,
  meta: PaginationMeta,
  message = "Success",
  statusCode: number = HTTP_STATUS.OK,
): Response => {
  const response: ApiResponse<T> = {
    success: true,
    message,
    data,
    meta,
  };
  return res.status(statusCode).json(response);
};

/**
 * Send created response
 */
export const sendCreated = <T>(
  res: Response,
  data: T,
  message = "Created successfully",
): Response => {
  return sendSuccess(res, data, message, HTTP_STATUS.CREATED);
};

/**
 * Send no content response
 */
export const sendNoContent = (res: Response): Response => {
  return res.status(HTTP_STATUS.NO_CONTENT).send();
};

/**
 * The request id assigned by `requestIdMiddleware` (`logging.middleware.ts`), read
 * off the response's request.
 *
 * Spec 041 §12.5 (D2) requires **every** error response to carry the request id as
 * `reference`, and there are 23 `sendError` call sites across controllers, the 404
 * handler and the error middleware. Reading it here rather than adding a parameter
 * means a caller cannot forget it, and no existing signature changes.
 *
 * Express keeps `res.req`, so this resolves for every path that reaches an error
 * response. The cast covers the one case where it does not: a request that never
 * passed through the middleware, where `id` is genuinely unset.
 */
const supportReference = (res: Response): string | undefined => {
  const requestId = (res.req as (Request & { id?: string }) | undefined)?.id;
  return requestId ? requestId : undefined;
};

/**
 * Send error response
 */
export const sendError = (
  res: Response,
  statusCode: number,
  message: string,
  code: string,
  details?: unknown,
): Response => {
  const reference = supportReference(res);

  const response: ErrorResponse = {
    success: false,
    message,
    error: {
      code,
      // Spread rather than `reference,`: the project compiles with
      // `exactOptionalPropertyTypes`, where an explicit `undefined` is not the
      // same as an absent key — and an absent key is what keeps the field out of
      // the JSON entirely.
      ...(reference ? { reference } : {}),
      details,
    },
  };
  return res.status(statusCode).json(response);
};
