-- Optional gift wrap (spec 047). Additive: every new column has a default, so existing rows and old code keep working.

ALTER TABLE "products"    ADD COLUMN "gift_wrap_available" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "cart_items"  ADD COLUMN "gift_wrap" BOOLEAN NOT NULL DEFAULT false,
                          ADD COLUMN "gift_message" TEXT;

ALTER TABLE "order_items" ADD COLUMN "gift_wrap" BOOLEAN NOT NULL DEFAULT false,
                          ADD COLUMN "gift_wrap_fee" DECIMAL(10,2) NOT NULL DEFAULT 0,
                          ADD COLUMN "gift_message" TEXT,
                          ADD COLUMN "wrapped_at" TIMESTAMP(3);

ALTER TABLE "orders"      ADD COLUMN "gift_wrap_total" DECIMAL(10,2) NOT NULL DEFAULT 0;

CREATE TABLE "store_settings" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "store_settings_pkey" PRIMARY KEY ("key")
);
