import express, { type Express } from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import "dotenv/config";
import { errorHandler, notFoundHandler } from "@middleware/error.middleware.js";
import {
  requestIdMiddleware,
  httpLogger,
  requestLogger,
  performanceLogger,
  errorRequestLogger,
} from "@middleware/logging.middleware.js";
import { apiRateLimiter } from "@middleware/rateLimit.middleware.js";
import { captureRawBody } from "@middleware/raw-body.middleware.js";
import { internalSignature } from "@middleware/internal-signature.middleware.js";
import { httpMetrics } from "@utils/http-metrics.middleware.js";
import { clearPublicCacheOnWrite } from "@utils/public-cache.js";
import { refreshListingPricesOnWrite } from "@utils/listing-price-hook.js";
import { APP_CONFIG } from "@utils/constants.js";
import healthRoutes from "@routes/health.routes.js";
import authRoutes from "@routes/auth.routes.js";
import userRoutes from "@routes/user.routes.js";
import productRoutes from "@routes/product.routes.js";
import cartRoutes from "@routes/cart.routes.js";
import orderRoutes from "@routes/order.routes.js";
import paymentRoutes from "@routes/payment.routes.js";
import reviewRoutes from "@routes/review.routes.js";
import promoCodeRoutes from "@routes/promoCode.routes.js";
import shippingMethodRoutes from "@routes/shippingMethod.routes.js";
import inquiryRoutes from "@routes/inquiry.routes.js";
import storeSettingsRoutes from "@routes/store-settings.routes.js";
import csrfRoutes from "@routes/csrf.routes.js";
import adminRoutes from "@routes/admin.routes.js";
import webhookRoutes from "@routes/webhook.routes.js";
import metricsRoutes from "@routes/metrics.routes.js";
import { initializeJobs } from "@jobs/index.js";

/**
 * Create and configure Express application
 * Updated: 2026-08-15 - Manual CORS implementation for Express 5 compatibility
 */
