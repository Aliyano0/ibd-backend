import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import logger from '@utils/logger.js';
import { isRetryableError } from '@utils/retry.js';
import type { PrismaMiddlewareParams, PrismaMiddlewareNext } from '../types/common.js';

/**
 * Prisma Client Singleton
 * Uses PostgreSQL adapter for standard connections (no WebSocket required)
 */
class DatabaseClient {
  private static instance: PrismaClient | null = null;
  private static pool: pg.Pool | null = null;
  private static connecting = false;
  private static connected = false;

  private constructor() {
    // Private constructor to prevent direct instantiation
  }

  public static async connect(): Promise<PrismaClient> {
    if (this.instance && this.connected) {
      return this.instance;
    }

    if (this.connecting) {
      // Wait for existing connection attempt
      while (this.connecting) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      if (this.instance) return this.instance;
    }

    this.connecting = true;

    try {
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

      // Create PostgreSQL connection pool with optimized settings
      this.pool = new pg.Pool({
        connectionString: databaseUrl,
        max: 20, // Maximum pool size
        min: 2, // Minimum pool size (keep connections warm)
        idleTimeoutMillis: 30000, // Close idle connections after 30s
        connectionTimeoutMillis: 10000, // Wait 10s for new connection
        allowExitOnIdle: false, // Keep pool alive
      });

      // Create PostgreSQL adapter
      const adapter = new PrismaPg(this.pool);

      // Create Prisma Client with PostgreSQL adapter
      this.instance = new PrismaClient({
        adapter,
        log: process.env.NODE_ENV === 'development'
          ? ['query', 'info', 'warn', 'error']
          : ['error', 'warn'],
      });

      // Note: Prisma middleware ($use) is not compatible with adapters
      // Retry logic and slow query detection can be implemented at the service layer if needed

      // Connect with timeout
      await Promise.race([
        this.instance.$connect(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Database connection timeout after 30s')), 30000)
        ),
      ]);

      // Warmup query to ensure connection pool is ready
      logger.info('Warming up database connection...');
      await this.instance.$queryRaw`SELECT 1 as warmup`;
      logger.info('Database connection warmed up');

      this.connected = true;
      logger.info('✅ Database connected successfully');

      return this.instance;
    } catch (error: unknown) {
      logger.error('❌ Database connection failed:', {
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });

      // Clean up failed instance
      if (this.instance) {
        await this.instance.$disconnect().catch(() => {});
        this.instance = null;
      }
      if (this.pool) {
        await this.pool.end().catch(() => {});
        this.pool = null;
      }

      throw error;
    } finally {
      this.connecting = false;
    }
  }

  public static getInstance(): PrismaClient {
    if (!this.instance || !this.connected) {
      throw new Error('Database not connected. Call connect() first.');
    }
    return this.instance;
  }

  public static async disconnect(): Promise<void> {
    if (this.instance) {
      await this.instance.$disconnect();
      this.instance = null;
      this.connected = false;
      logger.info('Database disconnected');
    }
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }
}

// Export class for connection management in server.ts
export default DatabaseClient;

// Export prisma instance - will be initialized when connect() is called
export const prisma = new Proxy({} as PrismaClient, {
  get(_, prop) {
    return DatabaseClient.getInstance()[prop as keyof PrismaClient];
  },
});
