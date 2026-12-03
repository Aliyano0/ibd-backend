/**
 * The catalogue's filters, shared by the product list and the brand options (spec 052 §5.1), so the counts beside
 * the filters cannot disagree with the list.
 */
import { prisma } from "@config/database.js";
import type { Prisma } from "@prisma/client";
import type { ProductQuery } from "@validators/product.validator.js";
import { parseBrandSlugs } from "@utils/brand-filter.js";

export const buildProductWhere = async (
  query: Partial<ProductQuery>,
): Promise<Prisma.ProductWhereInput> => {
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
      // A hidden brand's name finds nothing (spec 052).
      { brand: { is: { isActive: true, name: { contains: query.search, mode: "insensitive" } } } },
    ];
  }

  const brandSlugs = parseBrandSlugs(query.brand);
  if (brandSlugs) {
    where.brand = { is: { isActive: true, slug: { in: brandSlugs } } };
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
    const range: Prisma.DecimalFilter = {};
    if (query.minPrice) range.gte = parseFloat(query.minPrice);
    if (query.maxPrice) range.lte = parseFloat(query.maxPrice);
    // Spec 057 §7.4: a product on sale is filtered by its sale price; with no sale `currentPrice` is empty and
    // `price` decides, exactly as before.
    where.AND = [{ OR: [{ currentPrice: range }, { currentPrice: null, price: range }] }];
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
    const attributeConditions: Prisma.ProductVariantWhereInput[] = [];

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

  return where;
};
