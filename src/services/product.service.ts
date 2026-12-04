import { prisma } from "@config/database.js";
import { isFeatureEnabled } from "@services/store-settings.service.js";
import { BadRequestError, ConflictError, NotFoundError } from "@utils/errors.js";
import { invalidateProductCache, invalidateCategoryCache } from "@utils/cache.js";
import type { Prisma } from "@prisma/client";
import {
  productBrandSelect,
  presentPublicBrand,
  presentStaffBrand,
} from "@services/product-brand.js";
import {
  activeVariantPrices,
  summarizeVariantOptions,
  withVariantOptions,
} from "@services/variant-selection.js";
import type { ProductForBadges } from "../types/common.js";
import { getLiveSales, priceItem, type LiveSale } from "@services/pricing.service.js";
import { withSalePricingDetail, withSalePricingList } from "@services/product-sale-pricing.js";
import { getProductQuantityDeals } from "@services/quantity-deal-display.js";
import type {
  CreateCategoryData,
  UpdateCategoryData,
  CreateProductData,
  UpdateProductData,
  CreateVariantData,
  UpdateVariantData,
  SetDefaultVariantData,
  AddVariantImageData,
  UpdateVariantImageData,
  AddProductImageData,
  UpdateProductImageData,
  AddSpecificationData,
  UpdateSpecificationData,
  AddInventoryLogData,
  ProductQuery,
  CategoryQuery,
} from "@validators/product.validator.js";

// Type alias for Decimal
type Decimal = Prisma.Decimal;

// ============================================
// BADGE CALCULATION HELPERS
// ============================================

type BadgeType = "SALE" | "HOT" | "NEW" | "LIMITED";

/**
 * Calculate automatic badges for a product based on business rules
 */
function calculateAutomaticBadges(product: {
  price: number | string | Decimal;
  originalPrice?: number | string | Decimal | null;
  stockQuantity: number;
  createdAt: Date | string;
  totalReviews: number;
}): BadgeType[] {
  const badges: BadgeType[] = [];

  // Convert price to number
  const price =
    typeof product.price === "string"
      ? parseFloat(product.price)
      : typeof product.price === "object" && "toNumber" in product.price
        ? product.price.toNumber()
        : product.price;

  // Convert originalPrice to number
  const originalPrice = product.originalPrice
    ? typeof product.originalPrice === "string"
      ? parseFloat(product.originalPrice)
      : typeof product.originalPrice === "object" && "toNumber" in product.originalPrice
        ? product.originalPrice.toNumber()
        : product.originalPrice
    : null;

  const createdAt =
    typeof product.createdAt === "string" ? new Date(product.createdAt) : product.createdAt;

  // SALE badge: originalPrice > price
  if (originalPrice && originalPrice > price) {
    badges.push("SALE");
  }

  // LIMITED badge: stockQuantity < 15
  if (product.stockQuantity < 15) {
    badges.push("LIMITED");
  }

  // NEW badge: created within last 15 days
  const fifteenDaysAgo = new Date();
  fifteenDaysAgo.setDate(fifteenDaysAgo.getDate() - 15);
  if (createdAt >= fifteenDaysAgo) {
    badges.push("NEW");
  }

  return badges;
}

/**
 * Merge manual and automatic badges with priority
 * Priority: Manual > SALE > LIMITED > HOT > NEW
 * Maximum 2 badges total
 */
function mergeBadges(manualBadges: string[], automaticBadges: BadgeType[]): BadgeType[] {
  const badgePriority: BadgeType[] = ["SALE", "LIMITED", "HOT", "NEW"];
  const result: BadgeType[] = [];

  // Add manual badges first (they have highest priority)
  for (const badge of manualBadges) {
    if (result.length >= 2) break;
    if (badgePriority.includes(badge as BadgeType)) {
      result.push(badge as BadgeType);
    }
  }

  // Fill remaining slots with automatic badges following priority order
  for (const priorityBadge of badgePriority) {
    if (result.length >= 2) break;
    if (!result.includes(priorityBadge) && automaticBadges.includes(priorityBadge)) {
      result.push(priorityBadge);
    }
  }

  return result;
}

/**
 * Get top seller product IDs (for HOT badge)
 * This is a placeholder - in production, calculate from order data
 */
async function getTopSellerIds(limit: number = 10): Promise<string[]> {
  // For MVP, use totalReviews as a proxy for popularity
  const topProducts = await prisma.product.findMany({
    where: { isActive: true },
    orderBy: { totalReviews: "desc" },
    take: limit,
    select: { id: true },
  });

  return topProducts.map((p) => p.id);
}

/**
 * Attach calculated badges to a product
 */
function attachBadgesToProduct(
  product: ProductForBadges,
  topSellerIds: string[] = [],
): ProductForBadges {
  const automaticBadges = calculateAutomaticBadges({
    price: product.price,
    originalPrice: product.originalPrice,
    stockQuantity: product.stockQuantity,
    createdAt: product.createdAt,
    totalReviews: product.totalReviews || 0,
  });

  // Add HOT badge if product is in top sellers
  if (topSellerIds.includes(product.id)) {
    automaticBadges.push("HOT");
  }

  const manualBadges = product.badges || [];
  const finalBadges = mergeBadges(manualBadges, automaticBadges);

  return {
    ...product,
    badges: finalBadges,
  };
}

// ============================================
// SALE PRICING (spec 057 §5.1)
// ============================================

/** Input shape the sale-pricing helpers read from a product. */
type SalePricedProductInput = {
  id: string;
  price: unknown;
  brandId?: string | null;
  categories?: Array<{
    categoryId?: string | null;
    category?: { id: string } | null;
  }>;
};

/** Fields the sale-pricing helpers add to every product they touch. */
type SalePricingFields = {
  regularPrice: number;
  salePrice: number | null;
  saleEndsAt: Date | null;
  dealName: string | null;
};

