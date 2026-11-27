/**
 * Optimized Product Service
 *
 * Key optimizations:
 * 1. Selective field fetching (select vs include)
 * 2. In-memory caching with TTL
 * 3. Reduced badge calculation overhead
 * 4. Query result minimization
 */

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
 * Optimized getProducts - Fast product listing
 * Uses selective field fetching and caching
 */
export const getProductsOptimized = async (query: ProductQuery) => {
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
  });
  const cacheKey = cacheKeys.productList(queryString);

  // Check cache first
  const cached = cache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const where = await buildProductWhere(query);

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

  // Fetch products with selective fields (much faster than include)
  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where,
      skip,
      take: limit,
      orderBy,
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
    prisma.product.count({ where }),
  ]);

  // `includeInactive` reaches here for staff only (the controller drops it for everyone else), and it is part of
  // the cache key, so the staff shape is never served to a shopper.
  const staffList = query.includeInactive === "true";
  const result = {
    products: products.map((product) =>
      withVariantOptions(staffList ? presentStaffBrand(product) : presentPublicBrand(product)),
    ),
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };

  // Cache the result
  cache.set(cacheKey, result, CACHE_TTL.PRODUCT_LIST);

  return result;
};

/**
 * Optimized getProductBySlug - Fast single product fetch
 * Uses caching and selective field fetching
 */
export const getProductBySlugOptimized = async (slug: string) => {
  const cacheKey = cacheKeys.productBySlug(slug);

  // Check cache first
  const cached = cache.get(cacheKey);
  if (cached) {
    return cached;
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

  // Cache the result
  cache.set(cacheKey, answer, CACHE_TTL.PRODUCT_DETAIL);

  return answer;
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
