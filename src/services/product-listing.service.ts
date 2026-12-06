/**
 * The product list and the product page (public reads). Admin and write operations are in `product.service.ts`;
 * the list filters are in `product-filters.ts`.
 *
 * 1. Selective field fetching (select vs include)
 * 2. In-memory caching with TTL
 */

import { generatePaginationMeta } from "@utils/pagination.js";
import { prisma } from "@config/database.js";
import { cache, cacheKeys, invalidateProductCache } from "@utils/cache.js";
import type { Prisma } from "@prisma/client";
import type { ProductQuery } from "@validators/product.validator.js";
import { buildProductWhere } from "@services/product-filters.js";
import {
  productBrandSelect,
  presentPublicBrand,
  presentStaffBrand,
} from "@services/product-brand.js";
import { parseBrandSlugs } from "@utils/brand-filter.js";
import { isTimedSalesEnabled, type SalePricingInput } from "@services/pricing.service.js";
import { withSalePricingDetail, withSalePricingList } from "@services/product-sale-pricing.js";
import {
  activeVariantPrices,
  summarizeVariantOptions,
  withVariantOptions,
} from "@services/variant-selection.js";

// Cache TTLs (in seconds)
const CACHE_TTL = {
  PRODUCT_LIST: 300, // 5 minutes
  PRODUCT_DETAIL: 600, // 10 minutes
  TOP_SELLERS: 3600, // 1 hour
};

/**
 * What the caches below hold: the answer without sale pricing, plus the few fields needed to price it.
 * Sale pricing is added on every read (spec 057 §5.1), so a switch, edit or archive shows at once and an
 * ended sale is never served from a cached answer.
 */
type Priced = {
  id: string;
  price: unknown;
  variantOptions?: { fromPrice: number; priceVaries: boolean } | null;
};

type CachedList<T extends Priced> = {
  result: { products: T[]; pagination: unknown };
  pricing: SalePricingInput[];
};

type CachedProduct<T extends Priced & { variants?: Array<{ id: string; price: unknown }> }> = {
  answer: T;
  pricing: SalePricingInput;
};

const withListSalePricing = async <T extends Priced>(entry: CachedList<T>) => ({
  ...entry.result,
  products: await withSalePricingList(entry.result.products, entry.pricing),
});

const withProductSalePricing = <
  T extends Priced & { variants?: Array<{ id: string; price: unknown }> },
>(
  entry: CachedProduct<T>,
) => withSalePricingDetail(entry.answer, entry.pricing);

/**
 * Optimized getProducts - Fast product listing
 * Uses selective field fetching and caching
 */
