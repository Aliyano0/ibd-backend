/**
 * Simple in-memory cache for product data
 * For production: Replace with Redis
 */

interface CacheItem<T> {
  data: T;
  expiry: number;
}

/**
 * Spec 059: the most entries kept at once. Keys include the visitor's query string (search, price range, page,
 * limit), so without a cap every distinct query stayed in memory for its whole TTL: the load test grew the API by
 * ~760 MB from 2,500 anonymous requests in 30 s. When full, the oldest entry is dropped (same rule as public-cache).
 */
export const MAX_CACHE_ENTRIES = 500;

export class SimpleCache {
  private cache = new Map<string, CacheItem<unknown>>();

  constructor(private readonly maxEntries: number = MAX_CACHE_ENTRIES) {}

  set<T>(key: string, data: T, ttlSeconds: number = 300): void {
    // Re-inserting moves the key to the newest position, so a busy key is not the one evicted.
    this.cache.delete(key);
    while (this.cache.size >= this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
    this.cache.set(key, {
      data,
      expiry: Date.now() + ttlSeconds * 1000,
    });
  }

  get<T>(key: string): T | null {
    const item = this.cache.get(key);

    if (!item) return null;

    // Check if expired
    if (Date.now() > item.expiry) {
      this.cache.delete(key);
      return null;
    }

    return item.data as T;
  }

  delete(key: string): void {
    this.cache.delete(key);
  }

  clear(): void {
    this.cache.clear();
  }

  // Delete keys matching pattern
  deletePattern(pattern: string): void {
    const regex = new RegExp(pattern.replace("*", ".*"));
    for (const key of this.cache.keys()) {
      if (regex.test(key)) {
        this.cache.delete(key);
      }
    }
  }

  // Get cache stats
  getStats() {
    let validCount = 0;
    let expiredCount = 0;
    const now = Date.now();

    for (const item of this.cache.values()) {
      if (now > item.expiry) {
        expiredCount++;
      } else {
        validCount++;
      }
    }

    return {
      total: this.cache.size,
      valid: validCount,
      expired: expiredCount,
    };
  }

  // Clean expired entries
  cleanExpired(): void {
    const now = Date.now();
    for (const [key, item] of this.cache.entries()) {
      if (now > item.expiry) {
        this.cache.delete(key);
      }
    }
  }
}

// Singleton instance
export const cache = new SimpleCache();

/** For tests: a separate cache with a small cap. */
export const createCache = (maxEntries?: number): SimpleCache => new SimpleCache(maxEntries);

// Auto-cleanup every 5 minutes. `unref`: housekeeping must never be what keeps the process alive (the HTTP server
// does that), or a test run that imports this module never exits.
setInterval(
  () => {
    cache.cleanExpired();
  },
  5 * 60 * 1000,
).unref();

// Helper function to generate cache keys
export const cacheKeys = {
  productList: (query: string) => `products:list:${query}`,
  productBySlug: (slug: string) => `products:slug:${slug}`,
  productById: (id: string) => `products:id:${id}`,
  categoryList: (query: string) => `categories:list:${query}`,
  categoryBySlug: (slug: string) => `categories:slug:${slug}`,
  topSellers: () => `products:top-sellers`,
};

// Helper to invalidate product-related caches
export const invalidateProductCache = (productId?: string) => {
  cache.deletePattern("products:list:*");
  cache.delete(cacheKeys.topSellers());

  if (productId) {
    cache.delete(cacheKeys.productById(productId));
    cache.deletePattern(`products:slug:*`); // Slug might have changed
  }
};

// Helper to invalidate category-related caches
export const invalidateCategoryCache = () => {
  cache.deletePattern("categories:*");
  cache.deletePattern("products:list:*"); // Products are filtered by category
};
