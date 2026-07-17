import rateLimit from 'express-rate-limit';
import { RATE_LIMITS } from '@utils/constants.js';

/**
 * Rate limiter for registration endpoint
 * Very restrictive to prevent bot spam
 */
export const registerRateLimiter = rateLimit({
  windowMs: RATE_LIMITS.REGISTER.WINDOW_MS,
  max: RATE_LIMITS.REGISTER.MAX_REQUESTS,
  message: {
    success: false,
    message: 'Too many registration attempts. Please try again later.',
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      details: {
        retryAfter: Math.ceil(RATE_LIMITS.REGISTER.WINDOW_MS / 1000),
      },
    },
  },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false, // Count all attempts
  skipFailedRequests: false, // Count failed attempts too
});

/**
 * Rate limiter for authentication endpoints
 * More restrictive to prevent brute force attacks
 */
export const authRateLimiter = rateLimit({
  windowMs: RATE_LIMITS.AUTH.WINDOW_MS,
  max: RATE_LIMITS.AUTH.MAX_REQUESTS,
  message: {
    success: false,
    message: 'Too many authentication attempts. Please try again later.',
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      details: {
        retryAfter: Math.ceil(RATE_LIMITS.AUTH.WINDOW_MS / 1000),
      },
    },
  },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
});

/**
 * Rate limiter for general API endpoints
 */
export const apiRateLimiter = rateLimit({
  windowMs: RATE_LIMITS.API.WINDOW_MS,
  max: RATE_LIMITS.API.MAX_REQUESTS,
  message: {
    success: false,
    message: 'Too many requests. Please try again later.',
    error: {
      code: 'RATE_LIMIT_EXCEEDED',
      details: {
        retryAfter: Math.ceil(RATE_LIMITS.API.WINDOW_MS / 1000),
      },
    },
  },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
});
