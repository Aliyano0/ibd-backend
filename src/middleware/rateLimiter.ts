import rateLimit from 'express-rate-limit';

/**
 * Shared 429 response shape for the API rate limiters.
 *
 * express-rate-limit replies via `res.send(message)`: a plain string is sent as
 * `text/html`, which breaks JSON clients — `response.json()` then throws a
 * SyntaxError and the raw parser text used to surface in the UI. Using the
 * standard API error envelope keeps every 429 machine-readable, so the frontend
 * can render a friendly "try again in X minutes" message from
 * `details.retryAfter` (mirrors the `Retry-After` header express-rate-limit
 * already sends).
 */
const RATE_LIMIT_EXCEEDED = 'RATE_LIMIT_EXCEEDED';

const rateLimitBody = (message: string, windowMs: number) => ({
  success: false,
  message,
  error: {
    code: RATE_LIMIT_EXCEEDED,
    details: { retryAfter: Math.ceil(windowMs / 1000) }, // seconds
  },
});

/**
 * Rate limiter for guest order tracking
 * Prevents enumeration attacks and abuse
 */
export const guestOrderTrackingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // 5 requests per window
  message: rateLimitBody(
    'Too many order tracking attempts. Please try again in 15 minutes.',
    15 * 60 * 1000
  ),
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
  message: rateLimitBody(
    'Order limit reached. Please try again tomorrow or contact support.',
    24 * 60 * 60 * 1000
  ),
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => !!req.user, // Skip for authenticated users
});

/**
 * Rate limiter for payment receipt pre-uploads (Spec 023)
 * Bounds Cloudinary storage abuse from anonymous uploads
 */
export const receiptUploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10, // 10 uploads per hour per IP
  message: rateLimitBody(
    'Too many receipt uploads. Please try again in an hour.',
    60 * 60 * 1000
  ),
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter for receipt re-uploads after rejection (Spec 023)
 */
export const receiptReUploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5, // 5 re-uploads per hour per IP
  message: rateLimitBody(
    'Too many receipt re-uploads. Please try again in an hour.',
    60 * 60 * 1000
  ),
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter for draft order creation (Spec 023)
 * Prevents email-spam vector: anonymous draft creation triggers recovery emails
 */
export const draftOrderLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5, // 5 drafts per hour per IP
  message: rateLimitBody(
    'Too many draft saves. Please try again in an hour.',
    60 * 60 * 1000
  ),
  standardHeaders: true,
  legacyHeaders: false,
});
