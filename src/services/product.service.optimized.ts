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

  // Build where clause
  const where: Prisma.ProductWhereInput = {};

  // Only filter by isActive if includeInactive is not set to 'true'
  if (query.includeInactive !== "true") {
    where.isActive = true;
  }

  // Category filter — selecting a parent category also matches products tagged
  // with its subcategories. Supports a single categoryId or a comma-separated
  // categoryIds list (OR semantics across all listed categories).
  const requestedCategoryIds: string[] = [];
  if (query.categoryId) requestedCategoryIds.push(query.categoryId);
  if (query.categoryIds) {
    for (const id of query.categoryIds.split(",")) {
      const trimmed = id.trim();
      if (trimmed) requestedCategoryIds.push(trimmed);
    }
  }

  if (requestedCategoryIds.length > 0) {
    const categories = await prisma.category.findMany({
      where: { id: { in: requestedCategoryIds } },
      select: { id: true, children: { select: { id: true } } },
    });

    const expandedCategoryIds = new Set<string>();
    for (const cat of categories) {
      expandedCategoryIds.add(cat.id);
      for (const child of cat.children) expandedCategoryIds.add(child.id);
    }

    // If none of the requested IDs exist, an empty `in` matches nothing —
    // same result as the previous exact-match lookup with an unknown ID.
    where.categories = { some: { categoryId: { in: [...expandedCategoryIds] } } };
  }

  if (query.search) {
    where.OR = [
      { name: { contains: query.search, mode: "insensitive" } },
      { description: { contains: query.search, mode: "insensitive" } },
      { sku: { contains: query.search, mode: "insensitive" } },
    ];
  }

  if (query.isFeatured !== undefined) {
    where.isFeatured = query.isFeatured === "true";
  }

  if (query.isNewArrival !== undefined) {
    where.isNewArrival = query.isNewArrival === "true";
  }

  if (query.locallyManufactured !== undefined) {
    where.locallyManufactured = query.locallyManufactured === "true";
  }

  if (query.minPrice || query.maxPrice) {
    where.price = {};
    if (query.minPrice) where.price.gte = parseFloat(query.minPrice);
    if (query.maxPrice) where.price.lte = parseFloat(query.maxPrice);
  }

  if (query.inStock === "true") {
    where.stockQuantity = { gt: 0 };
  }

  // Variant attribute filters
  // Filter products that have at least one variant matching the specified attributes
  if (
    query.size ||
    query.color ||
    query.bindingType ||
    query.paperQuality ||
    query.pageCount ||
    query.material ||
    query.packSize
  ) {
    // Build variant attribute conditions
    const attributeConditions: any[] = [];

    if (query.size) {
      attributeConditions.push({
        attributes: { contains: `"size":"${query.size}"` },
      });
    }

    if (query.color) {
      attributeConditions.push({
        attributes: { contains: `"color":"${query.color}"` },
      });
    }

    if (query.bindingType) {
      attributeConditions.push({
        attributes: { contains: `"bindingType":"${query.bindingType}"` },
      });
    }

    if (query.paperQuality) {
      attributeConditions.push({
        attributes: { contains: `"paperQuality":"${query.paperQuality}"` },
      });
    }

    if (query.pageCount) {
      attributeConditions.push({
        attributes: { contains: `"pageCount":${query.pageCount}` },
      });
    }

    if (query.material) {
      attributeConditions.push({
        attributes: { contains: `"material":"${query.material}"` },
      });
    }

    if (query.packSize) {
      attributeConditions.push({
        attributes: { contains: `"packSize":${query.packSize}` },
      });
    }

    // Product must have at least one variant matching ALL specified attributes
    if (attributeConditions.length > 0) {
      where.variants = {
        some: {
          isActive: true,
          AND: attributeConditions,
        },
      };
    }
  }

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

  const result = {
    products: products.map(withVariantOptions),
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

  const answer = { ...product, variantOptions: summarizeVariantOptions(product.variants) };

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
