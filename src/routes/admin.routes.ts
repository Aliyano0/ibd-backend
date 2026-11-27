import { Router } from "express";
import * as adminController from "@controllers/admin.controller.js";
import * as productController from "@controllers/product.controller.js";
import * as storeSettingsController from "@controllers/store-settings.controller.js";
import { authenticate } from "@middleware/auth.middleware.js";
import { requireRole } from "@middleware/role.middleware.js";
import { validate } from "@middleware/validate.middleware.js";
import { uploadMultipleImages } from "@middleware/upload.middleware.js";
import { validateBody } from "@middleware/validate.middleware.js";
import {
  dashboardStatsQuerySchema,
  dashboardOverviewQuerySchema,
  reportsQuerySchema,
  userListQuerySchema,
  updateUserRoleSchema,
  updateUserStatusSchema,
  lowStockQuerySchema,
} from "@validators/admin.validator.js";
import { updateFeatureSchema } from "@validators/store-settings.validator.js";
import {
  createProductSchema,
  updateProductSchema,
  addInventoryLogSchema,
  createCategorySchema,
  updateCategorySchema,
} from "@validators/product.validator.js";
import * as brandController from "@controllers/brand.controller.js";
import {
  createBrandSchema,
  updateBrandSchema,
  reorderBrandsSchema,
} from "@validators/brand.validator.js";

const router = Router();

// Every admin route needs authentication.
router.use(authenticate);

// ── Read-only routes a MODERATOR may also use (spec 048) ─────────────────────────────────
// Declared BEFORE the admin-only gate below; Express runs middleware in declaration order.

// Dashboard statistics
router.get(
  "/dashboard/stats",
  requireRole("ADMIN", "MODERATOR"),
  validate({ query: dashboardStatsQuerySchema }),
  adminController.getDashboardStats,
);

// Dashboard overview: attention counts, today, trend, recent orders (spec 048)
router.get(
  "/dashboard/overview",
  requireRole("ADMIN", "MODERATOR"),
  validate({ query: dashboardOverviewQuerySchema }),
  adminController.getDashboardOverview,
);

// Low stock products
router.get(
  "/products/low-stock",
  requireRole("ADMIN", "MODERATOR"),
  validate({ query: lowStockQuerySchema }),
  adminController.getLowStockProducts,
);

// Reports
router.get(
  "/reports",
  requireRole("ADMIN", "MODERATOR"),
  validate({ query: reportsQuerySchema }),
  adminController.generateReports,
);

// ── Everything below is ADMIN only ───────────────────────────────────────────────────────
router.use(requireRole("ADMIN"));

// User management
router.get("/users", validate({ query: userListQuerySchema }), adminController.getUsers);

router.put(
  "/users/:id/role",
  validate({ body: updateUserRoleSchema }),
  adminController.updateUserRole,
);

router.put(
  "/users/:id/status",
  validate({ body: updateUserStatusSchema }),
  adminController.updateUserStatus,
);

// ============================================
// PRODUCT MANAGEMENT (ADMIN ONLY)
// ============================================

// Create product
router.post("/products", validateBody(createProductSchema), productController.createProduct);

// Update product
router.put("/products/:id", validateBody(updateProductSchema), productController.updateProduct);

// Delete product (soft delete)
router.delete("/products/:id", productController.deleteProduct);

// Upload product images to Cloudinary
router.post("/products/:id/images", uploadMultipleImages, productController.uploadProductImages);

// Delete product image from Cloudinary and database
router.delete(
  "/products/:productId/images/:id",
  productController.deleteProductImageWithCloudinary,
);

// Upload variant images to Cloudinary
router.post(
  "/variants/:variantId/images",
  uploadMultipleImages,
  productController.uploadVariantImages,
);

// Update product stock/inventory
router.post(
  "/products/inventory",
  validateBody(addInventoryLogSchema),
  productController.addInventoryLog,
);

// Get inventory logs for a product
router.get("/products/:productId/inventory", productController.getInventoryLogs);

// ============================================
// CATEGORY MANAGEMENT (ADMIN ONLY)
// ============================================

// Create category
router.post("/categories", validateBody(createCategorySchema), productController.createCategory);

// Update category
router.put("/categories/:id", validateBody(updateCategorySchema), productController.updateCategory);

// Delete category
router.delete("/categories/:id", productController.deleteCategory);

// ── Brands and publishers (spec 052) ─────────────────────────────────────────────────────
router.get("/brands", brandController.listBrandsForAdmin);
router.post("/brands", validateBody(createBrandSchema), brandController.createBrand);
// Before "/brands/:id", which would otherwise take "reorder" for an id.
router.put("/brands/reorder", validateBody(reorderBrandsSchema), brandController.reorderBrands);
router.put("/brands/:id", validateBody(updateBrandSchema), brandController.updateBrand);
router.delete("/brands/:id", brandController.removeBrand);

// ============================================
// FEATURE SWITCHES (ADMIN ONLY — spec 047)
// ============================================

router.get("/features", storeSettingsController.listFeatures);
router.patch(
  "/features/:id",
  validateBody(updateFeatureSchema),
  storeSettingsController.updateFeature,
);

export default router;