export const createApp = (): Express => {
  const app = express();

  // Trust proxy (for rate limiting behind reverse proxy)
  app.set("trust proxy", 1);

  // Request ID middleware (must be first to track all requests)
  app.use(requestIdMiddleware);

  // HTTP request logging with Morgan
  app.use(httpLogger);

  // Enhanced request logging with Winston
  app.use(requestLogger);

  // Performance monitoring
  app.use(performanceLogger);

  // Security middleware
  app.use(helmet());

  // Prometheus scrape endpoint (spec 041 §13) and HTTP RED metrics (spec 043 §5) are mounted
  // **here**, above CORS and the body parsers, which is earlier than either strictly needs to be.
  //
  // `/metrics` is outside `/api/v1`, so scraping is neither rate-limited nor CSRF-checked; it is
  // bearer-token protected and returns 404 without `METRICS_TOKEN` (fail closed).
  //
  // The scrape route goes FIRST so that httpMetrics does not count itself: 1460 scrapes/day of
  // self-traffic would otherwise land in the RED rate, the p95 latency and — worst of all — the
  // in-flight gauge, so the API's own health would be partly a function of how often Cloud polls.
  app.use("/metrics", metricsRoutes);
  app.use(httpMetrics);

  // CORS configuration - Support multiple origins
  const allowedOrigins = [
    "http://localhost:3000",
    "http://localhost:3001",
    "https://ibd-frontend-tau.vercel.app",
    "https://iqbalbookdepot.com",
    "https://www.iqbalbookdepot.com",
    process.env.FRONTEND_URL,
  ].filter((origin): origin is string => Boolean(origin));

  const corsOptions = {
    origin: allowedOrigins, // Use array directly instead of callback
    credentials: true,
    optionsSuccessStatus: 200,
  };
  app.use(cors(corsOptions));

  // Body parsing middleware.
  //
  // H1 (Spec 041 §7.1): `captureRawBody` retains the raw bytes so webhook HMACs
  // are checked against exactly what XPay sent, rather than a re-serialization of
  // the parsed object. It is the global parser on purpose — an `express.raw()`
  // mounted on the webhook route later would receive an empty stream.
  // Spec 053 §7: the largest legitimate bodies are the 50-item bulk variant and
  // category writes (short names/SKUs and a handful of URLs) — well under 1 MB.
  // 2 MB leaves generous headroom while bounding anonymous memory abuse.
  app.use(express.json({ limit: "2mb", verify: captureRawBody }));
  app.use(express.urlencoded({ extended: true, limit: "2mb" }));

  // Cookie parser middleware (for Google OAuth cookies)
  app.use(cookieParser());

  // API Routes
  const apiPrefix = `/api/${process.env.API_VERSION || APP_CONFIG.API_VERSION}`;

  // Spec 051: calls must be signed by the storefront (INTERNAL_API_SIGNATURE_MODE=off|log|enforce; off until a
  // secret is configured). It needs the raw body captured above, and it runs before every limiter because a signed
  // visitor call replaces `req.ip` with the visitor's own address; without it all storefront traffic shares the
  // storefront server's IP.
  app.use(internalSignature({ apiPrefix }));

  // Global API rate limiter (RATE_LIMITS.API → 100 requests/min per IP).
  // `skipSuccessfulRequests: true`, so only FAILING requests are counted: normal
  // browsing/checkout is unaffected, while 404-scanning, credential probing and
  // other enumeration floods are bounded. The endpoint-specific limiters (auth,
  // receipts, drafts, guest tracking) layer on top of this for tighter caps.
  app.use(apiPrefix, apiRateLimiter);

  // Spec 050: a successful write (admin edit, order, review…) empties the public catalogue cache,
  // so the next storefront read sees the change. Logins, carts and profile writes are exempt.
  app.use(clearPublicCacheOnWrite(apiPrefix));
  // Spec 057 §7.4: product, category and brand edits can change which sale reaches a product.
  app.use(refreshListingPricesOnWrite(apiPrefix));

  // Health check routes
  app.use(`${apiPrefix}/health`, healthRoutes);

  // CSRF token endpoint
  app.use(`${apiPrefix}`, csrfRoutes);

  // Webhook routes (public, verified via signature)
  app.use(`${apiPrefix}/webhooks`, webhookRoutes);

  // Authentication routes
  app.use(`${apiPrefix}/auth`, authRoutes);

  // User profile, address book, wishlist and draft recovery (Spec 040).
  // NOTE: these routes were previously mounted ONLY by `src/routes/index.ts`, an
  // aggregator that app.ts never imported — so `/api/v1/users/*` was never
  // registered and every profile/address call 404'd. Mounting it here is what
  // activates the feature; the dead aggregator has been removed.
  app.use(`${apiPrefix}/users`, userRoutes);

  // Product routes (includes categories, products, variants, images, specs, inventory)
  app.use(`${apiPrefix}`, productRoutes);

  // Cart routes
  app.use(`${apiPrefix}`, cartRoutes);

  // Order routes
  app.use(`${apiPrefix}`, orderRoutes);

  // Payment routes (bank transfer receipts + admin verification, Spec 023)
  app.use(`${apiPrefix}`, paymentRoutes);

  // Review routes
  app.use(`${apiPrefix}`, reviewRoutes);

  // Promo code routes
  app.use(`${apiPrefix}`, promoCodeRoutes);

  // Shipping method routes
  app.use(`${apiPrefix}/shipping-methods`, shippingMethodRoutes);

  // Bulk-order / school-list inquiries (spec 045)
  app.use(`${apiPrefix}/inquiries`, inquiryRoutes);
  app.use(`${apiPrefix}/store-settings`, storeSettingsRoutes);

  // Admin routes
  app.use(`${apiPrefix}/admin`, adminRoutes);

  // 404 handler - must be after all routes
  app.use(notFoundHandler);

  // Error request logger - must be before error handler
  app.use(errorRequestLogger);

  // Global error handler - must be last
  app.use(errorHandler);

  // Scheduled jobs (Spec 023: abandoned cart emails + cleanup)
  initializeJobs();

  return app;
};
