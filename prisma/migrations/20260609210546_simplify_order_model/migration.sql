/*
  Warnings:

  - You are about to drop the column `billingAddressId` on the `orders` table. All the data in the column will be lost.
  - You are about to drop the column `shippingAddressId` on the `orders` table. All the data in the column will be lost.
  - You are about to drop the column `totalAmount` on the `orders` table. All the data in the column will be lost.
  - Added the required column `billingAddress` to the `orders` table without a default value. This is not possible if the table is not empty.
  - Added the required column `shippingAddress` to the `orders` table without a default value. This is not possible if the table is not empty.
  - Added the required column `total` to the `orders` table without a default value. This is not possible if the table is not empty.

*/
-- DropForeignKey
ALTER TABLE "orders" DROP CONSTRAINT "orders_billingAddressId_fkey";

-- DropForeignKey
ALTER TABLE "orders" DROP CONSTRAINT "orders_shippingAddressId_fkey";

-- AlterTable
ALTER TABLE "orders" DROP COLUMN "billingAddressId",
DROP COLUMN "shippingAddressId",
DROP COLUMN "totalAmount",
ADD COLUMN     "adminNotes" TEXT,
ADD COLUMN     "billingAddress" JSONB NOT NULL,
ADD COLUMN     "shippingAddress" JSONB NOT NULL,
ADD COLUMN     "total" DECIMAL(10,2) NOT NULL,
ALTER COLUMN "shippingCost" SET DEFAULT 0;
