import express, { type Express } from 'express';
import helmet from 'helmet';
import cors from 'cors';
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
import adminRoutes from '@routes/admin.routes.js';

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

  // Security middleware
  app.use(helmet());

  // CORS configuration
  const corsOptions = {
    origin: process.env.FRONTEND_URL || 'http://localhost:3000',
    credentials: true,
    optionsSuccessStatus: 200,
  };
  app.use(cors(corsOptions));

  // Body parsing middleware
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // API Routes
  const apiPrefix = `/api/${process.env.API_VERSION || APP_CONFIG.API_VERSION}`;

  // Health check routes
  app.use(`${apiPrefix}/health`, healthRoutes);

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




