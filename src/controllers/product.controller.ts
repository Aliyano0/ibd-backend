import type { Request, Response, NextFunction } from "express";
import * as productService from "@services/product.service.js";
import {
  getProductsOptimized,
  getProductBySlugOptimized,
} from "@services/product.service.optimized.js";
import { sendSuccess, sendCreated } from "@utils/response.js";
import { getStringParam } from "@utils/request.js";
import { isAdminRequest, isStaffRequest } from "@utils/admin-request.js";
import { NotFoundError } from "@utils/errors.js";
import type {
  AddInventoryLogData,
  AddProductImageData,
  AddSpecificationData,
  AddVariantImageData,
  CategoryQuery,
  CreateCategoryData,
  CreateProductData,
  CreateVariantData,
  ProductQuery,
  SetDefaultVariantData,
  UpdateCategoryData,
  UpdateProductData,
  UpdateProductImageData,
  UpdateSpecificationData,
  UpdateVariantData,
  UpdateVariantImageData,
} from "@validators/product.validator.js";

/** The alt text the admin sent with an upload. The route has no body schema, so anything but text is ignored. */
const typedAltText = (body: unknown): string => {
  const value = (body as { altText?: unknown } | undefined)?.altText;
  return typeof value === "string" ? value.trim() : "";
};

// ============================================
// CATEGORY CONTROLLERS
// ============================================

export const createCategory = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const category = await productService.createCategory(req.body as CreateCategoryData);
    sendCreated(res, category, "Category created successfully");
  } catch (error) {
    next(error);
  }
};

export const getCategories = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const result = await productService.getCategories(
      req.query as CategoryQuery,
      isAdminRequest(req),
    );
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

export const getCategoryById = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "category ID");
    const category = await productService.getCategoryById(id, isAdminRequest(req));
    sendSuccess(res, category);
  } catch (error) {
    next(error);
  }
};

export const getCategoryBySlug = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const slug = getStringParam(req.params.slug, "category slug");
    const category = await productService.getCategoryBySlug(slug, isAdminRequest(req));
    sendSuccess(res, category);
  } catch (error) {
    next(error);
  }
};

export const updateCategory = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "category ID");
    const category = await productService.updateCategory(id, req.body as UpdateCategoryData);
    sendSuccess(res, category, "Category updated successfully");
  } catch (error) {
    next(error);
  }
};

export const deleteCategory = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "category ID");
    const result = await productService.deleteCategory(id);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

// ============================================
// PRODUCT CONTROLLERS
// ============================================

export const createProduct = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const product = await productService.createProduct(req.body as CreateProductData);
    sendCreated(res, product, "Product created successfully");
  } catch (error) {
    next(error);
  }
};

export const getProducts = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    // `includeInactive` lists soft-deleted products, so only an authenticated admin may use it. For
    // everyone else it is dropped before the query is built (and before the cache key is computed),
    // so a visitor can neither see those products nor fill a cache entry with them.
    const query: Record<string, unknown> = { ...req.query };
    if (!isStaffRequest(req)) {
      delete query.includeInactive;
    }

    const result = await getProductsOptimized(query as ProductQuery);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

export const getProductById = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "product ID");
    const product = await productService.getProductById(id, isStaffRequest(req));
    sendSuccess(res, product);
  } catch (error) {
    next(error);
  }
};

export const getProductBySlug = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const slug = getStringParam(req.params.slug, "product slug");
    // The cached lookup is typed loosely; this narrows it to the one field read below.
    const product = (await getProductBySlugOptimized(slug)) as { isActive?: boolean } | null;

    // The slug lookup is cached and includes `isActive`; hide a deleted product from everyone but admins.
    if (!product || (!product.isActive && !isStaffRequest(req))) {
      throw new NotFoundError("Product not found");
    }

    sendSuccess(res, product);
  } catch (error) {
    next(error);
  }
};

export const updateProduct = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "product ID");
    const product = await productService.updateProduct(id, req.body as UpdateProductData);
    sendSuccess(res, product, "Product updated successfully");
  } catch (error) {
    next(error);
  }
};

export const deleteProduct = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "product ID");
    const result = await productService.deleteProduct(id);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

// ============================================
// PRODUCT VARIANT CONTROLLERS
// ============================================

export const createVariant = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const variant = await productService.createVariant(req.body as CreateVariantData);
    sendCreated(res, variant, "Variant created successfully");
  } catch (error) {
    next(error);
  }
};

export const getVariantsByProduct = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const productId = getStringParam(req.params.productId, "product ID");
    const isActiveParam = req.query.isActive;
    const isActive =
      isActiveParam === "true" ? true : isActiveParam === "false" ? false : undefined;
    const variants = await productService.getVariantsByProduct(
      productId,
      isActive,
      // Spec 054 §4.3: staff (admins and moderators) may see inactive variants while filling
      // a manual order. Visitors still get active variants only.
      isStaffRequest(req),
    );
    // Wrap in { variants } to match the API contract: { success, data: { variants: [...] } }
    sendSuccess(res, { variants });
  } catch (error) {
    next(error);
  }
};

