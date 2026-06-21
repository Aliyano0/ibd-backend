import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaNeon } from '@prisma/adapter-neon';
import logger from '@utils/logger.js';

/**
 * Prisma Client Singleton with Neon Adapter
 * For Prisma 7 with Neon serverless database
 */
class DatabaseClient {
  private static instance: PrismaClient | null = null;

  private constructor() {
    // Private constructor to prevent direct instantiation
  }

  public static getInstance(): PrismaClient {
    if (!DatabaseClient.instance) {
      // Verify DATABASE_URL is set
      const databaseUrl = process.env.DATABASE_URL;
      if (!databaseUrl) {
        logger.error('DATABASE_URL environment variable is not set');
        throw new Error('DATABASE_URL environment variable is not set');
      }

      logger.info('Initializing database connection...', {
        hasUrl: !!databaseUrl,
        urlPrefix: databaseUrl.substring(0, 20),
      });

      // Create Neon adapter with connection string (adapter manages the pool internally)
      const adapter = new PrismaNeon({ connectionString: databaseUrl });

      // Create Prisma Client with adapter
      DatabaseClient.instance = new PrismaClient({
        adapter,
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
