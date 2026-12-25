import type { Request } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { hashToken } from "@utils/token-hash.js";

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
const RATE_LIMIT_EXCEEDED = "RATE_LIMIT_EXCEEDED";

const rateLimitBody = (message: string, windowMs: number) => ({
  success: false,
  message,
  error: {
    code: RATE_LIMIT_EXCEEDED,
    details: { retryAfter: Math.ceil(windowMs / 1000) }, // seconds
  },
});

const FIFTEEN_MINUTES = 15 * 60 * 1000;

// Spec 053 §4: with a custom key generator, use upstream's IPv6-aware helper so
// addresses in the same /56 share a bucket instead of each getting a fresh one.
const visitorIp = (req: Request): string =>
  ipKeyGenerator(req.ip ?? req.socket.remoteAddress ?? "unknown", 56);

/** `req.body` is `any` in Express 5; read it as unknown so the key stays typed. */
const bodyString = (req: Request, field: string): string => {
  const body: unknown = req.body;
  if (typeof body !== "object" || body === null) return "";
  const value = (body as Record<string, unknown>)[field];
  return typeof value === "string" ? value : "";
};

const emailOf = (req: Request): string => bodyString(req, "email").trim().toLowerCase();

/**
 * Rate limiter for guest order tracking
 * Prevents enumeration attacks and abuse
 */
export const guestOrderTrackingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // 5 requests per window
  message: rateLimitBody(
    "Too many order tracking attempts. Please try again in 15 minutes.",
    15 * 60 * 1000,
  ),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
});

/**
 * Second guard for guest order tracking (spec 046): per *email address*, counting only failures.
 * The short order number is guessable in principle (576,000 codes), so the lookup is also limited per
 * target email — an attacker rotating IPs cannot keep guessing codes against one customer's address.
 * Successful lookups do not count, so a customer who finds their order is never locked out.
 */
export const guestOrderTrackingEmailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10, // 10 failed lookups per email per hour
  keyGenerator: (req) => {
    const email = emailOf(req); // spec 053 §4: typed body access
    // No usable email → fall back to a shared bucket; the per-IP limiter and the validator handle that case.
    return email ? `track-email:${email}` : "track-email:none";
  },
  validate: { keyGeneratorIpFallback: false },
  message: rateLimitBody(
    "Too many order tracking attempts for this email. Please try again in an hour, or message us on WhatsApp.",
    60 * 60 * 1000,
  ),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
});

/**
 * Rate limiters for bulk-order / school-list inquiries (spec 045).
 * An hourly burst limit plus a daily cap: the form is public and sends the owner an email,
 * so it must not be usable to flood their inbox.
 */
export const inquiryLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5,
  message: rateLimitBody(
    "Too many requests. Please try again in an hour, or message us on WhatsApp.",
    60 * 60 * 1000,
  ),
  standardHeaders: true,
  legacyHeaders: false,
});

export const inquiryDailyLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000, // 24 hours
  max: 20,
  message: rateLimitBody(
    "Daily request limit reached. Please message us on WhatsApp instead.",
    24 * 60 * 60 * 1000,
  ),
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Spec 056 §6 — public review-invite lookup and submission: 10 per 15 minutes per IP.
 * The token stays in the request body; only the IP is used as the bucket key.
 */
export const reviewInviteLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  // Spec 072: 10 stopped an order of ten products, and phones on one network share an address. The token cannot be
  // guessed, so this only has to stop floods.
  max: 30,
  keyGenerator: (req) => visitorIp(req),
  validate: { keyGeneratorIpFallback: false },
  message: rateLimitBody(
    "Too many review requests. Please try again in 15 minutes.",
    FIFTEEN_MINUTES,
  ),
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter for guest order creation
 * Prevents spam and abuse
 */
export const guestOrderCreationLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000, // 24 hours
  max: 10, // 10 orders per day per IP (increased from spec's 3 for usability)
  message: rateLimitBody(
    "Order limit reached. Please try again tomorrow or contact support.",
    24 * 60 * 60 * 1000,
  ),
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => !!req.user, // Skip for authenticated users
});

