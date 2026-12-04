/**
 * Product list cache key (spec 045 §Pre-existing bug).
 *
 * `getProductsOptimized` caches each list for 5 minutes under a key built from the query. The key
 * left out two filters the query really applies:
 *
 *   - `locallyManufactured` — a request for the locally-made products and a request for the plain
 *     list shared one cache entry, so whichever came first was served to the other
 *     (`GET /products?page=1&limit=9` answered "4 products" after one locally-made request);
 *   - `includeInactive`      — a request that asked for soft-deleted products filled the entry the
 *     public list then read from.
 *
 * Nothing sent `locallyManufactured` to this endpoint until the homepage "Locally made" collection
 * did, so the gap was latent. The database is replaced with a stub: no real DB is needed.
 */

import type { ProductQuery } from "@validators/product.validator.js";
import { jest, describe, it, expect, beforeEach } from "@jest/globals";

// See tests/unit/xpay-sweep-containment.test.ts for why `unstable_mockModule` + a dynamic import
// is the form that intercepts in this repo's ESM setup. The factory is self-contained on purpose.
const findMany = jest.fn(async (args: { where: Record<string, unknown> }) => [
  // Like the real query, each row carries its active variants (summarised into `variantOptions`).
  { id: "p1", marker: JSON.stringify(args.where), variants: [] },
]);
const count = jest.fn(async () => 1);

jest.unstable_mockModule("@config/database.js", () => ({
  prisma: {
    product: {
      findMany: (args: Parameters<typeof findMany>[0]) => findMany(args),
      count: () => count(),
    },
    category: { findMany: async () => [] },
    // Sale pricing reads the timed-sales switch on every list read (spec 057); off by default.
    storeSetting: { findMany: async () => [] },
  },
}));

const { getProductsOptimized } = await import("@services/product.service.optimized.js");
const { cache } = await import("@utils/cache.js");

const base = { page: "1", limit: "9" } as ProductQuery;
const where = (result: { products: object[] }) =>
  JSON.parse((result.products[0] as { marker: string }).marker) as Record<string, unknown>;

describe("product list cache key", () => {
  beforeEach(() => {
    cache.clear();
    findMany.mockClear();
    count.mockClear();
  });

  it("does not serve a locally-made list for the plain list (and vice versa)", async () => {
    const local = await getProductsOptimized({ ...base, locallyManufactured: "true" });
    const plain = await getProductsOptimized(base);

    expect(findMany).toHaveBeenCalledTimes(2); // two distinct queries, not one cached answer
    expect(where(local).locallyManufactured).toBe(true);
    expect(where(plain).locallyManufactured).toBeUndefined();
  });

  it("does not serve an include-inactive list to the public list", async () => {
    const withInactive = await getProductsOptimized({ ...base, includeInactive: "true" });
    const publicList = await getProductsOptimized(base);

    expect(findMany).toHaveBeenCalledTimes(2);
    expect(where(withInactive).isActive).toBeUndefined(); // includes soft-deleted products
    expect(where(publicList).isActive).toBe(true); //          the public list never does
  });

  it("keeps `locallyManufactured=true` and `=false` apart", async () => {
    const yes = await getProductsOptimized({ ...base, locallyManufactured: "true" });
    const no = await getProductsOptimized({ ...base, locallyManufactured: "false" });

    expect(findMany).toHaveBeenCalledTimes(2);
    expect(where(yes).locallyManufactured).toBe(true);
    expect(where(no).locallyManufactured).toBe(false);
  });

  it("still caches an identical query (the cache itself keeps working)", async () => {
    await getProductsOptimized({ ...base, locallyManufactured: "true" });
    await getProductsOptimized({ ...base, locallyManufactured: "true" });

    expect(findMany).toHaveBeenCalledTimes(1);
  });

  // Spec 052: a missing brand in the key would serve one brand's products for another.
  it("keeps each brand selection apart", async () => {
    await getProductsOptimized(base);
    await getProductsOptimized({ ...base, brand: "dollar" });
    await getProductsOptimized({ ...base, brand: "piano" });
    await getProductsOptimized({ ...base, brand: "dollar,piano" });
    // Nothing usable in it still means "filtered": it must not read the unfiltered entry.
    await getProductsOptimized({ ...base, brand: "%%" });

    expect(findMany).toHaveBeenCalledTimes(5);
  });

  it("uses one entry for the same brands in another order or case", async () => {
    await getProductsOptimized({ ...base, brand: "dollar,piano" });
    await getProductsOptimized({ ...base, brand: "Piano,dollar,piano" });

    expect(findMany).toHaveBeenCalledTimes(1);
  });
});