/** Attach live-sale pricing to a single product for the storefront. */
const attachSaleInfoToProduct = <T extends SalePricedProductInput>(
  product: T,
  liveSales: LiveSale[],
): T & SalePricingFields => {
  const regularPrice = Number(product.price);
  const categoryIds = (product.categories ?? []).map((c) => c.categoryId ?? c.category?.id ?? "");
  const brandId = product.brandId ?? undefined;

  const applicable = liveSales.filter(
    (sale) =>
      sale.targets.products?.includes(product.id) ||
      sale.targets.categories?.some((cat) => categoryIds.includes(cat)) ||
      (brandId ? sale.targets.brands?.includes(brandId) : false),
  );

  const priced = priceItem(regularPrice, applicable);

  return {
    ...product,
    regularPrice: priced.regularUnitPrice,
    salePrice: priced.dealType ? priced.unitPrice : null,
    saleEndsAt: priced.dealEndsAt,
    dealName: priced.dealName,
  };
};

/** Attach live-sale pricing to a list of products for the storefront. */
const attachSaleInfoToProducts = <T extends SalePricedProductInput>(
  products: T[],
  liveSales: LiveSale[],
): Array<T & SalePricingFields> => {
  if (liveSales.length === 0) {
    return products.map((p) => ({
      ...p,
      regularPrice: Number(p.price),
      salePrice: null,
      saleEndsAt: null,
      dealName: null,
    }));
  }
  return products.map((p) => attachSaleInfoToProduct(p, liveSales));
};

// ============================================
// CATEGORY SERVICES
// ============================================

export const createCategory = async (data: CreateCategoryData) => {
  // Check if category with slug already exists
  const existingCategory = await prisma.category.findUnique({
    where: { slug: data.slug },
  });

  if (existingCategory) {
    throw new ConflictError("Category with this slug already exists");
  }

  // If parentId provided, verify parent exists
  if (data.parentId) {
    const parentCategory = await prisma.category.findUnique({
      where: { id: data.parentId },
    });

    if (!parentCategory) {
      throw new NotFoundError("Parent category not found");
    }
  }

  const category = await prisma.category.create({
    data: {
      name: data.name,
      slug: data.slug,
      description: data.description || null,
      imageUrl: data.imageUrl || null,
      parentId: data.parentId || null,
      displayOrder: data.displayOrder,
      isActive: data.isActive,
    },
    include: {
      parent: {
        select: {
          id: true,
          name: true,
          slug: true,
        },
      },
      _count: {
        select: {
          children: true,
          productCategories: true,
        },
      },
    },
  });

  return category;
};

/**
 * `includeInactive` is for admins only (the controller decides); by default hidden categories are never
 * listed, whatever `?isActive=` says.
 */
export const getCategories = async (query: CategoryQuery, includeInactive = false) => {
  const page = parseInt(query.page) || 1;
  const limit = parseInt(query.limit) || 10;
  const skip = (page - 1) * limit;

  const where: Prisma.CategoryWhereInput = {};

  if (query.parentId) {
    where.parentId = query.parentId;
  }

  if (!includeInactive) {
    where.isActive = true;
  } else if (query.isActive !== undefined) {
    where.isActive = query.isActive === "true";
  }

  const [categories, total] = await Promise.all([
    prisma.category.findMany({
      where,
      skip,
      take: limit,
      orderBy: { displayOrder: "asc" },
      include: {
        parent: {
          select: {
            id: true,
            name: true,
            slug: true,
          },
        },
        _count: {
          select: {
            children: true,
            productCategories: true,
          },
        },
      },
    }),
    prisma.category.count({ where }),
  ]);

  return {
    categories,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };
};

export const getCategoryById = async (id: string, includeInactive = false) => {
  const category = await prisma.category.findUnique({
    where: { id },
    include: {
      parent: {
        select: {
          id: true,
          name: true,
          slug: true,
        },
      },
      children: {
        // A visitor must not learn about hidden sub-categories either.
        where: includeInactive ? {} : { isActive: true },
        select: {
          id: true,
          name: true,
          slug: true,
          isActive: true,
        },
      },
      _count: {
        select: {
          productCategories: true,
        },
      },
    },
  });

  // A hidden category looks exactly like one that does not exist.
  if (!category || (!category.isActive && !includeInactive)) {
    throw new NotFoundError("Category not found");
  }

  return category;
};

export const getCategoryBySlug = async (slug: string, includeInactive = false) => {
  const category = await prisma.category.findUnique({
    where: { slug },
    include: {
      parent: {
        select: {
          id: true,
          name: true,
          slug: true,
        },
      },
      children: {
        // A visitor must not learn about hidden sub-categories either.
        where: includeInactive ? {} : { isActive: true },
        select: {
          id: true,
          name: true,
          slug: true,
          isActive: true,
        },
      },
      _count: {
        select: {
          productCategories: true,
        },
      },
    },
  });

  // A hidden category looks exactly like one that does not exist.
  if (!category || (!category.isActive && !includeInactive)) {
    throw new NotFoundError("Category not found");
  }

  return category;
};

