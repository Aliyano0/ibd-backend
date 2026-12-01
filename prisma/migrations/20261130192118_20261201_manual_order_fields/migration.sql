-- CreateEnum
CREATE TYPE "OrderSource" AS ENUM ('WEB', 'MANUAL');

-- CreateEnum
CREATE TYPE "OrderChannel" AS ENUM ('WHATSAPP', 'MESSENGER', 'PHONE', 'IN_STORE', 'OTHER');

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "channel" "OrderChannel",
ADD COLUMN     "created_by_staff_id" TEXT,
ADD COLUMN     "discount_reason" TEXT,
ADD COLUMN     "list_shipping_cost" DECIMAL(65,30),
ADD COLUMN     "source" "OrderSource" DEFAULT 'WEB';

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN "list_unit_price" DECIMAL(65,30);
