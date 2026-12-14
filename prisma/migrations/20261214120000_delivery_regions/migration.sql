-- Spec 063: delivery prices by region. Additive only: no existing column or price changes.
-- AlterTable
ALTER TABLE "shipping_methods" ADD COLUMN     "karachi_only" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "offered_in_karachi" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "shipping_region" TEXT;

-- CreateTable
CREATE TABLE "shipping_rates" (
    "id" TEXT NOT NULL,
    "shipping_method_id" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "charge" DECIMAL(10,2) NOT NULL,
    "free_shipping_threshold" DECIMAL(10,2),
    "duration" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shipping_rates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shipping_rates_shipping_method_id_region_key" ON "shipping_rates"("shipping_method_id", "region");

-- AddForeignKey
ALTER TABLE "shipping_rates" ADD CONSTRAINT "shipping_rates_shipping_method_id_fkey" FOREIGN KEY ("shipping_method_id") REFERENCES "shipping_methods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Overnight delivery is for Karachi only (owner decision, 2026-12-05). It was only words in its name until now.
UPDATE "shipping_methods" SET "karachi_only" = true WHERE "code" = 'overnight';
