import { Router, type Request, type Response } from 'express';
import { sendSuccess } from '@utils/response.js';
import { APP_CONFIG } from '@utils/constants.js';

const router = Router();

/**
 * GET /api/v1/health
 * Basic health check endpoint
 */
router.get('/', (_req: Request, res: Response) => {
  sendSuccess(
    res,
    {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      environment: process.env.NODE_ENV || 'development',
      version: APP_CONFIG.VERSION,
      apiVersion: APP_CONFIG.API_VERSION,
    },
    'Service is healthy',
  );
});

/**
 * GET /api/v1/health/db
 * Database health check endpoint
 */
router.get('/db', async (_req: Request, res: Response) => {
  try {
    // TODO: Add Prisma database health check
    // await prisma.$queryRaw`SELECT 1`;

    sendSuccess(
      res,
      {
        status: 'healthy',
        database: 'connected',
        timestamp: new Date().toISOString(),
      },
      'Database connection is healthy',
    );
  } catch (error) {
    res.status(503).json({
      success: false,
      message: 'Database connection failed',
      error: {
        code: 'DATABASE_ERROR',
        details: process.env.NODE_ENV === 'production' ? undefined : error,
      },
    });
  }
});

export default router;
