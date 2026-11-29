import { z } from "zod";

/**
 * A category photo must live on our own Cloudinary account (spec 045 Part B). Pinning the host stops
 * the admin form being used to point storefront images at arbitrary third-party URLs.
 */
const cloudinaryImageUrl = z
  .string()
  .url("Image must be a valid URL")
  .max(500)
  .refine((u) => {
    const cloud = process.env.CLOUDINARY_CLOUD_NAME;
    const prefix = cloud ? `https://res.cloudinary.com/${cloud}/` : "https://res.cloudinary.com/";
    return u.startsWith(prefix);
  }, "Image must be hosted on our Cloudinary account");

// Category Validators
export const createCategorySchema = z.object({
  name: z.string().min(2, "Category name must be at least 2 characters"),
  slug: z
    .string()
    .min(2)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must be lowercase with hyphens only"),
  description: z.string().optional(),
  imageUrl: cloudinaryImageUrl.nullable().optional(),
  parentId: z.string().optional(),
  displayOrder: z.number().int().min(0).default(0),
  isActive: z.boolean().default(true),
});

export const updateCategorySchema = z.object({
  name: z.string().min(2).optional(),
  slug: z
    .string()
    .min(2)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .optional(),
  description: z.string().optional(),
  imageUrl: cloudinaryImageUrl.nullable().optional(),
  parentId: z.string().nullable().optional(),
  displayOrder: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
});

// Product Validators
export const createProductSchema = z.object({
  name: z.string().min(2, "Product name must be at least 2 characters"),
  slug: z
    .string()
    .min(2)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must be lowercase with hyphens only"),
  description: z.string().optional(),
  sku: z.string().min(2, "SKU is required"),
  inStock: z.boolean().default(true),
  categoryIds: z.array(z.string()).min(1, "At least one category is required"),
  price: z.number().positive("Price must be positive"),
  originalPrice: z.number().positive("Original price must be positive").optional(),
  stockQuantity: z.number().int().min(0).default(0),
  lowStockThreshold: z.number().int().min(0).default(10),
  badges: z
    .array(z.enum(["SALE", "HOT", "NEW", "LIMITED"]))
    .max(2, "Maximum 2 badges allowed")
    .default([]),
  isFeatured: z.boolean().default(false),
  isNewArrival: z.boolean().default(false),
  locallyManufactured: z.boolean().default(false),
  isActive: z.boolean().default(true),
  // Can customers add gift wrap to this product? (spec 047)
  giftWrapAvailable: z.boolean().default(true),
  // Brand or publisher (spec 052). `null` means none.
  brandId: z.string().min(1).nullable().optional(),
});

export const updateProductSchema = z.object({
  name: z.string().min(2).optional(),
  slug: z
    .string()
    .min(2)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .optional(),
  description: z.string().optional(),
  sku: z.string().min(2).optional(),
  inStock: z.boolean().default(true),
  categoryIds: z.array(z.string()).min(1).optional(),
  price: z.number().positive().optional(),
  originalPrice: z.number().positive().optional().nullable(),
  stockQuantity: z.number().int().min(0).optional(),
  lowStockThreshold: z.number().int().min(0).optional(),
  badges: z
    .array(z.enum(["SALE", "HOT", "NEW", "LIMITED"]))
    .max(2, "Maximum 2 badges allowed")
    .optional(),
  isFeatured: z.boolean().optional(),
  isNewArrival: z.boolean().optional(),
  locallyManufactured: z.boolean().optional(),
  isActive: z.boolean().optional(),
  giftWrapAvailable: z.boolean().optional(),
  // Not sent = unchanged; `null` removes the brand.
  brandId: z.string().min(1).nullable().optional(),
});

// Product Variant Attribute Schema
export const variantAttributesSchema = z
  .object({
    size: z.string().optional(), // A4, A5, Letter, Legal, Custom
    color: z.string().optional(), // Red, Blue, Green, etc.
    bindingType: z.string().optional(), // Spiral, Hardbound, Softbound, Stapled
    paperQuality: z.string().optional(), // 70 GSM, 80 GSM, 100 GSM
    pageCount: z.number().int().positive().optional(), // 100, 200, 300
    material: z.string().optional(), // Plastic, Cardboard, Leather, Metal
    packSize: z.number().int().positive().optional(), // 1, 5, 10, 12
    dimensions: z.string().optional(), // Custom dimensions like "210x297mm"
  })
  .refine((val) => Object.keys(val).length > 0, {
    message: "At least one attribute must be specified",
  });