export const updateCategory = async (id: string, data: UpdateCategoryData) => {
  const category = await prisma.category.findUnique({ where: { id } });

  if (!category) {
    throw new NotFoundError("Category not found");
  }

  // Check slug uniqueness if updating
  if (data.slug && data.slug !== category.slug) {
    const existingCategory = await prisma.category.findUnique({
      where: { slug: data.slug },
    });

    if (existingCategory) {
      throw new ConflictError("Category with this slug already exists");
    }
  }

  // Verify parent exists if updating parentId
  if (data.parentId !== undefined && data.parentId !== null) {
    const parentCategory = await prisma.category.findUnique({
      where: { id: data.parentId },
    });

    if (!parentCategory) {
      throw new NotFoundError("Parent category not found");
    }

    // Prevent circular references
    if (data.parentId === id) {
      throw new BadRequestError("Category cannot be its own parent");
    }
  }

  // Build update data with only defined fields
  const updateData: Prisma.CategoryUpdateInput = {};
  if (data.name !== undefined) updateData.name = data.name;
  if (data.slug !== undefined) updateData.slug = data.slug;
  if (data.description !== undefined) updateData.description = data.description;
  if (data.imageUrl !== undefined) updateData.imageUrl = data.imageUrl; // null clears the photo
  if (data.parentId !== undefined) {
    updateData.parent = data.parentId ? { connect: { id: data.parentId } } : { disconnect: true };
  }
  if (data.displayOrder !== undefined) updateData.displayOrder = data.displayOrder;
  if (data.isActive !== undefined) updateData.isActive = data.isActive;

  const updatedCategory = await prisma.category.update({
    where: { id },
    data: updateData,
    include: {
      parent: {
        select: {
          id: true,
          name: true,
          slug: true,
        },
      },
      _count: {
        select: {
          children: true,
          productCategories: true,
        },
      },
    },
  });

  // Clear category cache after updating (affects product listings)
  invalidateCategoryCache();

  return updatedCategory;
};

export const deleteCategory = async (id: string) => {
  const category = await prisma.category.findUnique({
    where: { id },
    include: {
      _count: {
        select: {
          children: true,
          productCategories: true,
        },
      },
    },
  });

  if (!category) {
    throw new NotFoundError("Category not found");
  }

  if (category._count.children > 0) {
    throw new BadRequestError(
      "Cannot delete category with subcategories. Please delete or move subcategories first.",
    );
  }

  // Soft delete: set isActive to false instead of deleting
  // This preserves product relationships and prevents foreign key constraint violations
  await prisma.category.update({
    where: { id },
    data: { isActive: false },
  });

  // Clear category cache after deleting (affects product listings)
  invalidateCategoryCache();

  return {
    message: "Category deleted successfully",
    softDelete: true,
    affectedProducts: category._count.productCategories,
  };
};

// ============================================
// PRODUCT SERVICES
// ============================================

/** An unknown brand is refused, and so is a hidden one unless the product already has it (spec 052 §5). */
const assertBrandCanBeAssigned = async (brandId: string, currentBrandId?: string | null) => {
  const brand = await prisma.brand.findUnique({
    where: { id: brandId },
    select: { isActive: true },
  });
  if (!brand) {
    throw new NotFoundError("Brand not found");
  }
  if (!brand.isActive && brandId !== currentBrandId) {
    throw new BadRequestError("This brand is hidden. Restore it before adding products to it.");
  }
};

export const createProduct = async (data: CreateProductData) => {
  // Check if product with slug already exists
  const existingProduct = await prisma.product.findUnique({
    where: { slug: data.slug },
  });

  if (existingProduct) {
    throw new ConflictError("Product with this slug already exists");
  }

  // Check if SKU already exists
  const existingSKU = await prisma.product.findUnique({
    where: { sku: data.sku },
  });

  if (existingSKU) {
    throw new ConflictError("Product with this SKU already exists");
  }

  // Verify all categories exist
  const categories = await prisma.category.findMany({
    where: { id: { in: data.categoryIds } },
  });

  if (categories.length !== data.categoryIds.length) {
    throw new NotFoundError("One or more categories not found");
  }

  if (data.brandId) {
    await assertBrandCanBeAssigned(data.brandId);
  }

  const product = await prisma.product.create({
    data: {
      name: data.name,
      slug: data.slug,
      description: data.description || null,
      sku: data.sku,
      inStock: data.inStock,
      price: data.price,
      originalPrice: data.originalPrice || null,
      stockQuantity: data.stockQuantity,
      lowStockThreshold: data.lowStockThreshold,
      badges: data.badges || [],
      isFeatured: data.isFeatured,
      isNewArrival: data.isNewArrival,
      locallyManufactured: data.locallyManufactured,
      giftWrapAvailable: data.giftWrapAvailable,
      isActive: data.isActive,
      ...(data.brandId ? { brand: { connect: { id: data.brandId } } } : {}),
      categories: {
        create: data.categoryIds.map((categoryId) => ({
          categoryId,
        })),
      },
    },
    include: {
      brand: { select: productBrandSelect },
      categories: {
        include: {
          category: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
        },
      },
    },
  });

  // Attach calculated badges before returning
  const topSellerIds = await getTopSellerIds();

  // Clear product cache after creating new product
  invalidateProductCache();

  return attachBadgesToProduct(presentStaffBrand(product), topSellerIds);
};

export const getProducts = async (query: ProductQuery) => {
  const page = parseInt(query.page) || 1;
  const limit = parseInt(query.limit) || 10;
  const skip = (page - 1) * limit;

  const where: Prisma.ProductWhereInput = {};

  // Only filter by isActive if includeInactive is not set to 'true'
  // This allows admins to see soft-deleted products
  if (query.includeInactive !== "true") {
    where.isActive = true;
  }

  // Category filter — selecting a parent category also matches products tagged
  // with its subcategories (kept consistent with product.service.optimized.ts)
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
    if (query.minPrice) {
      where.price.gte = parseFloat(query.minPrice);
    }
    if (query.maxPrice) {
      where.price.lte = parseFloat(query.maxPrice);
    }
  }

  if (query.inStock === "true") {
    where.stockQuantity = { gt: 0 };
  }

  // Map sort options to Prisma orderBy
  let orderBy: Prisma.ProductOrderByWithRelationInput = { createdAt: "desc" }; // default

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
      default:
        orderBy = { createdAt: "desc" };
    }
  }

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where,
      skip,
      take: limit,
      orderBy,
      include: {
        categories: {
          include: {
            category: {
              select: {
                id: true,
                name: true,
                slug: true,
              },
            },
          },
        },
        images: {
          orderBy: { displayOrder: "asc" },
          take: 1,
        },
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

  // Attach calculated badges to all products
  const topSellerIds = await getTopSellerIds();
  const productsWithBadges = products.map((product) =>
    attachBadgesToProduct(product, topSellerIds),
  );

  // Attach live-sale pricing (spec 057 §5.1)
  const timedSalesOn = await isFeatureEnabled("timedSales");
  let liveSales: LiveSale[] = [];
  if (timedSalesOn) {
    liveSales = await getLiveSales({ now: new Date(), timedSalesEnabled: true });
  }
  const productsWithPricing = attachSaleInfoToProducts(productsWithBadges, liveSales);

  return {
    products: productsWithPricing,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };
};

