-- Spec 057 — Timed discounts, campaigns and kits
-- Create campaigns table
CREATE TABLE "campaigns" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT,
    "intro" TEXT,
    "heroImage" TEXT,
    "heroColor" TEXT,
    "bannerText" TEXT,
    "showOnHomepage" BOOLEAN NOT NULL DEFAULT false,
    "seoTitle" TEXT,
    "seoDescription" TEXT,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- Create sales table
CREATE TABLE "sales" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "discountType" "DiscountType" NOT NULL DEFAULT 'PERCENTAGE',
    "value" DECIMAL(10,2) NOT NULL,
    "targets" JSONB NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "campaignId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_pkey" PRIMARY KEY ("id")
);

-- Create quantity_deals table
CREATE TABLE "quantity_deals" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "targets" JSONB NOT NULL,
    "tiers" JSONB NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "campaignId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quantity_deals_pkey" PRIMARY KEY ("id")
);

-- Create spend_deals table
CREATE TABLE "spend_deals" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "minimum" DECIMAL(10,2) NOT NULL,
    "discountType" "DiscountType" NOT NULL DEFAULT 'PERCENTAGE',
    "value" DECIMAL(10,2) NOT NULL,
    "maximum" DECIMAL(10,2),
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "campaignId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "spend_deals_pkey" PRIMARY KEY ("id")
);

-- Create kits table
CREATE TABLE "kits" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "price" DECIMAL(10,2) NOT NULL,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "campaignId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kits_pkey" PRIMARY KEY ("id")
);

-- Create kit_items table
CREATE TABLE "kit_items" (
    "id" TEXT NOT NULL,
    "kitId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT,
    "shopper_chooses_option" BOOLEAN NOT NULL DEFAULT false,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "kit_items_pkey" PRIMARY KEY ("id")
);

-- Add columns to orders
ALTER TABLE "orders" ADD COLUMN     "auto_discount_amount" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "orders" ADD COLUMN     "auto_discount_name" TEXT;

-- Add columns to order_items
ALTER TABLE "order_items" ADD COLUMN     "regular_unit_price" DECIMAL(10,2);
ALTER TABLE "order_items" ADD COLUMN     "deal_type" TEXT;
ALTER TABLE "order_items" ADD COLUMN     "deal_name" TEXT;

-- Add kit relations to products and variants (handled via kit_items foreign keys, no columns needed here)

-- Create indexes
CREATE UNIQUE INDEX "campaigns_slug_key" ON "campaigns"("slug");
CREATE INDEX "campaigns_isActive_idx" ON "campaigns"("isActive");
CREATE INDEX "campaigns_startsAt_endsAt_idx" ON "campaigns"("startsAt", "endsAt");

CREATE INDEX "sales_campaignId_idx" ON "sales"("campaignId");
CREATE INDEX "sales_isActive_idx" ON "sales"("isActive");
CREATE INDEX "sales_startsAt_endsAt_idx" ON "sales"("startsAt", "endsAt");

CREATE INDEX "quantity_deals_campaignId_idx" ON "quantity_deals"("campaignId");
CREATE INDEX "quantity_deals_isActive_idx" ON "quantity_deals"("isActive");
CREATE INDEX "quantity_deals_startsAt_endsAt_idx" ON "quantity_deals"("startsAt", "endsAt");

CREATE INDEX "spend_deals_campaignId_idx" ON "spend_deals"("campaignId");
CREATE INDEX "spend_deals_isActive_idx" ON "spend_deals"("isActive");
CREATE INDEX "spend_deals_startsAt_endsAt_idx" ON "spend_deals"("startsAt", "endsAt");

CREATE UNIQUE INDEX "kits_slug_key" ON "kits"("slug");
CREATE INDEX "kits_isActive_idx" ON "kits"("isActive");
CREATE INDEX "kits_startsAt_endsAt_idx" ON "kits"("startsAt", "endsAt");

CREATE INDEX "kit_items_kitId_idx" ON "kit_items"("kitId");
CREATE INDEX "kit_items_productId_idx" ON "kit_items"("productId");

-- Add foreign keys
ALTER TABLE "sales" ADD CONSTRAINT "sales_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "quantity_deals" ADD CONSTRAINT "quantity_deals_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "spend_deals" ADD CONSTRAINT "spend_deals_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "kits" ADD CONSTRAINT "kits_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "kit_items" ADD CONSTRAINT "kit_items_kitId_fkey" FOREIGN KEY ("kitId") REFERENCES "kits"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "kit_items" ADD CONSTRAINT "kit_items_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "kit_items" ADD CONSTRAINT "kit_items_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;
