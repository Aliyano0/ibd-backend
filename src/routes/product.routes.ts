import { Router } from "express";
import * as productController from "@controllers/product.controller.js";
import * as brandController from "@controllers/brand.controller.js";
import * as bulkOpsController from "@controllers/bulk-operations.controller.js";
import * as campaignController from "@controllers/campaign.controller.js";
import * as saleController from "@controllers/sale.controller.js";
import * as spendDealController from "@controllers/spend-deal.controller.js";
import * as kitController from "@controllers/kit.controller.js";
import { authenticate, requireAdmin, optionalAuthenticate } from "@middleware/auth.middleware.js";
import { validateBody, validateQuery } from "@middleware/validate.middleware.js";
import { uploadMultipleImages } from "@middleware/upload.middleware.js";
import { cachePublicResponse } from "@utils/public-cache.js";
import {
  createCategorySchema,
  updateCategorySchema,
  createProductSchema,
  updateProductSchema,
  createVariantSchema,
  updateVariantSchema,
  setDefaultVariantSchema,
  addVariantImageSchema,
  updateVariantImageSchema,
  addProductImageSchema,
  updateProductImageSchema,
  addSpecificationSchema,
  updateSpecificationSchema,
  addInventoryLogSchema,
  productQuerySchema,
  brandOptionsQuerySchema,
  categoryQuerySchema,
  bulkCreateVariantsSchema,
  bulkUpdateVariantsSchema,
  bulkDeleteVariantsSchema,
  bulkCreateCategoriesSchema,
  bulkDeleteCategoriesSchema,
} from "@validators/product.validator.js";

const router = Router();

// ============================================
// CATEGORY ROUTES
// ============================================

// Public routes
router.get(
  "/categories",
  cachePublicResponse(),
  optionalAuthenticate,
  validateQuery(categoryQuerySchema),
  productController.getCategories,
);

// Category bulk operations (must come BEFORE :id routes)
// Tree-view is public for frontend navbar dropdown
// Cached until the next write (spec 050): the owner changes categories rarely and only through admin.
router.get(
  "/categories/tree-view",
  cachePublicResponse(null),
  optionalAuthenticate,
  bulkOpsController.getCategoryTreeView,
);
router.put("/categories/reorder", authenticate, requireAdmin, bulkOpsController.reorderCategories);
router.post(
  "/categories/bulk-create",
  authenticate,
  requireAdmin,
  validateBody(bulkCreateCategoriesSchema),
  bulkOpsController.bulkCreateCategories,
);
router.delete(
  "/categories/bulk-delete",
  authenticate,
  requireAdmin,
  validateBody(bulkDeleteCategoriesSchema),
  bulkOpsController.bulkDeleteCategories,
);

// Slug routes (before :id routes)
router.get(
  "/categories/slug/:slug",
  cachePublicResponse(),
  optionalAuthenticate,
  productController.getCategoryBySlug,
);
router.get(
  "/categories/slug/:slug/products",
  cachePublicResponse(),
  optionalAuthenticate,
  productController.getProductsByCategorySlug,
);

// ID-based routes (must come AFTER specific routes)
router.get(
  "/categories/:id",
  cachePublicResponse(),
  optionalAuthenticate,
  productController.getCategoryById,
);
router.get(
  "/categories/:id/products",
  cachePublicResponse(),
  optionalAuthenticate,
  productController.getProductsByCategory,
);

// Admin-only routes
router.post(
  "/categories",
  authenticate,
  requireAdmin,
  validateBody(createCategorySchema),
  productController.createCategory,
);
router.put(
  "/categories/:id",
  authenticate,
  requireAdmin,
  validateBody(updateCategorySchema),
  productController.updateCategory,
);
router.delete("/categories/:id", authenticate, requireAdmin, productController.deleteCategory);

// ============================================
// PRODUCT ROUTES
// ============================================

// Brand filter options with product counts (spec 052). Visible brands and active products only, for everyone.
router.get(
  "/brands",
  cachePublicResponse(),
  validateQuery(brandOptionsQuerySchema),
  brandController.listBrandOptions,
);

// Public routes
// `optionalAuthenticate`: visitors browse as before; an admin's token unlocks `includeInactive`.
router.get(
  "/products",
  cachePublicResponse(),
  optionalAuthenticate,
  validateQuery(productQuerySchema),
  productController.getProducts,
);
router.get("/products/featured", cachePublicResponse(), productController.getFeaturedProducts);
router.get("/products/new-arrivals", cachePublicResponse(), productController.getNewArrivals);
router.get(
  "/products/locally-manufactured",
  cachePublicResponse(),
  productController.getLocallyManufacturedProducts,
);
router.get(
  "/products/:id",
  cachePublicResponse(),
  optionalAuthenticate,
  productController.getProductById,
);
// Never cached: the cart and checkout ask this for the live stock level.
router.get("/products/:id/stock", optionalAuthenticate, productController.checkStock);
router.get(
  "/products/slug/:slug",
  cachePublicResponse(),
  optionalAuthenticate,
  productController.getProductBySlug,
);

// Admin-only routes
router.post(
  "/products",
  authenticate,
  requireAdmin,
  validateBody(createProductSchema),
  productController.createProduct,
);
router.put(
  "/products/:id",
  authenticate,
  requireAdmin,
  validateBody(updateProductSchema),
  productController.updateProduct,
);
router.delete("/products/:id", authenticate, requireAdmin, productController.deleteProduct);

// ============================================
// PRODUCT VARIANT ROUTES
// ============================================

// Public route
router.get(
  "/products/:productId/variants",
  cachePublicResponse(),
  optionalAuthenticate,
  productController.getVariantsByProduct,
);