/**
 * Rate limiter for price quotes (spec 057 §8). A quote runs on every cart change, so the limit is generous; it only
 * stops a script from using the endpoint as a free price scraper.
 */
export const quoteLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 300,
  message: rateLimitBody("Too many price checks. Please try again shortly.", FIFTEEN_MINUTES),
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Promo-code guessing through the quote (spec 057 §8): the same 10 tries per 15 minutes as
 * `POST /promo-codes/validate`. A quote that carries a code the server accepts is handed back its try
 * (`res.locals.promoCodeAccepted`), so re-quoting a valid code after every cart change never runs out.
 */
export const quotePromoGuessLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 10,
  message: rateLimitBody("Too many promo code attempts. Please try again later.", FIFTEEN_MINUTES),
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => bodyString(req, "promoCode").trim() === "",
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req, res) => res.locals.promoCodeAccepted === true,
});

/**
 * Rate limiter for payment receipt pre-uploads (Spec 023)
 * Bounds Cloudinary storage abuse from anonymous uploads
 */
export const receiptUploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10, // 10 uploads per hour per IP
  message: rateLimitBody("Too many receipt uploads. Please try again in an hour.", 60 * 60 * 1000),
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
    "Too many receipt re-uploads. Please try again in an hour.",
    60 * 60 * 1000,
  ),
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter for guest "email me my saved checkout" requests (Spec 040 §7)
 *
 * Tight on purpose: each accepted request sends an email, so this is the
 * throttle that stops the endpoint becoming an email relay. 3/hour per IP.
 */
export const draftLinkLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3, // 3 link requests per hour per IP
  message: rateLimitBody("Too many link requests. Please try again in an hour.", 60 * 60 * 1000),
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter for XPay PaymentIntent creation (Spec 041 §5.6)
 *
 * 20/hour per IP, **skipped for authenticated users**: every call triggers an
 * outbound XPay API request, and anonymous callers are the abuse vector. The
 * per-order attempt cap (B1) is the second, independent guard — this one bounds
 * an attacker spreading across many orders, that one bounds one order.
 *
 * The route must run `optionalAuthenticate` **before** this middleware so `skip`
 * can see `req.user` (same ordering rule as draftOrderLimiter).
 */
export const xpayIntentLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 20,
  message: rateLimitBody(
    "Too many payment attempts. Please wait a while and try again, or use Cash on Delivery.",
    60 * 60 * 1000,
  ),
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => !!req.user, // Guests only
});

/**
 * Rate limiter for the XPay status endpoints (Spec 041 §5.6)
 *
 * 40/min: comfortably above what UI polling needs (~24 polls per payment over
 * 60s), while still bounding enumeration of payment intent ids.
 */
export const xpayStatusLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 40,
  message: rateLimitBody("Too many status checks. Please slow down.", 60 * 1000),
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter for the XPay webhook receiver (Spec 041 §5.6)
 *
 * **Deliberately generous — 300/min.** A limiter must never be the reason a
 * payment notification is dropped: the HMAC signature is the real gate, and
 * rejecting a legitimate notification would strand a paid order. This only
 * bounds a flood.
 */
export const xpayWebhookLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 300,
  message: rateLimitBody("Webhook rate limit exceeded.", 60 * 1000),
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter for draft order creation (Spec 023 · amended by Spec 040 §5)
 *
 * **Guest-only (5/hour per IP).** The spam vector this guard exists for is the
 * anonymous draft → abandoned-cart email path, so authenticated customers are
 * never counted (`skip` below) — their draft only ever emails their own account
 * address, and a single legitimate checkout produces several saves (3s debounce
 * per payload change plus a `beforeunload`/`visibilitychange` beacon). Counting
 * customers against this cap is what broke abandoned-checkout recovery with a 429
 * (spec 039 · TC-044/TC-045); the 5/hour figure is now what bounds guest abuse
 * while leaving normal signed-in usage unconstrained.
 *
 * The route must run `optionalAuthenticate` **before** this middleware so `skip`
 * can see `req.user` (`routes/payment.routes.ts`).
 */
export const draftOrderLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5, // 5 guest draft saves per hour per IP
  message: rateLimitBody("Too many draft saves. Please try again in an hour.", 60 * 60 * 1000),
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => !!req.user, // Guests only — authenticated saves are not counted
});

