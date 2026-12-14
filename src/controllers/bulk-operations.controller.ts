import type { Request, Response, NextFunction } from "express";
import type { Prisma } from "@prisma/client";
import { prisma } from "@config/database.js";
import { sendSuccess, sendError } from "@utils/response.js";
import { isAdminRequest } from "@utils/admin-request.js";
import { HTTP_STATUS, ERROR_CODES } from "@utils/constants.js";
import type {
  BulkCreateVariantsData,
  BulkUpdateVariantsData,
  BulkDeleteVariantsData,
  BulkCreateCategoriesData,
  BulkDeleteCategoriesData,
} from "@validators/product.validator.js";

/**
 * Bulk create variants for a product
 * POST /api/v1/admin/variants/bulk-create
 */
export const bulkCreateVariants = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { productId, variants } = req.body as BulkCreateVariantsData;

    // Validate product exists
    const product = await prisma.product.findUnique({
      where: { id: productId },
    });

    if (!product) {
      sendError(res, HTTP_STATUS.NOT_FOUND, "Product not found", ERROR_CODES.NOT_FOUND);
      return;
    }

    // Check for duplicate SKUs in the batch
    const skus = variants.map((v) => v.sku);
    const duplicateSKUs = skus.filter((sku, index) => skus.indexOf(sku) !== index);
    if (duplicateSKUs.length > 0) {
      sendError(
        res,
        HTTP_STATUS.BAD_REQUEST,
        `Duplicate SKUs in batch: ${duplicateSKUs.join(", ")}`,
        ERROR_CODES.INVALID_INPUT,
      );
      return;
    }

    // Check for existing SKUs in database
    const existingVariants = await prisma.productVariant.findMany({
      where: { sku: { in: skus } },
      select: { sku: true },
    });

    if (existingVariants.length > 0) {
      const existingSKUs = existingVariants.map((v) => v.sku);
      sendError(
        res,
        HTTP_STATUS.CONFLICT,
        `SKUs already exist: ${existingSKUs.join(", ")}`,
        ERROR_CODES.ALREADY_EXISTS,
      );
      return;
    }

    // Create all variants in a transaction
    const createdVariants = await prisma.$transaction(
      variants.map((variant, index) =>
        prisma.productVariant.create({
          data: {
            productId,
            name: variant.name,
            sku: variant.sku,
            price: variant.price,
            stockQuantity: variant.stockQuantity || 0,
            attributes: JSON.stringify(variant.attributes),
            isActive: variant.isActive ?? true,
            isDefault: variant.isDefault ?? false,
            sortOrder: variant.sortOrder ?? index,
          },
        }),
      ),
    );

    // Update product hasVariants flag
    await prisma.product.update({
      where: { id: productId },
      data: { hasVariants: true },
    });

    sendSuccess(
      res,
      {
        variants: createdVariants.map((v) => ({
          ...v,
          attributes: JSON.parse(v.attributes) as unknown,
        })),
      },
      `${createdVariants.length} variants created successfully`,
      HTTP_STATUS.CREATED,
    );
  } catch (error) {
    next(error);
  }
};

/**
 * Bulk update variants
 * PUT /api/v1/admin/variants/bulk-update
 */
