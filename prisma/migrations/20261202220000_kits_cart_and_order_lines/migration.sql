-- Spec 057 §6 (kits, BE 4): kit images, the account-cart kit line and the kit fields on order lines. Additive only.
-- AlterTable
ALTER TABLE "kits" ADD COLUMN     "images" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "kit_group_id" TEXT,
ADD COLUMN     "kit_id" TEXT,
ADD COLUMN     "kit_name" TEXT;

-- CreateTable
CREATE TABLE "cart_kits" (
    "id" TEXT NOT NULL,
    "cartId" TEXT NOT NULL,
    "kitId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "choices" JSONB NOT NULL DEFAULT '{}',
    "choices_key" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cart_kits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cart_kits_cartId_idx" ON "cart_kits"("cartId");

-- CreateIndex
CREATE INDEX "cart_kits_kitId_idx" ON "cart_kits"("kitId");

-- CreateIndex
CREATE UNIQUE INDEX "cart_kits_cartId_kitId_choices_key_key" ON "cart_kits"("cartId", "kitId", "choices_key");

-- CreateIndex
CREATE INDEX "order_items_kit_group_id_idx" ON "order_items"("kit_group_id");

-- AddForeignKey
ALTER TABLE "cart_kits" ADD CONSTRAINT "cart_kits_cartId_fkey" FOREIGN KEY ("cartId") REFERENCES "carts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_kits" ADD CONSTRAINT "cart_kits_kitId_fkey" FOREIGN KEY ("kitId") REFERENCES "kits"("id") ON DELETE CASCADE ON UPDATE CASCADE;

