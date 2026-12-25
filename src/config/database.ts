import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import type { Prisma } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import logger from "@utils/logger.js";
import { markDbActivity } from "@utils/db-activity.js";

/**
 * Prisma Client Singleton
 * Uses PostgreSQL adapter for standard connections (no WebSocket required)
 */
/**
 * Spec 059 (D-02): per-query limit in milliseconds, from `DATABASE_QUERY_TIMEOUT_MS`. Default 20 s: far above any
 * real query here, short enough that a stalled database turns into errors rather than requests that never end.
 * `0` turns the limit off.
 */
export const DEFAULT_QUERY_TIMEOUT_MS = 20_000;
export const queryTimeoutMs = (env: NodeJS.ProcessEnv = process.env): number | undefined => {
  const raw = env.DATABASE_QUERY_TIMEOUT_MS?.trim();
  if (!raw) return DEFAULT_QUERY_TIMEOUT_MS;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_QUERY_TIMEOUT_MS;
  return parsed === 0 ? undefined : parsed;
};

/** How long a request waits for a database connection. */
const CONNECTION_TIMEOUT_MS = 10_000;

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
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (this.instance) return this.instance;
    }

    this.connecting = true;

    try {
      // Prefer DATABASE_URL at RUNTIME, falling back to DIRECT_URL so a deployment
      // that defines only one of the two still works.
      //
      // The split, for Neon specifically:
      //  · DATABASE_URL — the pooled host (`-pooler`, PgBouncer). Right for a
      //    long-lived server that opens its own pg Pool: PgBouncer multiplexes
      //    server-side connections instead of every worker holding 20 open.
      //  · DIRECT_URL — the unpooled host. Required by Prisma Migrate, which needs
      //    session-level behaviour that transaction pooling does not offer.
      //
      // Migrations are unaffected by this preference either way: the Prisma CLI reads
      // its URL from `prisma.config.ts`, which still resolves DIRECT_URL first.
      const databaseUrl = process.env.DATABASE_URL || process.env.DIRECT_URL;
      if (!databaseUrl) {
        logger.error("Neither DATABASE_URL nor DIRECT_URL environment variable is set");
        throw new Error("Database connection URL not configured");
      }

      logger.info("Initializing database connection...", {
        hasUrl: !!databaseUrl,
        urlPrefix: databaseUrl.substring(0, 20),
        usingDatabaseUrl: !!process.env.DATABASE_URL,
        // Makes the pooled/direct decision visible without printing the credential.
        // A "-pooler" host is the expected value in production.
        pooled: /-pooler\./.test(databaseUrl),
      });

      // Pool sizing is per **process**, and a run that starts several of them (a Jest
      // worker per suite, or a fleet of app workers) multiplies it: three workers at the
      // old fixed 20 exhausted a small Postgres and surfaced as "Connection terminated
      // due to connection timeout" in whichever suite lost the race. Configurable so an
      // environment can size the pool to its database — tests set `DATABASE_POOL_MAX`
      // small, production leaves it at the default.
      const parsedPoolMax = Number.parseInt(process.env.DATABASE_POOL_MAX ?? "", 10);
      const poolMax = Number.isFinite(parsedPoolMax) && parsedPoolMax > 0 ? parsedPoolMax : 20;

      // Create PostgreSQL connection pool with optimized settings
      this.pool = new pg.Pool({
        connectionString: databaseUrl,
        max: poolMax, // Maximum pool size
        min: Math.min(2, poolMax), // Minimum pool size (keep connections warm)
        idleTimeoutMillis: 30000, // Close idle connections after 30s
        connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
        allowExitOnIdle: false, // Keep pool alive
        // Spec 059 (D-02): a query on an already-open connection had no time limit, so while the database stalled
        // every request hung until it came back. `query_timeout` is enforced by the driver in this process (it is
        // NOT a startup parameter: Neon's pooled endpoint refuses `statement_timeout` at connect, which would break
        // every connection). A timed-out query fails; `pool.query` then drops that connection instead of reusing it.
        query_timeout: queryTimeoutMs(),
        keepAlive: true, // notice connections the network has silently dropped
      });

      // Lets the metrics scrape tell "database is awake anyway" from "scraping would wake it".
      this.pool.on("acquire", markDbActivity);

      // Create PostgreSQL adapter
      const adapter = new PrismaPg(this.pool);

      // Create Prisma Client with PostgreSQL adapter
      // Typed as the general options so the client keeps the plain `PrismaClient` type used across the app. The
      // types therefore still list `brandId` on a product: a query that needs it must ask (`select` or
      // `omit: { brandId: false }`), or it gets `undefined`.
      const clientOptions: Prisma.PrismaClientOptions = {
        adapter,
        // Spec 052: product rows are returned by cart, order, wishlist and other queries; a hidden brand must not
        // show through them. Queries that need the brand select the relation (src/services/product-brand.ts).
        omit: { product: { brandId: true } },
        // Spec 071 §6: Prisma's own 2 s is shorter than Neon needs to wake, so the first transaction after a quiet
        // time failed. As long as the pool waits for a connection.
        transactionOptions: { maxWait: CONNECTION_TIMEOUT_MS },
        log:
          process.env.NODE_ENV === "development"
            ? ["query", "info", "warn", "error"]
            : ["error", "warn"],
      };
      this.instance = new PrismaClient(clientOptions);

      // Note: Prisma middleware ($use) is not compatible with adapters
      // Retry logic and slow query detection can be implemented at the service layer if needed

      // Connect with timeout. The timer is cleared either way: left pending, it keeps the process alive for 30 s.
      let connectTimer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          this.instance.$connect(),
          new Promise((_, reject) => {
            connectTimer = setTimeout(
              () => reject(new Error("Database connection timeout after 30s")),
              30000,
            );
          }),
        ]);
      } finally {
        clearTimeout(connectTimer);
      }

      // Warmup query to ensure connection pool is ready
      logger.info("Warming up database connection...");
      await this.instance.$queryRaw`SELECT 1 as warmup`;
      logger.info("Database connection warmed up");

      this.connected = true;
      logger.info("✅ Database connected successfully");

      return this.instance;
    } catch (error: unknown) {
      logger.error("❌ Database connection failed:", {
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
      throw new Error("Database not connected. Call connect() first.");
    }
    return this.instance;
  }

  public static async disconnect(): Promise<void> {
    if (this.instance) {
      await this.instance.$disconnect();
      this.instance = null;
      this.connected = false;
      logger.info("Database disconnected");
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
    // Handing out the client's own members through the proxy is the point of this lazy wrapper.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    return DatabaseClient.getInstance()[prop as keyof PrismaClient];
  },
});