export const getProductById = async (id: string, includeInactive = false) => {
  const product = await prisma.product.findUnique({
    where: { id },
    include: {
      brand: { select: productBrandSelect },
      categories: {
        include: {
          category: true,
        },
      },
      variants: {
        where: { isActive: true },
        orderBy: { createdAt: "asc" },
      },
      images: {
        orderBy: { displayOrder: "asc" },
      },
      specifications: {
        orderBy: { createdAt: "asc" },
      },
      _count: {
        select: {
          reviews: true,
        },
      },
    },
  });

  // A hidden (soft-deleted) product looks exactly like one that does not exist.
  if (!product || (!product.isActive && !includeInactive)) {
    throw new NotFoundError("Product not found");
  }

  // Attach calculated badges
  const topSellerIds = await getTopSellerIds();
  // `includeInactive` is true for staff, who edit the product from this answer.
  const branded = includeInactive ? presentStaffBrand(product) : presentPublicBrand(product);
  const variantOptions = summarizeVariantOptions(product.variants);
  const answer = { ...branded, variantOptions };
  const withBadges = attachBadgesToProduct(answer, topSellerIds);

  // Attach live-sale pricing (spec 057 §5.1). Matched on the stored record: the public brand answer above
  // hides `brandId`, but a sale on a hidden brand must still price the product the same as an order will.
  return withSalePricingDetail(
    { ...answer, badges: withBadges.badges },
    {
      id: product.id,
      price: product.price,
      brandId: product.brand?.id ?? null,
      categoryIds: product.categories.map((c) => c.categoryId),
      variants: product.variants.map((variant) => ({ id: variant.id, price: variant.price })),
    },
  );
};

export const getProductBySlug = async (slug: string) => {
  const product = await prisma.product.findUnique({
    where: { slug },
    include: {
      categories: {
        include: {
          category: true,
        },
      },
      variants: {
        where: { isActive: true },
        orderBy: { createdAt: "asc" },
      },
      images: {
        orderBy: { displayOrder: "asc" },
      },
      specifications: {
        orderBy: { createdAt: "asc" },
      },
      _count: {
        select: {
          reviews: true,
        },
      },
    },
  });

  if (!product) {
    throw new NotFoundError("Product not found");
  }

  // Attach calculated badges
  const topSellerIds = await getTopSellerIds();
  const withBadges = attachBadgesToProduct(product, topSellerIds);

  // Attach live-sale pricing (spec 057 §5.1)
  const timedSalesOn = await isFeatureEnabled("timedSales");
  // Live quantity tiers (spec 057 §5.2), decided on every read like the sale price.
  const quantityDeals = await getProductQuantityDeals({
    id: product.id,
    price: product.price,
    categoryIds: product.categories.map((c) => c.categoryId),
    variants: product.variants.map((variant) => ({ id: variant.id, price: variant.price })),
  });
  if (timedSalesOn) {
    const liveSales = await getLiveSales({ now: new Date(), timedSalesEnabled: true });
    return { ...attachSaleInfoToProduct(withBadges, liveSales), quantityDeals };
  }
  return {
    ...withBadges,
    regularPrice: Number(withBadges.price),
    salePrice: null,
    saleEndsAt: null,
    dealName: null,
    quantityDeals,
  };
};

export const updateProduct = async (id: string, data: UpdateProductData) => {
  const product = await prisma.product.findUnique({ where: { id }, omit: { brandId: false } });

  if (!product) {
    throw new NotFoundError("Product not found");
  }

  // Check slug uniqueness if updating
  if (data.slug && data.slug !== product.slug) {
    const existingProduct = await prisma.product.findUnique({
      where: { slug: data.slug },
    });

    if (existingProduct) {
      throw new ConflictError("Product with this slug already exists");
    }
  }

  // Check SKU uniqueness if updating
  if (data.sku && data.sku !== product.sku) {
    const existingSKU = await prisma.product.findUnique({
      where: { sku: data.sku },
    });

    if (existingSKU) {
      throw new ConflictError("Product with this SKU already exists");
    }
  }

  // Verify categories exist if updating
  if (data.categoryIds) {
    const categories = await prisma.category.findMany({
      where: { id: { in: data.categoryIds } },
    });

    if (categories.length !== data.categoryIds.length) {
      throw new NotFoundError("One or more categories not found");
    }
  }

  // Checked before the category links are replaced below, so a refused brand changes nothing.
  if (data.brandId) {
    await assertBrandCanBeAssigned(data.brandId, product.brandId);
  }

  // Build update data with only defined fields
  const updateData: Prisma.ProductUpdateInput = {};
  if (data.brandId !== undefined) {
    updateData.brand = data.brandId ? { connect: { id: data.brandId } } : { disconnect: true };
  }
  if (data.name !== undefined) updateData.name = data.name;
  if (data.slug !== undefined) updateData.slug = data.slug;
  if (data.description !== undefined) updateData.description = data.description;
  if (data.sku !== undefined) updateData.sku = data.sku;
  if (data.inStock !== undefined) updateData.inStock = data.inStock;
  if (data.price !== undefined) updateData.price = data.price;
  if (data.originalPrice !== undefined) updateData.originalPrice = data.originalPrice;
  if (data.stockQuantity !== undefined) updateData.stockQuantity = data.stockQuantity;
  if (data.lowStockThreshold !== undefined) updateData.lowStockThreshold = data.lowStockThreshold;
  if (data.badges !== undefined) updateData.badges = data.badges;
  if (data.isFeatured !== undefined) updateData.isFeatured = data.isFeatured;
  if (data.isNewArrival !== undefined) updateData.isNewArrival = data.isNewArrival;
  if (data.locallyManufactured !== undefined)
    updateData.locallyManufactured = data.locallyManufactured;
  if (data.giftWrapAvailable !== undefined) updateData.giftWrapAvailable = data.giftWrapAvailable;
  if (data.isActive !== undefined) updateData.isActive = data.isActive;

  // Handle category updates if provided
  if (data.categoryIds) {
    // Delete existing product-category associations
    await prisma.productCategory.deleteMany({
      where: { productId: id },
    });

    // Add categories relationship to update data
    updateData.categories = {
      create: data.categoryIds.map((categoryId) => ({
        categoryId,
      })),
    };
  }

  const updatedProduct = await prisma.product.update({
    where: { id },
    data: updateData,
    include: {
      brand: { select: productBrandSelect },
      categories: {
        include: {
          category: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
        },
      },
    },
  });

  // Attach calculated badges before returning
  const topSellerIds = await getTopSellerIds();

  // Clear product cache after updating
  invalidateProductCache(id);

  return attachBadgesToProduct(presentStaffBrand(updatedProduct), topSellerIds);
};

