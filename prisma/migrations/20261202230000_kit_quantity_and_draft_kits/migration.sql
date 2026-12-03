-- Spec 057 §6 (kits, BE 4b): how many kits an order's kit group is, and the kits in a saved checkout. Additive only.
-- AlterTable
ALTER TABLE "draft_orders" ADD COLUMN     "kits" JSONB;

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "kit_quantity" INTEGER;

