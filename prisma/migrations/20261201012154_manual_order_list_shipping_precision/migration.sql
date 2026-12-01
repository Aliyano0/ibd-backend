/*
  Warnings:

  - You are about to alter the column `list_shipping_cost` on the `orders` table. The data in that column could be lost. The data in that column will be cast from `Decimal(65,30)` to `Decimal(10,2)`.

*/
-- AlterTable
ALTER TABLE "orders" ALTER COLUMN "list_shipping_cost" SET DATA TYPE DECIMAL(10,2);
