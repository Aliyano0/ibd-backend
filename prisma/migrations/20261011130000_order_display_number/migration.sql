-- Short customer-facing order numbers (spec 046): "IBD-QK418" = IBD- + 2 letters (no I/O) + 3 digits, random and unique.
-- Additive: the long `order_number` (cuid) is untouched and stays the secret reference for email links / payment proof.

ALTER TABLE "orders" ADD COLUMN "display_number" TEXT;

-- Backfill every existing order with a random unique code (retry on the rare collision).
DO $$
DECLARE
  r RECORD;
  letters CONSTANT TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  candidate TEXT;
BEGIN
  FOR r IN SELECT "id" FROM "orders" WHERE "display_number" IS NULL ORDER BY "createdAt" LOOP
    LOOP
      candidate := 'IBD-'
        || substr(letters, 1 + floor(random() * 24)::int, 1)
        || substr(letters, 1 + floor(random() * 24)::int, 1)
        || lpad(floor(random() * 1000)::int::text, 3, '0');
      EXIT WHEN NOT EXISTS (SELECT 1 FROM "orders" WHERE "display_number" = candidate);
    END LOOP;
    UPDATE "orders" SET "display_number" = candidate WHERE "id" = r."id";
  END LOOP;
END $$;

ALTER TABLE "orders" ALTER COLUMN "display_number" SET NOT NULL;
CREATE UNIQUE INDEX "orders_display_number_key" ON "orders"("display_number");