// ── Spec 053 §4: limits on the routes that had none ────────────────────────────
// Many Pakistani mobile users share one address, so login counts FAILURES and
// combines the address with the email. The bare-IP login cap is the second, wider net.

export const loginEmailLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 5,
  keyGenerator: (req) => `login:${visitorIp(req)}:${emailOf(req)}`,
  validate: { keyGeneratorIpFallback: false },
  skipSuccessfulRequests: true,
  message: rateLimitBody(
    "Too many failed logins for this email. Please try again in 15 minutes.",
    FIFTEEN_MINUTES,
  ),
  standardHeaders: true,
  legacyHeaders: false,
});

export const loginIpLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 30,
  skipSuccessfulRequests: true,
  message: rateLimitBody(
    "Too many failed logins from this network. Please try again in 15 minutes.",
    FIFTEEN_MINUTES,
  ),
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Spec 065: the exchange of a Google sign-in code. Only refused attempts count, so a real sign-in is never held up,
 * while someone trying codes is stopped. (A code is 256 bits; this is a second wall, not the first.)
 */
export const oauthExchangeLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 30,
  skipSuccessfulRequests: true,
  message: rateLimitBody(
    "Too many failed sign-in attempts from this network. Please try again in 15 minutes.",
    FIFTEEN_MINUTES,
  ),
  standardHeaders: true,
  legacyHeaders: false,
});

export const verifyEmailLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 10,
  message: rateLimitBody(
    "Too many verification attempts. Please try again in 15 minutes.",
    FIFTEEN_MINUTES,
  ),
  standardHeaders: true,
  legacyHeaders: false,
});

export const resetPasswordLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 10,
  message: rateLimitBody(
    "Too many reset attempts. Please try again in 15 minutes.",
    FIFTEEN_MINUTES,
  ),
  standardHeaders: true,
  legacyHeaders: false,
});

export const changePasswordLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 5,
  keyGenerator: (req) => `change-password:${req.user?.id ?? "guest"}`,
  validate: { keyGeneratorIpFallback: false },
  skipSuccessfulRequests: true,
  message: rateLimitBody(
    "Too many failed password changes. Please try again in 15 minutes.",
    FIFTEEN_MINUTES,
  ),
  standardHeaders: true,
  legacyHeaders: false,
});

/** Spec 054 §5: staff manual-order creation, per user. */
export const manualOrderLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 30,
  keyGenerator: (req) => `manual-order:${req.user?.id ?? "guest"}`,
  validate: { keyGeneratorIpFallback: false },
  skipSuccessfulRequests: true,
  message: rateLimitBody(
    "Too many orders created. Please try again in 15 minutes.",
    FIFTEEN_MINUTES,
  ),
  standardHeaders: true,
  legacyHeaders: false,
});

/** Spec 072 §5: review links made by staff, per user. */
export const reviewLinkLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 30,
  keyGenerator: (req) => `review-link:${req.user?.id ?? "guest"}`,
  validate: { keyGeneratorIpFallback: false },
  message: rateLimitBody(
    "Too many review links made. Please try again in 15 minutes.",
    FIFTEEN_MINUTES,
  ),
  standardHeaders: true,
  legacyHeaders: false,
});

export const refreshLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  // Each call a page makes with an access token that ran out renews it by itself, so 60 stopped a busy admin
  // (spec 071 §6). This is only a stop for a loop.
  max: 600,
  // The storefront may call refresh without a visitor IP, so the token is the key.
  keyGenerator: (req) => `refresh:${hashToken(bodyString(req, "refreshToken"))}`,
  validate: { keyGeneratorIpFallback: false },
  message: rateLimitBody(
    "Too many token refreshes. Please try again in 15 minutes.",
    FIFTEEN_MINUTES,
  ),
  standardHeaders: true,
  legacyHeaders: false,
});

export const draftReadLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 30,
  message: rateLimitBody(
    "Too many saved-checkout reads. Please try again in 15 minutes.",
    FIFTEEN_MINUTES,
  ),
  standardHeaders: true,
  legacyHeaders: false,
});