export const updateVariant = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "variant ID");
    const variant = await productService.updateVariant(id, req.body as UpdateVariantData);
    sendSuccess(res, variant, "Variant updated successfully");
  } catch (error) {
    next(error);
  }
};

export const deleteVariant = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "variant ID");
    const result = await productService.deleteVariant(id);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

export const setDefaultVariant = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const productId = getStringParam(req.params.productId, "product ID");
    const product = await productService.setDefaultVariant(
      productId,
      req.body as SetDefaultVariantData,
    );
    sendSuccess(res, product, "Default variant set successfully");
  } catch (error) {
    next(error);
  }
};

// ============================================
// PRODUCT VARIANT IMAGE CONTROLLERS
// ============================================

export const addVariantImage = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const image = await productService.addVariantImage(req.body as AddVariantImageData);
    sendCreated(res, image, "Variant image added successfully");
  } catch (error) {
    next(error);
  }
};

export const getVariantImages = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const variantId = getStringParam(req.params.variantId, "variant ID");
    const images = await productService.getVariantImages(variantId, isAdminRequest(req));
    sendSuccess(res, images);
  } catch (error) {
    next(error);
  }
};

export const updateVariantImage = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "variant image ID");
    const image = await productService.updateVariantImage(id, req.body as UpdateVariantImageData);
    sendSuccess(res, image, "Variant image updated successfully");
  } catch (error) {
    next(error);
  }
};

export const deleteVariantImage = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "variant image ID");
    const result = await productService.deleteVariantImage(id);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/**
 * Upload variant images to Cloudinary
 * This endpoint handles multipart/form-data with image files
 */
export const uploadVariantImages = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const variantId = getStringParam(req.params.variantId, "variant ID");

    // Check if files were uploaded
    if (!req.files || !Array.isArray(req.files) || req.files.length === 0) {
      res.status(400).json({
        success: false,
        message: "No images provided. Please upload at least one image.",
      });
      return;
    }

    // Import upload service dynamically
    const { UploadService } = await import("@services/upload.service.js");

    // Upload images to Cloudinary
    const uploadResults = await UploadService.uploadMultipleImages(req.files, "variants");

    // Save image URLs to database
    const images = [];
    for (let i = 0; i < uploadResults.length; i++) {
      const uploadResult = uploadResults[i];
      if (uploadResult) {
        const altText = typedAltText(req.body) || uploadResult.altText || "Variant image";

        const image = await productService.addVariantImage({
          variantId,
          url: uploadResult.url,
          altText: altText,
          displayOrder: i,
        });

        // Kept in the response for existing callers (not stored in the database)
        const imageWithMetadata = {
          ...image,
          aiAnalysis: { moderationPassed: uploadResult.moderationPassed },
        };

        images.push(imageWithMetadata);
      }
    }

    sendCreated(res, images, "Variant images uploaded successfully");
  } catch (error) {
    next(error);
  }
};

// ============================================
// PRODUCT IMAGE CONTROLLERS
// ============================================

export const addProductImage = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const image = await productService.addProductImage(req.body as AddProductImageData);
    sendCreated(res, image, "Image added successfully");
  } catch (error) {
    next(error);
  }
};

export const getProductImages = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const productId = getStringParam(req.params.productId, "product ID");
    const images = await productService.getProductImages(productId, isAdminRequest(req));
    sendSuccess(res, images);
  } catch (error) {
    next(error);
  }
};

export const updateProductImage = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "image ID");
    const image = await productService.updateProductImage(id, req.body as UpdateProductImageData);
    sendSuccess(res, image, "Image updated successfully");
  } catch (error) {
    next(error);
  }
};

export const deleteProductImage = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "image ID");
    const result = await productService.deleteProductImage(id);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

// ============================================
// PRODUCT SPECIFICATION CONTROLLERS
// ============================================

export const addSpecification = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const specification = await productService.addSpecification(req.body as AddSpecificationData);
    sendCreated(res, specification, "Specification added successfully");
  } catch (error) {
    next(error);
  }
};

export const getSpecifications = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const productId = getStringParam(req.params.productId, "product ID");
    const specifications = await productService.getSpecifications(productId, isAdminRequest(req));
    sendSuccess(res, specifications);
  } catch (error) {
    next(error);
  }
};

export const updateSpecification = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "specification ID");
    const specification = await productService.updateSpecification(
      id,
      req.body as UpdateSpecificationData,
    );
    sendSuccess(res, specification, "Specification updated successfully");
  } catch (error) {
    next(error);
  }
};

export const deleteSpecification = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "specification ID");
    const result = await productService.deleteSpecification(id);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

