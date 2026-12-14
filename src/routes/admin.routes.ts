import { Router } from "express";
import * as adminController from "@controllers/admin.controller.js";
import * as productController from "@controllers/product.controller.js";
import * as storeSettingsController from "@controllers/store-settings.controller.js";
import { authenticate } from "@middleware/auth.middleware.js";
import { requireRole } from "@middleware/role.middleware.js";
import { validate } from "@middleware/validate.middleware.js";
import { uploadMultipleImages, uploadSingleImage } from "@middleware/upload.middleware.js";
import { validateBody } from "@middleware/validate.middleware.js";
import {
  dashboardStatsQuerySchema,
  dashboardOverviewQuerySchema,
  dashboardOrdersQuerySchema,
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
import * as campaignController from "@controllers/campaign.controller.js";
import * as saleController from "@controllers/sale.controller.js";
import * as quantityDealController from "@controllers/quantity-deal.controller.js";
import * as spendDealController from "@controllers/spend-deal.controller.js";
import * as kitController from "@controllers/kit.controller.js";
import {
  createKitSchema,
  updateKitSchema,
  switchKitSchema,
  copyKitSchema,
} from "@validators/kit.validator.js";
import {
  createQuantityDealSchema,
  updateQuantityDealSchema,
  createSpendDealSchema,
  updateSpendDealSchema,
  switchDealSchema,
  copyDealSchema,
} from "@validators/basket-deal.validator.js";
import {
  createCampaignSchema,
  updateCampaignSchema,
  switchCampaignSchema,
  copyCampaignSchema,
} from "@validators/campaign.validator.js";
import {
  createSaleSchema,
  updateSaleSchema,
  switchSaleSchema,
  copySaleSchema,
} from "@validators/sale.validator.js";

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

// Dashboard order list, filtered by status, payment method or payment (spec 064)
router.get(
  "/dashboard/orders",
  requireRole("ADMIN", "MODERATOR"),
  validate({ query: dashboardOrdersQuerySchema }),
  adminController.getDashboardOrders,
);

// Low stock products
router.get(
  "/products/low-stock",
  requireRole("ADMIN", "MODERATOR"),
  validate({ query: lowStockQuerySchema }),
  adminController.getLowStockProducts,
);

// Reports. The customer report and every CSV are refused to moderators in the controller (spec 064)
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
// CAMPAIGNS (spec 057)
// ============================================
router.get("/campaigns", campaignController.listCampaigns);
router.post("/campaigns", validateBody(createCampaignSchema), campaignController.createCampaign);
// Hero image upload (spec 054 FE 3): one `image` file, returns its Cloudinary address. Before "/campaigns/:id/…".
router.post("/campaigns/hero-image", uploadSingleImage, campaignController.uploadCampaignHero);
// Before "/campaigns/:id" so "/copy" etc. are not mistaken for an id.
router.post(
  "/campaigns/:id/copy",
  validateBody(copyCampaignSchema),
  campaignController.copyCampaign,
);
router.get("/campaigns/:id", campaignController.getCampaign);
router.put("/campaigns/:id", validateBody(updateCampaignSchema), campaignController.updateCampaign);
router.patch(
  "/campaigns/:id/switch",
  validateBody(switchCampaignSchema),
  campaignController.toggleCampaign,
);
router.delete("/campaigns/:id", campaignController.archiveCampaign);

// ============================================
// SALES (spec 057)
// ============================================
router.get("/sales", saleController.listSales);
router.post("/sales", validateBody(createSaleSchema), saleController.createSale);
router.post("/sales/preview", validateBody(createSaleSchema), saleController.previewSale);
// Before "/sales/:id" so "/preview" etc. are not mistaken for an id.
router.get("/sales/:id", saleController.getSale);
router.put("/sales/:id", validateBody(updateSaleSchema), saleController.updateSale);
router.patch("/sales/:id/switch", validateBody(switchSaleSchema), saleController.toggleSale);
router.delete("/sales/:id", saleController.archiveSale);
router.post("/sales/:id/copy", validateBody(copySaleSchema), saleController.copySale);

// ============================================
// QUANTITY DEALS (spec 057)
// ============================================
router.get("/quantity-deals", quantityDealController.listQuantityDeals);
router.post(
  "/quantity-deals",
  validateBody(createQuantityDealSchema),
  quantityDealController.createQuantityDeal,
);
router.post(
  "/quantity-deals/preview",
  validateBody(createQuantityDealSchema),
  quantityDealController.previewQuantityDeal,
);
// Before "/quantity-deals/:id" so "/preview" is not mistaken for an id.
router.get("/quantity-deals/:id", quantityDealController.getQuantityDeal);
router.put(
  "/quantity-deals/:id",
  validateBody(updateQuantityDealSchema),
  quantityDealController.updateQuantityDeal,
);
router.patch(
  "/quantity-deals/:id/switch",
  validateBody(switchDealSchema),
  quantityDealController.toggleQuantityDeal,
);
router.delete("/quantity-deals/:id", quantityDealController.archiveQuantityDeal);
router.post(
  "/quantity-deals/:id/copy",
  validateBody(copyDealSchema),
  quantityDealController.copyQuantityDeal,
);

// ============================================
// SPEND AND SAVE (spec 057)
// ============================================
router.get("/spend-deals", spendDealController.listSpendDeals);
router.post(
  "/spend-deals",
  validateBody(createSpendDealSchema),
  spendDealController.createSpendDeal,
);
router.post(
  "/spend-deals/preview",
  validateBody(createSpendDealSchema),
  spendDealController.previewSpendDeal,
);
router.get("/spend-deals/:id", spendDealController.getSpendDeal);
router.put(
  "/spend-deals/:id",
  validateBody(updateSpendDealSchema),
  spendDealController.updateSpendDeal,
);
router.patch(
  "/spend-deals/:id/switch",
  validateBody(switchDealSchema),
  spendDealController.toggleSpendDeal,
);
router.delete("/spend-deals/:id", spendDealController.archiveSpendDeal);
router.post(
  "/spend-deals/:id/copy",
  validateBody(copyDealSchema),
  spendDealController.copySpendDeal,
);

// ============================================
// KITS (spec 057)
// ============================================
router.get("/kits", kitController.listKits);
router.post("/kits", validateBody(createKitSchema), kitController.createKit);
router.post("/kits/preview", validateBody(createKitSchema), kitController.previewKit);
// One kit picture to Cloudinary (spec 054 FE 5); before "/kits/:id".
router.post("/kits/image", uploadSingleImage, kitController.uploadKitImage);
// Before "/kits/:id" so "/preview" is not mistaken for an id.
router.get("/kits/:id", kitController.getKit);
router.put("/kits/:id", validateBody(updateKitSchema), kitController.updateKit);
router.patch("/kits/:id/switch", validateBody(switchKitSchema), kitController.toggleKit);
router.delete("/kits/:id", kitController.archiveKit);
router.post("/kits/:id/copy", validateBody(copyKitSchema), kitController.copyKit);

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
