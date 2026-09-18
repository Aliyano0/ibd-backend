/**
 * Compact, log-safe description of an error.
 *
 * SDK errors (Cloudinary, Prisma, …) carry request context in their own
 * properties — Cloudinary's `request_options.headers.auth` holds
 * `"<api_key>:<api_secret>"`. Passing the raw error to the logger serialised
 * that secret into the log files, so every place that logs a caught error
 * should log this shape instead.
 *
 * The logger also redacts secrets globally (see utils/logger.ts); this helper is
 * the second layer, and it keeps log volume down by logging only what is
 * actionable: name, message, HTTP status and the provider's own message.
 */
export const describeError = (error: unknown): Record<string, unknown> => {
  if (!(error instanceof Error)) return { message: String(error) };

  const extra = error as unknown as {
    http_code?: number;
    httpCode?: number;
    code?: string | number;
    error?: { message?: string };
  };

  return {
    name: error.name,
    message: error.message,
    ...(extra.http_code !== undefined
      ? { httpCode: extra.http_code }
      : extra.httpCode !== undefined
        ? { httpCode: extra.httpCode }
        : {}),
    ...(extra.code !== undefined ? { code: extra.code } : {}),
    ...(extra.error?.message ? { providerMessage: extra.error.message } : {}),
  };
};
