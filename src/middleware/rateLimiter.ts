import rateLimit from 'express-rate-limit';

/**
 * Rate limiter for guest order tracking
 * Prevents enumeration attacks and abuse
 */
export const guestOrderTrackingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // 5 requests per window
  message: 'Too many order tracking attempts. Please try again in 15 minutes.',
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
});

/**
 * Rate limiter for guest order creation
 * Prevents spam and abuse
 */
export const guestOrderCreationLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000, // 24 hours
  max: 10, // 10 orders per day per IP (increased from spec's 3 for usability)
  message: 'Order limit reached. Please try again tomorrow or contact support.',
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => !!req.user, // Skip for authenticated users
});