export const deleteProduct = async (id: string) => {
  const product = await prisma.product.findUnique({
    where: { id },
    include: {
      orderItems: true,
    },
  });

  if (!product) {
    throw new NotFoundError("Product not found");
  }

  // Soft delete: set isActive to false instead of deleting
  // This preserves order history and referential integrity
  await prisma.product.update({
    where: { id },
    data: { isActive: false },
  });

  // Clear product cache after deleting
  invalidateProductCache(id);

  return {
    message: "Product deleted successfully",
    softDelete: true,
  };
};

// ============================================
// PRODUCT VARIANT SERVICES
// ============================================

export const createVariant = async (data: CreateVariantData) => {
  // Verify product exists
  const product = await prisma.product.findUnique({
    where: { id: data.productId },
  });

  if (!product) {
    throw new NotFoundError("Product not found");
  }

  // Check SKU uniqueness
  const existingSKU = await prisma.productVariant.findUnique({
    where: { sku: data.sku },
  });

  if (existingSKU) {
    throw new ConflictError("Variant with this SKU already exists");
  }

  const isDefault = data.isDefault ?? false;

  const variant = await prisma.$transaction(async (tx) => {
    // If this variant becomes the default, unset the previous default first
    if (isDefault) {
      await tx.productVariant.updateMany({
        where: { productId: data.productId, isDefault: true },
        data: { isDefault: false },
      });
    }

    const created = await tx.productVariant.create({
      data: {
        productId: data.productId,
        name: data.name,
        sku: data.sku,
        price: data.price,
        stockQuantity: data.stockQuantity,
        attributes: JSON.stringify(data.attributes),
        isActive: data.isActive,
        isDefault,
      },
    });

    // Keep the product's default pointer and hasVariants flag in sync
    if (isDefault) {
      await tx.product.update({
        where: { id: data.productId },
        data: {
          defaultVariantId: created.id,
          hasVariants: true,
        },
      });
    }

    return created;
  });

  return variant;
};

export const getVariantsByProduct = async (
  productId: string,
  isActive?: boolean,
  includeInactive = false,
) => {
  const product = await prisma.product.findUnique({
    where: { id: productId },
  });

  if (!product || (!product.isActive && !includeInactive)) {
    throw new NotFoundError("Product not found");
  }

  const variants = await prisma.productVariant.findMany({
    where: {
      productId,
      // Visitors only ever get active variants; `?isActive=` is honoured for admins.
      ...(!includeInactive ? { isActive: true } : isActive !== undefined ? { isActive } : {}),
    },
    orderBy: { createdAt: "asc" },
    // Spec 050 Phase 2: how many photos each variant has, so the storefront asks for a variant's
    // images only when there are some (one COUNT in the same query, instead of a request per variant).
    include: { _count: { select: { images: true } } },
  });

  // Parse attributes JSON string back to object; expose the photo count as `imageCount`
  const rows = variants.map(({ _count, ...variant }) => ({
    ...variant,
    imageCount: _count.images,
    attributes:
      typeof variant.attributes === "string"
        ? (JSON.parse(variant.attributes) as unknown)
        : variant.attributes,
  }));

  // Spec 057 §5.1: the quick view picks its option from this list, so each option carries the same sale fields
  // (`regularPrice`, `salePrice`) as on the product page, and only when a live sale lowers it.
  const priced = await withSalePricingDetail(
    { id: productId, price: product.price, variants: rows },
    {
      id: productId,
      price: Number(product.price),
      variants: rows.map((variant) => ({ id: variant.id, price: variant.price })),
    },
  );
  return priced.variants;
};