// Product Variant Validators
export const createVariantSchema = z.object({
  productId: z.string().min(1, "Product ID is required"),
  name: z.string().min(1).max(200, "Variant name must be 1-200 characters"),
  sku: z.string().min(1).max(100, "SKU must be 1-100 characters"),
  price: z.number().positive("Price must be positive"),
  originalPrice: z.number().positive("Original price must be positive").optional(),
  stockQuantity: z.number().int().min(0, "Stock cannot be negative").default(0),
  attributes: variantAttributesSchema,
  isActive: z.boolean().default(true),
  isDefault: z.boolean().default(false),
  sortOrder: z.number().int().min(0).default(0),
});

export const updateVariantSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  sku: z.string().min(1).max(100).optional(),
  price: z.number().positive().optional(),
  originalPrice: z.number().positive().optional(),
  stockQuantity: z.number().int().min(0).optional(),
  attributes: variantAttributesSchema.optional(),
  isActive: z.boolean().optional(),
  isDefault: z.boolean().optional(),
  sortOrder: z.number().int().min(0).optional(),
});

// Bulk Variant Operations
export const bulkCreateVariantsSchema = z.object({
  productId: z.string().min(1, "Product ID is required"),
  variants: z
    .array(createVariantSchema.omit({ productId: true }))
    .min(1, "At least one variant is required")
    .max(50, "Maximum 50 variants allowed per request"),
});

export const bulkUpdateVariantsSchema = z.object({
  updates: z
    .array(
      z.object({
        variantId: z.string().min(1, "Variant ID is required"),
        // Which variant is the default also lives on the product, so it changes only through
        // PATCH /products/:productId/default-variant (or a single-variant update). Refused, not silently dropped.
        data: updateVariantSchema.refine((data) => data.isDefault === undefined, {
          message:
            "isDefault cannot be changed in bulk; use the product's default-variant endpoint",
          path: ["isDefault"],
        }),
      }),
    )
    .min(1)
    .max(50, "Maximum 50 updates allowed per request"),
});

export const bulkDeleteVariantsSchema = z.object({
  variantIds: z
    .array(z.string())
    .min(1, "At least one variant ID is required")
    .max(50, "Maximum 50 variants allowed per request"),
});

// Bulk Category Operations
export const bulkCreateCategoriesSchema = z.object({
  categories: z
    .array(createCategorySchema)
    .min(1, "At least one category is required")
    .max(50, "Maximum 50 categories allowed per request"),
});

export const bulkDeleteCategoriesSchema = z.object({
  categoryIds: z
    .array(z.string())
    .min(1, "At least one category ID is required")
    .max(50, "Maximum 50 categories allowed per request"),
});

export const setDefaultVariantSchema = z.object({
  variantId: z.string().min(1, "Variant ID is required"),
});

// Product Variant Image Validators
export const addVariantImageSchema = z.object({
  variantId: z.string().min(1, "Variant ID is required"),
  url: z.url("Valid image URL is required"),
  altText: z.string().optional(),
  displayOrder: z.number().int().min(0).default(0),
});

export const updateVariantImageSchema = z.object({
  url: z.url().optional(),
  altText: z.string().optional(),
  displayOrder: z.number().int().min(0).optional(),
});

// Product Image Validators
export const addProductImageSchema = z.object({
  productId: z.string().min(1, "Product ID is required"),
  url: z.url("Valid image URL is required"),
  altText: z.string().optional(),
  displayOrder: z.number().int().min(0).default(0),
});

export const updateProductImageSchema = z.object({
  url: z.url().optional(),
  altText: z.string().optional(),
  displayOrder: z.number().int().min(0).optional(),
});

// Product Specification Validators
export const addSpecificationSchema = z.object({
  productId: z.string().min(1, "Product ID is required"),
  key: z.string().min(1, "Specification key is required"),
  value: z.string().min(1, "Specification value is required"),
});