// ============================================
// INVENTORY LOG CONTROLLERS
// ============================================

export const addInventoryLog = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const createdBy = req.user?.id;
    const result = await productService.addInventoryLog(req.body as AddInventoryLogData, createdBy);
    sendCreated(res, result, "Inventory log added successfully");
  } catch (error) {
    next(error);
  }
};

export const getInventoryLogs = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const productId = getStringParam(req.params.productId, "product ID");
    const logs = await productService.getInventoryLogs(productId);
    sendSuccess(res, logs);
  } catch (error) {
    next(error);
  }
};

// ============================================
// DEDICATED PRODUCT QUERY CONTROLLERS
// ============================================

export const getFeaturedProducts = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const limit = parseInt(req.query.limit as string) || 10;
    const products = await productService.getFeaturedProducts(limit);
    sendSuccess(res, products);
  } catch (error) {
    next(error);
  }
};

export const getNewArrivals = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const limit = parseInt(req.query.limit as string) || 10;
    const products = await productService.getNewArrivals(limit);
    sendSuccess(res, products);
  } catch (error) {
    next(error);
  }
};

export const getLocallyManufacturedProducts = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const limit = parseInt(req.query.limit as string) || 10;
    const products = await productService.getLocallyManufacturedProducts(limit);
    sendSuccess(res, products);
  } catch (error) {
    next(error);
  }
};

export const getProductsByCategory = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const categoryId = getStringParam(req.params.id, "category ID");
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 20;
    const result = await productService.getProductsByCategory(
      categoryId,
      page,
      limit,
      isAdminRequest(req),
    );
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

export const getProductsByCategorySlug = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const slug = getStringParam(req.params.slug, "category slug");
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 20;
    const result = await productService.getProductsByCategorySlug(
      slug,
      page,
      limit,
      isAdminRequest(req),
    );
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

// ============================================
// CLOUDINARY IMAGE UPLOAD CONTROLLERS
// ============================================

/**
 * Upload product images to Cloudinary
 * This endpoint handles multipart/form-data with image files
 */
export const uploadProductImages = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const productId = getStringParam(req.params.id, "product ID");

    // Check if files were uploaded
    if (!req.files || !Array.isArray(req.files) || req.files.length === 0) {
      res.status(400).json({
        success: false,
        message: "No images provided. Please upload at least one image.",
      });
      return;
    }

    // Import upload service dynamically
    const { UploadService } = await import("@services/upload.service.js");

    // Upload images to Cloudinary
    const uploadResults = await UploadService.uploadMultipleImages(req.files, "products");

    // Save image URLs to database, after the pictures the product already has
    const firstPlace = await productService.nextProductImageOrder(productId);
    const images = [];
    for (let i = 0; i < uploadResults.length; i++) {
      const uploadResult = uploadResults[i];
      if (uploadResult) {
        const altText = typedAltText(req.body) || uploadResult.altText || "Product image";

        const image = await productService.addProductImage({
          productId,
          url: uploadResult.url,
          altText: altText,
          displayOrder: firstPlace + i,
        });

        // Kept in the response for existing callers (not stored in the database)
        const imageWithMetadata = {
          ...image,
          aiAnalysis: { moderationPassed: uploadResult.moderationPassed },
        };

        images.push(imageWithMetadata);
      }
    }

    sendCreated(res, images, "Product images uploaded successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Delete a product image from Cloudinary and database
 */
export const deleteProductImageWithCloudinary = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "image ID");
    const productId = typeof req.params.productId === "string" ? req.params.productId : "";

    // Get image details to extract publicId
    if (productId) {
      // Admin-only route (it deletes), so hidden products must still be reachable here.
      const images = await productService.getProductImages(productId, true);
      const imageToDelete = images.find((img) => img.id === id);

      if (imageToDelete) {
        // Extract public_id from Cloudinary URL
        const urlParts = imageToDelete.url.split("/");
        const publicIdWithExt = urlParts.slice(urlParts.indexOf("ibd")).join("/");
        const publicId = publicIdWithExt.replace(/\.[^/.]+$/, ""); // Remove extension

        // Delete from Cloudinary
        const { UploadService } = await import("@services/upload.service.js");
        await UploadService.deleteImage(publicId);
      }
    }

    // Delete from database
    const result = await productService.deleteProductImage(id);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/**
 * Check product stock availability
 * Returns current stock level and availability status
 */
export const checkStock = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "product ID");
    const product = await productService.getProductById(id, isStaffRequest(req));

    if (!product) {
      throw new NotFoundError("Product not found");
    }

    sendSuccess(res, {
      available: product.stockQuantity,
      inStock: product.stockQuantity > 0,
      // Spec 051 §7.6: true when a size or colour must be chosen first
      requiresOption: product.variantOptions !== null,
    });
  } catch (error) {
    next(error);
  }
};