export const getProductsOptimized = async (
  query: ProductQuery,
  /** Not a public filter: the campaign page's product set (spec 054 FE 3). Part of the cache key. */
  scope?: Prisma.ProductWhereInput,
) => {
  const page = parseInt(query.page) || 1;
  const limit = parseInt(query.limit) || 10;
  const skip = (page - 1) * limit;

  // Generate cache key from query params
  const queryString = JSON.stringify({
    page,
    limit,
    categoryId: query.categoryId,
    categoryIds: query.categoryIds,
    // Normalised, so the same brands in another order share an entry. `[]` stays in the key; no filter does not.
    brand: parseBrandSlugs(query.brand) ?? undefined,
    search: query.search,
    isFeatured: query.isFeatured,
    isNewArrival: query.isNewArrival,
    // Every filter the query applies below must be part of the key. These two were missing, so a
    // locally-made list and an include-inactive list were served to the plain public list (and
    // vice versa) for the 5-minute TTL — see tests/unit/product-list-cache-key.test.ts.
    locallyManufactured: query.locallyManufactured,
    includeInactive: query.includeInactive,
    sortBy: query.sortBy,
    minPrice: query.minPrice,
    maxPrice: query.maxPrice,
    inStock: query.inStock,
    // Variant attribute filters
    size: query.size,
    color: query.color,
    bindingType: query.bindingType,
    paperQuality: query.paperQuality,
    pageCount: query.pageCount,
    material: query.material,
    packSize: query.packSize,
    scope,
  });
  const cacheKey = cacheKeys.productList(queryString);

  // Check cache first
  const cached = cache.get<CachedList<Priced>>(cacheKey);
  if (cached) {
    return withListSalePricing(cached);
  }

  const filters = await buildProductWhere(query);
  const where: Prisma.ProductWhereInput = scope ? { AND: [filters, scope] } : filters;

  // Order by
  let orderBy: Prisma.ProductOrderByWithRelationInput = { createdAt: "desc" };
  if (query.sortBy) {
    switch (query.sortBy) {
      case "price_asc":
        orderBy = { price: "asc" };
        break;
      case "price_desc":
        orderBy = { price: "desc" };
        break;
      case "newest":
        orderBy = { createdAt: "desc" };
        break;
      case "popular":
        orderBy = { totalReviews: "desc" };
        break;
      case "rating":
        orderBy = { averageRating: "desc" };
        break;
    }
  }

  // Spec 057 §7.4: with timed sales on, "price" order follows the sale price when there is one. The database
  // cannot order by "sale price, else price", so the ordering is decided on (id, price, currentPrice) alone and
  // only the requested page's rows are then loaded. Without sales the plain query below is used.
  const byPrice = query.sortBy === "price_asc" || query.sortBy === "price_desc";
  let pagePlan: { ids: string[]; total: number } | null = null;
  if (byPrice && (await isTimedSalesEnabled())) {
    const ranked = await prisma.product.findMany({
      where,
      select: { id: true, price: true, currentPrice: true },
    });
    const effective = (row: { price: unknown; currentPrice: unknown }) =>
      Number(row.currentPrice ?? row.price);
    const direction = query.sortBy === "price_asc" ? 1 : -1;
    ranked.sort((a, b) => direction * (effective(a) - effective(b)) || a.id.localeCompare(b.id));
    pagePlan = { ids: ranked.slice(skip, skip + limit).map((row) => row.id), total: ranked.length };
  }

  // Fetch products with selective fields (much faster than include)
  const [rows, total] = await Promise.all([
    prisma.product.findMany({
      where: pagePlan ? { id: { in: pagePlan.ids } } : where,
      ...(pagePlan ? {} : { skip, take: limit, orderBy }),
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        sku: true,
        inStock: true,
        price: true,
        originalPrice: true,
        stockQuantity: true,
        lowStockThreshold: true,
        badges: true,
        isFeatured: true,
        isNewArrival: true,
        locallyManufactured: true,
        giftWrapAvailable: true,
        isActive: true,
        averageRating: true,
        totalReviews: true,
        createdAt: true,
        updatedAt: true,
        brand: { select: productBrandSelect },
        // Only fetch first category (most products have 1-2 categories)
        categories: {
          take: 2,
          select: {
            id: true,
            categoryId: true,
            category: {
              select: {
                id: true,
                name: true,
                slug: true,
              },
            },
          },
        },
        // Only fetch first image (for listing view)
        images: {
          take: 1,
          orderBy: { displayOrder: "asc" },
          select: {
            id: true,
            url: true,
            altText: true,
            displayOrder: true,
          },
        },
        // Only to summarise the choices; the rows are not returned (spec 051 §7.6)
        variants: activeVariantPrices,
        // Count variants and reviews
        _count: {
          select: {
            variants: true,
            reviews: true,
          },
        },
      },
    }),
    pagePlan ? Promise.resolve(pagePlan.total) : prisma.product.count({ where }),
  ]);
  const products = pagePlan
    ? (() => {
        const order = new Map(pagePlan.ids.map((id, index) => [id, index]));
        return [...rows].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      })()
    : rows;

  // `includeInactive` reaches here for staff only (the controller drops it for everyone else), and it is part of
  // the cache key, so the staff shape is never served to a shopper.
  const staffList = query.includeInactive === "true";
  const result = {
    products: products.map((product) =>
      withVariantOptions(staffList ? presentStaffBrand(product) : presentPublicBrand(product)),
    ),
    pagination: generatePaginationMeta(page, limit, total),
  };

  // Cache the answer and the pricing inputs; sale pricing is added fresh on every read.
  const entry = {
    result,
    pricing: products.map((product) => ({
      id: product.id,
      price: Number(product.price),
      brandId: product.brand?.id ?? null,
      // Option prices are on the row already; ids are not needed on a list
      variants: product.variants.map((variant) => ({ price: variant.price })),
    })),
  };
  cache.set(cacheKey, entry, CACHE_TTL.PRODUCT_LIST);

  return withListSalePricing(entry);
};

