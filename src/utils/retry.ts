import logger from "./logger.js";

interface RetryOptions {
  maxAttempts?: number;
  delayMs?: number;
  backoffMultiplier?: number;
  maxDelayMs?: number;
  onRetry?: (attempt: number, error: Error) => void;
}

/**
 * Retry a function with exponential backoff
 */
export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const {
    maxAttempts = 3,
    delayMs = 100,
    backoffMultiplier = 2,
    maxDelayMs = 5000,
    onRetry,
  } = options;

  let lastError: Error;
  let currentDelay = delayMs;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error as Error;

      if (attempt === maxAttempts) {
        break;
      }

      // Call onRetry callback if provided
      if (onRetry) {
        onRetry(attempt, lastError);
      }

      // Wait with exponential backoff
      await new Promise((resolve) => setTimeout(resolve, Math.min(currentDelay, maxDelayMs)));
      currentDelay *= backoffMultiplier;
    }
  }

  throw lastError!;
}

/**
 * Check if an error is retryable (transient database errors)
 */
export function isRetryableError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  const retryableMessages = [
    "connection timeout",
    "connection refused",
    "ECONNREFUSED",
    "ETIMEDOUT",
    "ENOTFOUND",
    "connection lost",
    "server closed",
    "deadlock",
    "lock timeout",
    "serialization failure",
  ];

  const errorMessage = error.message.toLowerCase();
  return retryableMessages.some((msg) => errorMessage.includes(msg));
}

/**
 * Retry database query with automatic retry on transient errors
 */
export async function retryDatabaseQuery<T>(
  queryFn: () => Promise<T>,
  queryName: string = "query",
): Promise<T> {
  return retryWithBackoff(queryFn, {
    maxAttempts: 3,
    delayMs: 200,
    backoffMultiplier: 2,
    maxDelayMs: 2000,
    onRetry: (attempt, error) => {
      if (isRetryableError(error)) {
        logger.warn(`Retrying ${queryName} (attempt ${attempt}/3)`, {
          error: error.message,
        });
      } else {
        // Non-retryable error, throw immediately
        throw error;
      }
    },
  });
}
