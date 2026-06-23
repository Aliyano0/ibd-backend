import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import logger from '@utils/logger.js';

/**
 * Prisma Client Singleton
 * Uses DIRECT_URL for standard PostgreSQL connections (no WebSocket required)
 */
class DatabaseClient {
  private static instance: PrismaClient | null = null;

  private constructor() {
    // Private constructor to prevent direct instantiation
  }

  public static getInstance(): PrismaClient {
    if (!DatabaseClient.instance) {
      // Use DIRECT_URL for standard PostgreSQL, fallback to DATABASE_URL
      const databaseUrl = process.env.DIRECT_URL || process.env.DATABASE_URL;
      if (!databaseUrl) {
        logger.error('Neither DIRECT_URL nor DATABASE_URL environment variable is set');
        throw new Error('Database connection URL not configured');
      }

      logger.info('Initializing database connection...', {
        hasUrl: !!databaseUrl,
        urlPrefix: databaseUrl.substring(0, 20),
        usingDirectUrl: !!process.env.DIRECT_URL,
      });

      // Create Prisma Client (uses DIRECT_URL from prisma.config.ts)
      DatabaseClient.instance = new PrismaClient({
        log: process.env.NODE_ENV === 'development'
          ? ['query', 'info', 'warn', 'error']
          : ['error'],
      });

      // Test connection on startup
      DatabaseClient.instance.$connect()
        .then(() => {
          logger.info('✅ Database connected successfully');
        })
        .catch((error: unknown) => {
          logger.error('❌ Database connection failed:', error);
          process.exit(1);
        });
    }

    return DatabaseClient.instance;
  }

  public static async disconnect(): Promise<void> {
    if (DatabaseClient.instance) {
      await DatabaseClient.instance.$disconnect();
      DatabaseClient.instance = null;
      logger.info('Database disconnected');
    }
  }
}

// Export singleton instance
export const prisma = DatabaseClient.getInstance();

// Graceful shutdown handler
process.on('beforeExit', async () => {
  await DatabaseClient.disconnect();
});
