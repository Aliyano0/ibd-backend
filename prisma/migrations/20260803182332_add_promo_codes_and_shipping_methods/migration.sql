-- CreateEnum: Add DiscountType enum
CREATE TYPE "DiscountType" AS ENUM ('PERCENTAGE', 'FIXED_AMOUNT');

-- CreateTable: promo_codes
CREATE TABLE "promo_codes" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "discount_type" "DiscountType" NOT NULL,
    "discount_value" DECIMAL(10,2) NOT NULL,
    "min_order_value" DECIMAL(10,2),
    "max_discount" DECIMAL(10,2),
    "usage_limit" INTEGER,
    "usage_count" INTEGER NOT NULL DEFAULT 0,
    "per_user_limit" INTEGER,
    "start_date" TIMESTAMP(3) NOT NULL,
    "end_date" TIMESTAMP(3) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "promo_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable: shipping_methods
CREATE TABLE "shipping_methods" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "duration" TEXT NOT NULL,
    "base_cost" DECIMAL(10,2) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shipping_methods_pkey" PRIMARY KEY ("id")
);

-- AlterTable: orders - Add new columns
ALTER TABLE "orders" ADD COLUMN "shipping_method_id" TEXT;
ALTER TABLE "orders" ADD COLUMN "promo_code_id" TEXT;
ALTER TABLE "orders" ADD COLUMN "discount_amount" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- CreateIndex: promo_codes
CREATE UNIQUE INDEX "promo_codes_code_key" ON "promo_codes"("code");
CREATE INDEX "promo_codes_code_is_active_idx" ON "promo_codes"("code", "is_active");

-- CreateIndex: shipping_methods
CREATE UNIQUE INDEX "shipping_methods_code_key" ON "shipping_methods"("code");
CREATE INDEX "shipping_methods_is_active_display_order_idx" ON "shipping_methods"("is_active", "display_order");

-- CreateIndex: orders - Add indexes for new foreign keys
CREATE INDEX "orders_shipping_method_id_idx" ON "orders"("shipping_method_id");
CREATE INDEX "orders_promo_code_id_idx" ON "orders"("promo_code_id");

-- AddForeignKey: orders -> shipping_methods
ALTER TABLE "orders" ADD CONSTRAINT "orders_shipping_method_id_fkey"
    FOREIGN KEY ("shipping_method_id") REFERENCES "shipping_methods"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey: orders -> promo_codes
ALTER TABLE "orders" ADD CONSTRAINT "orders_promo_code_id_fkey"
    FOREIGN KEY ("promo_code_id") REFERENCES "promo_codes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed shipping methods
INSERT INTO "shipping_methods" (id, name, code, description, duration, base_cost, is_active, display_order, created_at, updated_at) VALUES
    (gen_random_uuid()::text, 'Standard Delivery', 'standard', 'Delivery within 5-7 business days', '5-7 business days', 0, true, 1, NOW(), NOW()),
    (gen_random_uuid()::text, 'Express Delivery', 'express', 'Delivery within 2-3 business days', '2-3 business days', 150, true, 2, NOW(), NOW()),
    (gen_random_uuid()::text, 'Overnight Delivery', 'overnight', 'Next business day delivery', 'Next business day', 350, true, 3, NOW(), NOW());

-- Seed sample promo codes
INSERT INTO "promo_codes" (id, code, discount_type, discount_value, min_order_value, max_discount, usage_limit, usage_count, per_user_limit, start_date, end_date, is_active, created_at, updated_at) VALUES
    (gen_random_uuid()::text, 'IBD10', 'PERCENTAGE', 10, NULL, NULL, 1000, 0, NULL, NOW(), NOW() + INTERVAL '1 year', true, NOW(), NOW()),
    (gen_random_uuid()::text, 'SAVE20', 'PERCENTAGE', 20, 1000, NULL, 500, 0, 1, NOW(), NOW() + INTERVAL '1 year', true, NOW(), NOW()),
    (gen_random_uuid()::text, 'WELCOME15', 'PERCENTAGE', 15, NULL, 200, NULL, 0, 1, NOW(), NOW() + INTERVAL '1 year', true, NOW(), NOW());