export const updateVariant = async (id: string, data: UpdateVariantData) => {
  const variant = await prisma.productVariant.findUnique({ where: { id } });

  if (!variant) {
    throw new NotFoundError("Variant not found");
  }

  // Check SKU uniqueness if updating
  if (data.sku && data.sku !== variant.sku) {
    const existingSKU = await prisma.productVariant.findUnique({
      where: { sku: data.sku },
    });

    if (existingSKU) {
      throw new ConflictError("Variant with this SKU already exists");
    }
  }

  // Build update data with only defined fields
  const updateData: Prisma.ProductVariantUpdateInput = {};
  if (data.name !== undefined) updateData.name = data.name;
  if (data.sku !== undefined) updateData.sku = data.sku;
  if (data.price !== undefined) updateData.price = data.price;
  if (data.stockQuantity !== undefined) updateData.stockQuantity = data.stockQuantity;
  if (data.attributes !== undefined) updateData.attributes = JSON.stringify(data.attributes);
  if (data.isActive !== undefined) updateData.isActive = data.isActive;

  // Handle the default flag change in a transaction so the product's
  // defaultVariantId pointer stays consistent with the variant flags
  if (data.isDefault !== undefined && data.isDefault !== variant.isDefault) {
    updateData.isDefault = data.isDefault;

    const updatedVariant = await prisma.$transaction(async (tx) => {
      if (data.isDefault) {
        // Unset previous default variant(s), then point the product at this one
        await tx.productVariant.updateMany({
          where: { productId: variant.productId, isDefault: true },
          data: { isDefault: false },
        });
        await tx.product.update({
          where: { id: variant.productId },
          data: { defaultVariantId: id, hasVariants: true },
        });
      } else {
        // Unsetting the default: clear the product pointer if it referenced this variant
        await tx.product.updateMany({
          where: { id: variant.productId, defaultVariantId: id },
          data: { defaultVariantId: null },
        });
      }

      return tx.productVariant.update({
        where: { id },
        data: updateData,
      });
    });

    return updatedVariant;
  }

  const updatedVariant = await prisma.productVariant.update({
    where: { id },
    data: updateData,
  });

  return updatedVariant;
};

export const deleteVariant = async (id: string) => {
  const variant = await prisma.productVariant.findUnique({ where: { id } });

  if (!variant) {
    throw new NotFoundError("Variant not found");
  }

  await prisma.$transaction(async (tx) => {
    await tx.productVariant.delete({ where: { id } });

    const remaining = await tx.productVariant.count({
      where: { productId: variant.productId },
    });

    // Keep the product's default pointer / hasVariants flag consistent
    if (variant.isDefault || remaining === 0) {
      await tx.product.update({
        where: { id: variant.productId },
        data: {
          ...(variant.isDefault ? { defaultVariantId: null } : {}),
          ...(remaining === 0 ? { hasVariants: false } : {}),
        },
      });
    }
  });

  return { message: "Variant deleted successfully" };
};

export const setDefaultVariant = async (productId: string, data: SetDefaultVariantData) => {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    include: {
      variants: true,
    },
  });

  if (!product) {
    throw new NotFoundError("Product not found");
  }

  const variant = await prisma.productVariant.findUnique({
    where: { id: data.variantId },
  });

  if (!variant) {
    throw new NotFoundError("Variant not found");
  }

  if (variant.productId !== productId) {
    throw new BadRequestError("Variant does not belong to this product");
  }

  // Use a transaction to ensure consistency
  await prisma.$transaction(async (tx) => {
    // Unset previous default variant if exists
    if (product.defaultVariantId) {
      await tx.productVariant.updateMany({
        where: {
          productId,
          isDefault: true,
        },
        data: {
          isDefault: false,
        },
      });
    }

    // Set new default variant
    await tx.productVariant.update({
      where: { id: data.variantId },
      data: { isDefault: true },
    });

    // Update product with new default variant
    await tx.product.update({
      where: { id: productId },
      data: {
        defaultVariantId: data.variantId,
        hasVariants: true,
      },
    });
  });

  // Fetch and return updated product
  const updatedProduct = await prisma.product.findUnique({
    where: { id: productId },
    include: {
      variants: {
        orderBy: { sortOrder: "asc" },
      },
    },
  });

  return updatedProduct;
};

// ============================================
// PRODUCT VARIANT IMAGE SERVICES
// ============================================

export const addVariantImage = async (data: AddVariantImageData) => {
  const variant = await prisma.productVariant.findUnique({
    where: { id: data.variantId },
  });

  if (!variant) {
    throw new NotFoundError("Variant not found");
  }

  const image = await prisma.productVariantImage.create({
    data: {
      variantId: data.variantId,
      url: data.url,
      altText: data.altText || null,
      displayOrder: data.displayOrder,
    },
  });

  return image;
};

export const getVariantImages = async (variantId: string, includeInactive = false) => {
  const variant = await prisma.productVariant.findUnique({
    where: { id: variantId },
    include: { product: { select: { isActive: true } } },
  });

  if (!variant || (!includeInactive && (!variant.isActive || !variant.product.isActive))) {
    throw new NotFoundError("Variant not found");
  }

  const images = await prisma.productVariantImage.findMany({
    where: { variantId },
    orderBy: { displayOrder: "asc" },
  });

  return images;
};

export const updateVariantImage = async (id: string, data: UpdateVariantImageData) => {
  const image = await prisma.productVariantImage.findUnique({ where: { id } });

  if (!image) {
    throw new NotFoundError("Variant image not found");
  }

  // Build update data with only defined fields
  const updateData: Prisma.ProductVariantImageUpdateInput = {};
  if (data.url !== undefined) updateData.url = data.url;
  if (data.altText !== undefined) updateData.altText = data.altText;
  if (data.displayOrder !== undefined) updateData.displayOrder = data.displayOrder;

  const updatedImage = await prisma.productVariantImage.update({
    where: { id },
    data: updateData,
  });

  return updatedImage;
};

export const deleteVariantImage = async (id: string) => {
  const image = await prisma.productVariantImage.findUnique({ where: { id } });

  if (!image) {
    throw new NotFoundError("Variant image not found");
  }

  await prisma.productVariantImage.delete({ where: { id } });

  return { message: "Variant image deleted successfully" };
};

// ============================================
// PRODUCT IMAGE SERVICES
// ============================================