/**
 * Optimized getProductBySlug - Fast single product fetch
 * Uses caching and selective field fetching
 */
export const getProductBySlugOptimized = async (slug: string) => {
  const cacheKey = cacheKeys.productBySlug(slug);

  // Check cache first
  const cached =
    cache.get<CachedProduct<Priced & { variants?: Array<{ id: string; price: unknown }> }>>(
      cacheKey,
    );
  if (cached) {
    return withProductSalePricing(cached);
  }

  const product = await prisma.product.findUnique({
    where: { slug },
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      sku: true,
      inStock: true,
      price: true,
      originalPrice: true,
      stockQuantity: true,
      lowStockThreshold: true,
      badges: true,
      isFeatured: true,
      isNewArrival: true,
      locallyManufactured: true,
      giftWrapAvailable: true,
      isActive: true,
      averageRating: true,
      totalReviews: true,
      createdAt: true,
      updatedAt: true,
      brand: { select: productBrandSelect },
      // All categories for detail page
      categories: {
        select: {
          id: true,
          productId: true,
          categoryId: true,
          createdAt: true,
          category: {
            select: {
              id: true,
              name: true,
              slug: true,
              description: true,
              parentId: true,
              displayOrder: true,
              isActive: true,
              createdAt: true,
              updatedAt: true,
            },
          },
        },
      },
      // All variants (if any)
      variants: {
        select: {
          id: true,
          name: true,
          sku: true,
          price: true,
          stockQuantity: true,
          attributes: true,
          isActive: true,
        },
        where: { isActive: true },
      },
      // All images for detail page
      images: {
        orderBy: { displayOrder: "asc" },
        select: {
          id: true,
          productId: true,
          url: true,
          altText: true,
          displayOrder: true,
          createdAt: true,
        },
      },
      // All specifications
      specifications: {
        select: {
          id: true,
          key: true,
          value: true,
          createdAt: true,
        },
      },
      // Count reviews
      _count: {
        select: {
          reviews: true,
        },
      },
    },
  });

  if (!product) {
    return null;
  }

  // One cached answer serves shoppers and staff alike, so it has the public shape; the admin form reads by ID.
  const answer = {
    ...presentPublicBrand(product),
    variantOptions: summarizeVariantOptions(product.variants),
  };

  // Cache the answer and the pricing inputs; sale pricing is added fresh on every read.
  const entry = {
    answer,
    pricing: {
      id: product.id,
      price: Number(product.price),
      brandId: product.brand?.id ?? null,
      categoryIds: product.categories.map((c) => c.categoryId),
      variants: product.variants.map((variant) => ({ id: variant.id, price: variant.price })),
    },
  };
  cache.set(cacheKey, entry, CACHE_TTL.PRODUCT_DETAIL);

  return withProductSalePricing(entry);
};

/**
 * Get top seller IDs with caching
 */
export const getTopSellerIdsOptimized = async (limit: number = 10): Promise<string[]> => {
  const cacheKey = cacheKeys.topSellers();

  // Check cache
  const cached = cache.get<string[]>(cacheKey);
  if (cached) {
    return cached;
  }

  // Fetch from database
  const topProducts = await prisma.product.findMany({
    where: { isActive: true },
    orderBy: { totalReviews: "desc" },
    take: limit,
    select: { id: true },
  });

  const ids = topProducts.map((p) => p.id);

  // Cache for 1 hour
  cache.set(cacheKey, ids, CACHE_TTL.TOP_SELLERS);

  return ids;
};

/**
 * Clear product cache after updates
 * Call this after create/update/delete operations
 */
export const clearProductCache = (productId?: string) => {
  invalidateProductCache(productId);
};