export const updateSpecificationSchema = z.object({
  key: z.string().min(1).optional(),
  value: z.string().min(1).optional(),
});

// Inventory Log Validators
export const addInventoryLogSchema = z.object({
  productId: z.string().min(1, "Product ID is required"),
  type: z.enum(["ADDITION", "DEDUCTION", "ADJUSTMENT"], {
    message: "Type must be ADDITION, DEDUCTION, or ADJUSTMENT",
  }),
  quantity: z.number().int(),
  reason: z.string().optional(),
});

// Query Validators
export const productQuerySchema = z.object({
  page: z.string().optional().default("1"),
  limit: z.string().optional().default("10"),
  categoryId: z.string().optional(),
  categoryIds: z.string().optional(), // Comma-separated category IDs (OR semantics; each expands to its subcategories)
  brand: z.string().max(2000).optional(), // Comma-separated brand slugs (OR semantics, spec 052)
  search: z.string().optional(),
  isFeatured: z.string().optional(),
  isNewArrival: z.string().optional(),
  locallyManufactured: z.string().optional(),
  minPrice: z.string().optional(),
  maxPrice: z.string().optional(),
  inStock: z.string().optional(),
  includeInactive: z.string().optional(), // Allow admins to see soft-deleted products
  sortBy: z.string().optional().default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).optional().default("desc"),
  // Variant attribute filters
  size: z.string().optional(),
  color: z.string().optional(),
  bindingType: z.string().optional(),
  paperQuality: z.string().optional(),
  pageCount: z.string().optional(),
  material: z.string().optional(),
  packSize: z.string().optional(),
});

/** `GET /brands` (spec 052 §4.1): the list's filters, without paging, sorting or `includeInactive`. */
export const brandOptionsQuerySchema = productQuerySchema.pick({
  categoryId: true,
  categoryIds: true,
  search: true,
  isFeatured: true,
  isNewArrival: true,
  locallyManufactured: true,
  minPrice: true,
  maxPrice: true,
  inStock: true,
  brand: true,
});

export const categoryQuerySchema = z.object({
  page: z.string().optional().default("1"),
  limit: z.string().optional().default("10"),
  parentId: z.string().optional(),
  isActive: z.string().optional(),
});

// Type exports
export type CreateCategoryData = z.infer<typeof createCategorySchema>;
export type UpdateCategoryData = z.infer<typeof updateCategorySchema>;
export type CreateProductData = z.infer<typeof createProductSchema>;
export type UpdateProductData = z.infer<typeof updateProductSchema>;
export type VariantAttributes = z.infer<typeof variantAttributesSchema>;
export type CreateVariantData = z.infer<typeof createVariantSchema>;
export type UpdateVariantData = z.infer<typeof updateVariantSchema>;
export type BulkCreateVariantsData = z.infer<typeof bulkCreateVariantsSchema>;
export type BulkUpdateVariantsData = z.infer<typeof bulkUpdateVariantsSchema>;
export type BulkDeleteVariantsData = z.infer<typeof bulkDeleteVariantsSchema>;
export type BulkCreateCategoriesData = z.infer<typeof bulkCreateCategoriesSchema>;
export type BulkDeleteCategoriesData = z.infer<typeof bulkDeleteCategoriesSchema>;
export type SetDefaultVariantData = z.infer<typeof setDefaultVariantSchema>;
export type AddVariantImageData = z.infer<typeof addVariantImageSchema>;
export type UpdateVariantImageData = z.infer<typeof updateVariantImageSchema>;
export type AddProductImageData = z.infer<typeof addProductImageSchema>;
export type UpdateProductImageData = z.infer<typeof updateProductImageSchema>;
export type AddSpecificationData = z.infer<typeof addSpecificationSchema>;
export type UpdateSpecificationData = z.infer<typeof updateSpecificationSchema>;
export type AddInventoryLogData = z.infer<typeof addInventoryLogSchema>;
export type ProductQuery = z.infer<typeof productQuerySchema>;
export type BrandOptionsQuery = z.infer<typeof brandOptionsQuerySchema>;
export type CategoryQuery = z.infer<typeof categoryQuerySchema>;