export const bulkUpdateVariants = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { updates } = req.body as BulkUpdateVariantsData;

    // Validate all variants exist
    const variantIds = updates.map((u) => u.variantId);
    const existingVariants = await prisma.productVariant.findMany({
      where: { id: { in: variantIds } },
      select: { id: true },
    });

    if (existingVariants.length !== variantIds.length) {
      sendError(
        res,
        HTTP_STATUS.NOT_FOUND,
        "One or more variants not found",
        ERROR_CODES.NOT_FOUND,
      );
      return;
    }

    // Update all variants in a transaction
    const updatedVariants = await prisma.$transaction(
      updates.map((update) => {
        // The attributes object, when present, is stored as a JSON string.
        const { attributes, ...fields } = update.data;
        const updateData = {
          ...fields,
          ...(attributes ? { attributes: JSON.stringify(attributes) } : {}),
        };

        return prisma.productVariant.update({
          where: { id: update.variantId },
          // Zod types an optional field as `| undefined`, which Prisma's types refuse; Prisma ignores such a field.
          data: updateData as Prisma.ProductVariantUpdateInput,
        });
      }),
    );

    sendSuccess(res, {
      message: `${updatedVariants.length} variants updated successfully`,
      variants: updatedVariants.map((v) => ({
        ...v,
        attributes: JSON.parse(v.attributes) as unknown,
      })),
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Bulk delete variants
 * DELETE /api/v1/admin/variants/bulk-delete
 */
export const bulkDeleteVariants = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { variantIds } = req.body as BulkDeleteVariantsData;

    // Get product IDs before deletion to update hasVariants flag
    const variants = await prisma.productVariant.findMany({
      where: { id: { in: variantIds } },
      select: { productId: true },
    });

    const productIds = [...new Set(variants.map((v) => v.productId))];

    // Delete (images cascade) and keep each product consistent in one transaction, as the single delete does.
    const result = await prisma.$transaction(async (tx) => {
      const deleted = await tx.productVariant.deleteMany({ where: { id: { in: variantIds } } });

      // A product must not keep pointing at a default variant that is gone, even if other variants remain.
      await tx.product.updateMany({
        where: { id: { in: productIds }, defaultVariantId: { in: variantIds } },
        data: { defaultVariantId: null },
      });
      await tx.product.updateMany({
        where: { id: { in: productIds }, variants: { none: {} } },
        data: { hasVariants: false },
      });

      return deleted;
    });

    sendSuccess(res, {
      message: `${result.count} variants deleted successfully`,
      deletedCount: result.count,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Get category tree view with product counts
 * GET /api/v1/admin/categories/tree-view
 */
export const getCategoryTreeView = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    // Hidden categories are for admins who ask for them (`?includeInactive=true` with an admin token);
    // visitors only ever get active top-level categories and active children.
    const includeInactive = isAdminRequest(req) && req.query.includeInactive === "true";
    const activeOnly = includeInactive ? {} : { isActive: true };
    // Shoppers' counts leave out hidden products: the storefront decides by them which categories to show (spec 067)
    const productCount = {
      select: {
        productCategories: includeInactive ? true : { where: { product: { isActive: true } } },
      },
    };

    const categories = await prisma.category.findMany({
      where: { parentId: null, ...activeOnly },
      include: {
        children: {
          where: activeOnly,
          orderBy: { displayOrder: "asc" },
          include: {
            _count: productCount,
          },
        },
        _count: productCount,
      },
      orderBy: { displayOrder: "asc" },
    });

    sendSuccess(res, {
      message: "Category tree retrieved successfully",
      categories,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Reorder categories
 * PUT /api/v1/admin/categories/reorder
 */
export const reorderCategories = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { order } = req.body as { order: { id: string; displayOrder: number }[] };

    if (!order || !Array.isArray(order) || order.length === 0) {
      sendError(res, HTTP_STATUS.BAD_REQUEST, "Order array is required", ERROR_CODES.INVALID_INPUT);
      return;
    }

    // Update all categories in a transaction
    await prisma.$transaction(
      order.map((item) =>
        prisma.category.update({
          where: { id: item.id },
          data: { displayOrder: item.displayOrder },
        }),
      ),
    );

    sendSuccess(res, {
      message: "Categories reordered successfully",
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Bulk create categories
 * POST /api/v1/admin/categories/bulk-create
 */
export const bulkCreateCategories = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { categories } = req.body as BulkCreateCategoriesData;

    // Check for duplicate slugs
    const slugs = categories.map((c) => c.slug);
    const duplicateSlugs = slugs.filter((slug, index) => slugs.indexOf(slug) !== index);
    if (duplicateSlugs.length > 0) {
      sendError(
        res,
        HTTP_STATUS.BAD_REQUEST,
        `Duplicate slugs in batch: ${duplicateSlugs.join(", ")}`,
        ERROR_CODES.INVALID_INPUT,
      );
      return;
    }

    // Check for existing slugs
    const existingCategories = await prisma.category.findMany({
      where: { slug: { in: slugs } },
      select: { slug: true },
    });

    if (existingCategories.length > 0) {
      const existingSlugs = existingCategories.map((c) => c.slug);
      sendError(
        res,
        HTTP_STATUS.CONFLICT,
        `Slugs already exist: ${existingSlugs.join(", ")}`,
        ERROR_CODES.ALREADY_EXISTS,
      );
      return;
    }

    // Create all categories in a transaction
    const createdCategories = await prisma.$transaction(
      categories.map((category) =>
        prisma.category.create({
          data: {
            name: category.name,
            slug: category.slug,
            description: category.description ?? null,
            parentId: category.parentId ?? null,
            displayOrder: category.displayOrder ?? 0,
            isActive: category.isActive ?? true,
          },
        }),
      ),
    );

    sendSuccess(
      res,
      {
        categories: createdCategories,
      },
      `${createdCategories.length} categories created successfully`,
      HTTP_STATUS.CREATED,
    );
  } catch (error) {
    next(error);
  }
};

/**
 * Bulk delete categories
 * DELETE /api/v1/admin/categories/bulk-delete
 */
export const bulkDeleteCategories = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { categoryIds } = req.body as BulkDeleteCategoriesData;

    // Check if categories have children
    const categoriesWithChildren = await prisma.category.findMany({
      where: {
        id: { in: categoryIds },
        children: { some: {} },
      },
      select: { id: true, name: true },
    });

    if (categoriesWithChildren.length > 0) {
      const names = categoriesWithChildren.map((c) => c.name);
      sendError(
        res,
        HTTP_STATUS.BAD_REQUEST,
        // Not SQL: an error message that happens to contain "delete". The query above goes through Prisma.
        // nosemgrep: javascript.express.security.injection.tainted-sql-string.tainted-sql-string
        `Cannot delete categories with subcategories: ${names.join(", ")}. Delete subcategories first.`,
        ERROR_CODES.INVALID_INPUT,
      );
      return;
    }

    // Delete product associations first
    await prisma.productCategory.deleteMany({
      where: { categoryId: { in: categoryIds } },
    });

    // Delete categories
    const result = await prisma.category.deleteMany({
      where: { id: { in: categoryIds } },
    });

    sendSuccess(res, {
      message: `${result.count} categories deleted successfully`,
      deletedCount: result.count,
    });
  } catch (error) {
    next(error);
  }
};