export const addProductImage = async (data: AddProductImageData) => {
  const product = await prisma.product.findUnique({
    where: { id: data.productId },
  });

  if (!product) {
    throw new NotFoundError("Product not found");
  }

  const image = await prisma.productImage.create({
    data: {
      productId: data.productId,
      url: data.url,
      altText: data.altText || null,
      displayOrder: data.displayOrder,
    },
  });

  return image;
};

/** Where the next picture of a product goes: after the last one, so an order set by the admin stays. */
export const nextProductImageOrder = async (productId: string): Promise<number> => {
  const { _max } = await prisma.productImage.aggregate({
    where: { productId },
    _max: { displayOrder: true },
  });
  return _max.displayOrder === null ? 0 : _max.displayOrder + 1;
};

export const getProductImages = async (productId: string, includeInactive = false) => {
  const product = await prisma.product.findUnique({
    where: { id: productId },
  });

  if (!product || (!product.isActive && !includeInactive)) {
    throw new NotFoundError("Product not found");
  }

  const images = await prisma.productImage.findMany({
    where: { productId },
    orderBy: { displayOrder: "asc" },
  });

  return images;
};

export const updateProductImage = async (id: string, data: UpdateProductImageData) => {
  const image = await prisma.productImage.findUnique({ where: { id } });

  if (!image) {
    throw new NotFoundError("Image not found");
  }

  // Build update data with only defined fields
  const updateData: Prisma.ProductImageUpdateInput = {};
  if (data.url !== undefined) updateData.url = data.url;
  if (data.altText !== undefined) updateData.altText = data.altText;
  if (data.displayOrder !== undefined) updateData.displayOrder = data.displayOrder;

  const updatedImage = await prisma.productImage.update({
    where: { id },
    data: updateData,
  });

  return updatedImage;
};

export const deleteProductImage = async (id: string) => {
  const image = await prisma.productImage.findUnique({ where: { id } });

  if (!image) {
    throw new NotFoundError("Image not found");
  }

  await prisma.productImage.delete({ where: { id } });

  return { message: "Image deleted successfully" };
};

// ============================================
// PRODUCT SPECIFICATION SERVICES
// ============================================

export const addSpecification = async (data: AddSpecificationData) => {
  const product = await prisma.product.findUnique({
    where: { id: data.productId },
  });

  if (!product) {
    throw new NotFoundError("Product not found");
  }

  const specification = await prisma.productSpecification.create({
    data: {
      productId: data.productId,
      key: data.key,
      value: data.value,
    },
  });

  return specification;
};

export const getSpecifications = async (productId: string, includeInactive = false) => {
  const product = await prisma.product.findUnique({
    where: { id: productId },
  });

  if (!product || (!product.isActive && !includeInactive)) {
    throw new NotFoundError("Product not found");
  }

  const specifications = await prisma.productSpecification.findMany({
    where: { productId },
    orderBy: { createdAt: "asc" },
  });

  return specifications;
};

export const updateSpecification = async (id: string, data: UpdateSpecificationData) => {
  const specification = await prisma.productSpecification.findUnique({
    where: { id },
  });

  if (!specification) {
    throw new NotFoundError("Specification not found");
  }

  // Build update data with only defined fields
  const updateData: Prisma.ProductSpecificationUpdateInput = {};
  if (data.key !== undefined) updateData.key = data.key;
  if (data.value !== undefined) updateData.value = data.value;

  const updatedSpecification = await prisma.productSpecification.update({
    where: { id },
    data: updateData,
  });

  return updatedSpecification;
};

export const deleteSpecification = async (id: string) => {
  const specification = await prisma.productSpecification.findUnique({
    where: { id },
  });

  if (!specification) {
    throw new NotFoundError("Specification not found");
  }

  await prisma.productSpecification.delete({ where: { id } });

  return { message: "Specification deleted successfully" };
};

// ============================================
// INVENTORY LOG SERVICES
// ============================================

export const addInventoryLog = async (data: AddInventoryLogData, createdBy?: string) => {
  const product = await prisma.product.findUnique({
    where: { id: data.productId },
  });

  if (!product) {
    throw new NotFoundError("Product not found");
  }

  // Create inventory log
  const log = await prisma.inventoryLog.create({
    data: {
      productId: data.productId,
      type: data.type,
      quantity: data.quantity,
      reason: data.reason || null,
      createdBy: createdBy || null,
    },
  });

  // Update product stock based on log type
  let newStockQuantity = product.stockQuantity;

  if (data.type === "ADDITION") {
    newStockQuantity += Math.abs(data.quantity);
  } else if (data.type === "DEDUCTION") {
    newStockQuantity -= Math.abs(data.quantity);
  } else if (data.type === "ADJUSTMENT") {
    newStockQuantity = data.quantity;
  }

  // Ensure stock doesn't go negative
  if (newStockQuantity < 0) {
    throw new BadRequestError("Stock quantity cannot be negative");
  }

  await prisma.product.update({
    where: { id: data.productId },
    data: { stockQuantity: newStockQuantity },
  });

  return { log, newStockQuantity };
};