// Admin-only routes
router.post(
  "/variants",
  authenticate,
  requireAdmin,
  validateBody(createVariantSchema),
  productController.createVariant,
);
// Variant bulk operations. They must stay ABOVE the `/variants/:id` routes: Express takes the first match, so below
// them `bulk-update` and `bulk-delete` were read as a variant id and answered 404.
router.post(
  "/variants/bulk-create",
  authenticate,
  requireAdmin,
  validateBody(bulkCreateVariantsSchema),
  bulkOpsController.bulkCreateVariants,
);
router.put(
  "/variants/bulk-update",
  authenticate,
  requireAdmin,
  validateBody(bulkUpdateVariantsSchema),
  bulkOpsController.bulkUpdateVariants,
);
router.delete(
  "/variants/bulk-delete",
  authenticate,
  requireAdmin,
  validateBody(bulkDeleteVariantsSchema),
  bulkOpsController.bulkDeleteVariants,
);

router.put(
  "/variants/:id",
  authenticate,
  requireAdmin,
  validateBody(updateVariantSchema),
  productController.updateVariant,
);
router.delete("/variants/:id", authenticate, requireAdmin, productController.deleteVariant);

// Set default variant for a product
router.patch(
  "/products/:productId/default-variant",
  authenticate,
  requireAdmin,
  validateBody(setDefaultVariantSchema),
  productController.setDefaultVariant,
);

// ============================================
// PRODUCT VARIANT IMAGE ROUTES
// ============================================

// Public route
router.get(
  "/variants/:variantId/images",
  cachePublicResponse(),
  optionalAuthenticate,
  productController.getVariantImages,
);

// Admin-only routes
router.post(
  "/variant-images",
  authenticate,
  requireAdmin,
  validateBody(addVariantImageSchema),
  productController.addVariantImage,
);
router.put(
  "/variant-images/:id",
  authenticate,
  requireAdmin,
  validateBody(updateVariantImageSchema),
  productController.updateVariantImage,
);
router.delete(
  "/variant-images/:id",
  authenticate,
  requireAdmin,
  productController.deleteVariantImage,
);

// ============================================
// PRODUCT IMAGE ROUTES
// ============================================

// Public route
router.get(
  "/products/:productId/images",
  cachePublicResponse(),
  optionalAuthenticate,
  productController.getProductImages,
);

// Admin-only routes - Cloudinary Image Upload
router.post(
  "/products/:id/images",
  authenticate,
  requireAdmin,
  uploadMultipleImages,
  productController.uploadProductImages,
);

// Admin-only routes - Manual image URL entry (legacy support)
router.post(
  "/images",
  authenticate,
  requireAdmin,
  validateBody(addProductImageSchema),
  productController.addProductImage,
);
router.put(
  "/images/:id",
  authenticate,
  requireAdmin,
  validateBody(updateProductImageSchema),
  productController.updateProductImage,
);
router.delete("/images/:id", authenticate, requireAdmin, productController.deleteProductImage);

// ============================================
// PRODUCT SPECIFICATION ROUTES
// ============================================

// Public route
router.get(
  "/products/:productId/specifications",
  cachePublicResponse(),
  optionalAuthenticate,
  productController.getSpecifications,
);

// Admin-only routes
router.post(
  "/specifications",
  authenticate,
  requireAdmin,
  validateBody(addSpecificationSchema),
  productController.addSpecification,
);
router.put(
  "/specifications/:id",
  authenticate,
  requireAdmin,
  validateBody(updateSpecificationSchema),
  productController.updateSpecification,
);
router.delete(
  "/specifications/:id",
  authenticate,
  requireAdmin,
  productController.deleteSpecification,
);

// ============================================
// INVENTORY LOG ROUTES
// ============================================

// Admin-only routes
router.post(
  "/inventory",
  authenticate,
  requireAdmin,
  validateBody(addInventoryLogSchema),
  productController.addInventoryLog,
);
router.get(
  "/products/:productId/inventory",
  authenticate,
  requireAdmin,
  productController.getInventoryLogs,
);

// ============================================
// PUBLIC CAMPAIGNS (spec 057)
// ============================================
router.get(
  "/campaigns",
  cachePublicResponse(),
  optionalAuthenticate,
  campaignController.listPublicCampaigns,
);
router.get(
  "/campaigns/slugs",
  cachePublicResponse(),
  optionalAuthenticate,
  campaignController.listPublicCampaignSlugs,
);
router.get(
  "/campaigns/slug/:slug/products",
  cachePublicResponse(),
  optionalAuthenticate,
  campaignController.getPublicCampaignProducts,
);
router.get(
  "/campaigns/slug/:slug",
  cachePublicResponse(),
  optionalAuthenticate,
  campaignController.getPublicCampaignBySlug,
);

// ============================================
// PUBLIC SALES (spec 057)
// ============================================
router.get("/sales", cachePublicResponse(), optionalAuthenticate, saleController.listPublicSales);
// Live kits (spec 057 §6, §8): empty while the Kits switch is off. The by-slug route is declared first only for
// readability; the two paths cannot clash.
router.get("/kits", cachePublicResponse(), optionalAuthenticate, kitController.listPublicKits);
router.get(
  "/kits/slug/:slug",
  cachePublicResponse(),
  optionalAuthenticate,
  kitController.getPublicKitBySlug,
);
// Live spend-and-save terms (spec 057 §8): empty while the Spend and save switch is off.
router.get(
  "/spend-deals",
  cachePublicResponse(),
  optionalAuthenticate,
  spendDealController.listPublicSpendDeals,
);

export default router;
