import express, { type Express } from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import 'dotenv/config';
import { errorHandler, notFoundHandler } from '@middleware/error.middleware.js';
import {
  requestIdMiddleware,
  httpLogger,
  requestLogger,
  performanceLogger,
  errorRequestLogger,
} from '@middleware/logging.middleware.js';
import { APP_CONFIG } from '@utils/constants.js';
import healthRoutes from '@routes/health.routes.js';
import authRoutes from '@routes/auth.routes.js';
import productRoutes from '@routes/product.routes.js';
import cartRoutes from '@routes/cart.routes.js';
import orderRoutes from '@routes/order.routes.js';
import reviewRoutes from '@routes/review.routes.js';
import promoCodeRoutes from '@routes/promoCode.routes.js';
import shippingMethodRoutes from '@routes/shippingMethod.routes.js';
import csrfRoutes from '@routes/csrf.routes.js';
import adminRoutes from '@routes/admin.routes.js';
import webhookRoutes from '@routes/webhook.routes.js';

/**
 * Create and configure Express application
 */
export const createApp = (): Express => {
  const app = express();

  // Trust proxy (for rate limiting behind reverse proxy)
  app.set('trust proxy', 1);

  // Request ID middleware (must be first to track all requests)
  app.use(requestIdMiddleware);

  // HTTP request logging with Morgan
  app.use(httpLogger);

  // Enhanced request logging with Winston
  app.use(requestLogger);

  // Performance monitoring
  app.use(performanceLogger);

  // CORS configuration - Support multiple origins
  // IMPORTANT: CORS must be configured BEFORE helmet to ensure proper header handling
  const allowedOrigins = [
    'http://localhost:3000',
    'http://localhost:3001',
    'https://ibd-frontend-tau.vercel.app',
    'https://iqbalbookdepot.com',
    'https://www.iqbalbookdepot.com',
    process.env.FRONTEND_URL,
  ].filter((origin): origin is string => Boolean(origin)); // Type-safe filter

  // Manual CORS handling for Express 5 compatibility
  app.use((req, res, next) => {
    const origin = req.headers.origin;

    // Check if origin is allowed
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }

    // Handle preflight OPTIONS request
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,PUT,PATCH,POST,DELETE');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-CSRF-Token');
      res.setHeader('Access-Control-Max-Age', '600');
      res.status(200).end();
      return;
    }

    next();
  });

  // Security middleware (after CORS)
  app.use(helmet());

  // Body parsing middleware
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // Cookie parser middleware (for Google OAuth cookies)
  app.use(cookieParser());

  // API Routes
  const apiPrefix = `/api/${process.env.API_VERSION || APP_CONFIG.API_VERSION}`;

  // Health check routes
  app.use(`${apiPrefix}/health`, healthRoutes);

  // CSRF token endpoint
  app.use(`${apiPrefix}`, csrfRoutes);

  // Webhook routes (public, verified via signature)
  app.use(`${apiPrefix}/webhooks`, webhookRoutes);

  // Authentication routes
  app.use(`${apiPrefix}/auth`, authRoutes);

  // Product routes (includes categories, products, variants, images, specs, inventory)
  app.use(`${apiPrefix}`, productRoutes);

  // Cart routes
  app.use(`${apiPrefix}`, cartRoutes);

  // Order routes
  app.use(`${apiPrefix}`, orderRoutes);

  // Review routes
  app.use(`${apiPrefix}`, reviewRoutes);

  // Promo code routes
  app.use(`${apiPrefix}`, promoCodeRoutes);

  // Shipping method routes
  app.use(`${apiPrefix}/shipping-methods`, shippingMethodRoutes);

  // Admin routes
  app.use(`${apiPrefix}/admin`, adminRoutes);

  // 404 handler - must be after all routes
  app.use(notFoundHandler);

  // Error request logger - must be before error handler
  app.use(errorRequestLogger);

  // Global error handler - must be last
  app.use(errorHandler);

  return app;
};




