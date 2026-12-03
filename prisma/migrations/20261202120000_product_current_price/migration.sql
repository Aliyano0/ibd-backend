-- Spec 057 §7.4: the listing price while a timed sale applies. Additive and empty by default; empty means "price".
ALTER TABLE "products" ADD COLUMN "currentPrice" DECIMAL(10,2);
