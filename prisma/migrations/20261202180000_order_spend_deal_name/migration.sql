-- Spec 057 §5.3: the spend-and-save deal whose saving is in `discount_amount`. Additive and empty by default.
ALTER TABLE "orders" ADD COLUMN "spend_deal_name" TEXT;
