-- AlterTable
-- COD payment collection timestamp (admin "Mark Payment Collected").
-- Additive + nullable, so it is safe to apply on a populated database.
ALTER TABLE "orders" ADD COLUMN     "paymentCollectedAt" TIMESTAMP(3);
