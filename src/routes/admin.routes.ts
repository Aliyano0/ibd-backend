import { Router } from 'express';
import * as adminController from '@controllers/admin.controller.js';
import * as productController from '@controllers/product.controller.js';
import { authenticate } from '@middleware/auth.middleware.js';
import { requireRole } from '@middleware/role.middleware.js';
import { validate } from '@middleware/validate.middleware.js';
import { uploadMultipleImages } from '@middleware/upload.middleware.js';
import { validateBody } from '@middleware/validate.middleware.js';
import {
  dashboardStatsQuerySchema,
  reportsQuerySchema,
  userListQuerySchema,
  updateUserRoleSchema,
  updateUserStatusSchema,
  lowStockQuerySchema,
} from '@validators/admin.validator.js';
import {
  createProductSchema,
  updateProductSchema,
  addInventoryLogSchema,
  createCategorySchema,
  updateCategorySchema,
} from '@validators/product.validator.js';

const router = Router();

// All admin routes require authentication and ADMIN role
router.use(authenticate, requireRole('ADMIN'));

// Dashboard statistics
router.get(
  '/dashboard/stats',
  validate({ query: dashboardStatsQuerySchema }),
  adminController.getDashboardStats
);

// Low stock products
router.get(
  '/products/low-stock',
  validate({ query: lowStockQuerySchema }),
  adminController.getLowStockProducts
);

// User management
router.get('/users', validate({ query: userListQuerySchema }), adminController.getUsers);

router.put(
  '/users/:id/role',
  validate({ body: updateUserRoleSchema }),
  adminController.updateUserRole
);

router.put(
  '/users/:id/status',
  validate({ body: updateUserStatusSchema }),
  adminController.updateUserStatus
);

// Reports
router.get(
  '/reports',
  validate({ query: reportsQuerySchema }),
  adminController.generateReports
);

// ============================================
// PRODUCT MANAGEMENT (ADMIN ONLY)
// ============================================

// Create product
router.post(
  '/products',
  validateBody(createProductSchema),
  productController.createProduct
);

// Update product
router.put(
  '/products/:id',
  validateBody(updateProductSchema),
  productController.updateProduct
);

// Delete product (soft delete)
router.delete('/products/:id', productController.deleteProduct);

// Upload product images to Cloudinary
router.post(
  '/products/:id/images',
  uploadMultipleImages,
  productController.uploadProductImages
);

// Delete product image from Cloudinary and database
router.delete(
  '/products/:productId/images/:id',
  productController.deleteProductImageWithCloudinary
);

// Upload variant images to Cloudinary
router.post(
  '/variants/:variantId/images',
  uploadMultipleImages,
  productController.uploadVariantImages
);

// Update product stock/inventory
router.post(
  '/products/inventory',
  validateBody(addInventoryLogSchema),
  productController.addInventoryLog
);

// Get inventory logs for a product
router.get('/products/:productId/inventory', productController.getInventoryLogs);

// ============================================
// CATEGORY MANAGEMENT (ADMIN ONLY)
// ============================================

// Create category
router.post(
  '/categories',
  validateBody(createCategorySchema),
  productController.createCategory
);

// Update category
router.put(
  '/categories/:id',
  validateBody(updateCategorySchema),
  productController.updateCategory
);

// Delete category
router.delete('/categories/:id', productController.deleteCategory);

export default router;