export const getInventoryLogs = async (productId: string) => {
  const product = await prisma.product.findUnique({
    where: { id: productId },
  });

  if (!product) {
    throw new NotFoundError("Product not found");
  }

  const logs = await prisma.inventoryLog.findMany({
    where: { productId },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return logs;
};

// ============================================
// DEDICATED PRODUCT QUERY SERVICES
// ============================================

/**
 * Get featured products
 */
export const getFeaturedProducts = async (limit: number = 10) => {
  const products = await prisma.product.findMany({
    where: {
      isFeatured: true,
      isActive: true,
      stockQuantity: { gt: 0 },
    },
    take: limit,
    orderBy: { createdAt: "desc" },
    include: {
      categories: {
        include: {
          category: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
        },
      },
      images: {
        orderBy: { displayOrder: "asc" },
        take: 1,
      },
      // Only to summarise the choices; the rows are not returned (spec 051 §7.6)
      variants: activeVariantPrices,
      _count: {
        select: {
          variants: true,
          reviews: true,
        },
      },
    },
  });

  // Attach calculated badges to all products
  const topSellerIds = await getTopSellerIds();
  return withSalePricingList(
    products.map((product) => attachBadgesToProduct(withVariantOptions(product), topSellerIds)),
  );
};

/**
 * Get new arrival products
 */
export const getNewArrivals = async (limit: number = 10) => {
  const products = await prisma.product.findMany({
    where: {
      isNewArrival: true,
      isActive: true,
    },
    take: limit,
    orderBy: { createdAt: "desc" },
    include: {
      categories: {
        include: {
          category: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
        },
      },
      images: {
        orderBy: { displayOrder: "asc" },
        take: 1,
      },
      // Only to summarise the choices; the rows are not returned (spec 051 §7.6)
      variants: activeVariantPrices,
      _count: {
        select: {
          variants: true,
          reviews: true,
        },
      },
    },
  });

  // Attach calculated badges to all products
  const topSellerIds = await getTopSellerIds();
  return withSalePricingList(
    products.map((product) => attachBadgesToProduct(withVariantOptions(product), topSellerIds)),
  );
};

/**
 * Get locally manufactured products
 */
export const getLocallyManufacturedProducts = async (limit: number = 10) => {
  const products = await prisma.product.findMany({
    where: {
      locallyManufactured: true,
      isActive: true,
    },
    take: limit,
    orderBy: { createdAt: "desc" },
    include: {
      categories: {
        include: {
          category: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
        },
      },
      images: {
        orderBy: { displayOrder: "asc" },
        take: 1,
      },
      // Only to summarise the choices; the rows are not returned (spec 051 §7.6)
      variants: activeVariantPrices,
      _count: {
        select: {
          variants: true,
          reviews: true,
        },
      },
    },
  });

  // Attach calculated badges to all products
  const topSellerIds = await getTopSellerIds();
  return withSalePricingList(
    products.map((product) => attachBadgesToProduct(withVariantOptions(product), topSellerIds)),
  );
};

/**
 * Get products by category ID
 */
export const getProductsByCategory = async (
  categoryId: string,
  page: number = 1,
  limit: number = 20,
  includeInactive = false,
) => {
  const skip = (page - 1) * limit;

  // Verify category exists; include subcategories so a parent category also
  // matches products tagged with its children
  const found = await prisma.category.findUnique({
    where: { id: categoryId },
    include: {
      children: { where: includeInactive ? {} : { isActive: true }, select: { id: true } },
    },
  });

  if (!found || (!found.isActive && !includeInactive)) {
    throw new NotFoundError("Category not found");
  }

  const categoryIds = [found.id, ...found.children.map((child) => child.id)];
  // Keep the response category shape unchanged (children are internal to the filter)
  const category = { ...found, children: undefined };

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where: {
        categories: {
          some: {
            categoryId: { in: categoryIds },
          },
        },
        isActive: true,
      },
      skip,
      take: limit,
      orderBy: { createdAt: "desc" },
      include: {
        categories: {
          include: {
            category: {
              select: {
                id: true,
                name: true,
                slug: true,
              },
            },
          },
        },
        images: {
          orderBy: { displayOrder: "asc" },
          take: 1,
        },
        // Only to summarise the choices; the rows are not returned (spec 051 §7.6)
        variants: activeVariantPrices,
        _count: {
          select: {
            variants: true,
            reviews: true,
          },
        },
      },
    }),
    prisma.product.count({
      where: {
        categories: {
          some: {
            categoryId: { in: categoryIds },
          },
        },
        isActive: true,
      },
    }),
  ]);

  // Attach calculated badges to all products
  const topSellerIds = await getTopSellerIds();
  const productsWithBadges = await withSalePricingList(
    products.map((product) => attachBadgesToProduct(withVariantOptions(product), topSellerIds)),
  );

  return {
    products: productsWithBadges,
    category,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };
};

/**
 * Get products by category slug
 */
export const getProductsByCategorySlug = async (
  categorySlug: string,
  page: number = 1,
  limit: number = 20,
  includeInactive = false,
) => {
  const skip = (page - 1) * limit;

  // Verify category exists; include subcategories so a parent category also
  // matches products tagged with its children
  const found = await prisma.category.findUnique({
    where: { slug: categorySlug },
    include: {
      children: { where: includeInactive ? {} : { isActive: true }, select: { id: true } },
    },
  });

  if (!found || (!found.isActive && !includeInactive)) {
    throw new NotFoundError("Category not found");
  }

  const categoryIds = [found.id, ...found.children.map((child) => child.id)];
  // Keep the response category shape unchanged (children are internal to the filter)
  const category = { ...found, children: undefined };

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where: {
        categories: {
          some: {
            categoryId: { in: categoryIds },
          },
        },
        isActive: true,
      },
      skip,
      take: limit,
      orderBy: { createdAt: "desc" },
      include: {
        categories: {
          include: {
            category: {
              select: {
                id: true,
                name: true,
                slug: true,
              },
            },
          },
        },
        images: {
          orderBy: { displayOrder: "asc" },
          take: 1,
        },
        // Only to summarise the choices; the rows are not returned (spec 051 §7.6)
        variants: activeVariantPrices,
        _count: {
          select: {
            variants: true,
            reviews: true,
          },
        },
      },
    }),
    prisma.product.count({
      where: {
        categories: {
          some: {
            categoryId: { in: categoryIds },
          },
        },
        isActive: true,
      },
    }),
  ]);

  // Attach calculated badges to all products
  const topSellerIds = await getTopSellerIds();
  const productsWithBadges = await withSalePricingList(
    products.map((product) => attachBadgesToProduct(withVariantOptions(product), topSellerIds)),
  );

  return {
    products: productsWithBadges,
    category,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };
};
