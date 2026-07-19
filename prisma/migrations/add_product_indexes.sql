-- Migration: Add Performance Indexes for Product Queries
-- Purpose: Speed up product listing and filtering queries
-- Date: 2026-07-20

-- Product table indexes for common filters and sorts
CREATE INDEX IF NOT EXISTS "idx_products_slug" ON "products"("slug");
CREATE INDEX IF NOT EXISTS "idx_products_sku" ON "products"("sku");
CREATE INDEX IF NOT EXISTS "idx_products_is_active" ON "products"("isActive") WHERE "isActive" = true;
CREATE INDEX IF NOT EXISTS "idx_products_is_featured" ON "products"("isFeatured") WHERE "isFeatured" = true;
CREATE INDEX IF NOT EXISTS "idx_products_is_new" ON "products"("isNewArrival") WHERE "isNewArrival" = true;
CREATE INDEX IF NOT EXISTS "idx_products_in_stock" ON "products"("inStock") WHERE "inStock" = true;

-- Composite indexes for common query patterns
CREATE INDEX IF NOT EXISTS "idx_products_active_featured" ON "products"("isActive", "isFeatured") WHERE "isActive" = true AND "isFeatured" = true;
CREATE INDEX IF NOT EXISTS "idx_products_active_new" ON "products"("isActive", "isNewArrival") WHERE "isActive" = true AND "isNewArrival" = true;

-- Price range queries
CREATE INDEX IF NOT EXISTS "idx_products_price" ON "products"("price");
CREATE INDEX IF NOT EXISTS "idx_products_active_price" ON "products"("isActive", "price") WHERE "isActive" = true;

-- Stock quantity for filtering
CREATE INDEX IF NOT EXISTS "idx_products_stock_qty" ON "products"("stockQuantity");

-- Sorting indexes
CREATE INDEX IF NOT EXISTS "idx_products_created_at" ON "products"("createdAt" DESC);
CREATE INDEX IF NOT EXISTS "idx_products_rating" ON "products"("averageRating" DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS "idx_products_reviews" ON "products"("totalReviews" DESC);

-- Text search optimization (for name/description search)
CREATE INDEX IF NOT EXISTS "idx_products_name_gin" ON "products" USING gin(to_tsvector('english', name));
CREATE INDEX IF NOT EXISTS "idx_products_description_gin" ON "products" USING gin(to_tsvector('english', COALESCE(description, '')));

-- ProductCategory junction table indexes
CREATE INDEX IF NOT EXISTS "idx_product_categories_product_id" ON "product_categories"("productId");
CREATE INDEX IF NOT EXISTS "idx_product_categories_category_id" ON "product_categories"("categoryId");

-- ProductImage indexes
CREATE INDEX IF NOT EXISTS "idx_product_images_product_id" ON "product_images"("productId");
CREATE INDEX IF NOT EXISTS "idx_product_images_display_order" ON "product_images"("displayOrder");

-- ProductVariant indexes
CREATE INDEX IF NOT EXISTS "idx_product_variants_product_id" ON "product_variants"("productId");

-- ProductSpecification indexes
CREATE INDEX IF NOT EXISTS "idx_product_specifications_product_id" ON "product_specifications"("productId");

-- Review indexes
CREATE INDEX IF NOT EXISTS "idx_reviews_product_id" ON "reviews"("productId");
CREATE INDEX IF NOT EXISTS "idx_reviews_rating" ON "reviews"("rating");
