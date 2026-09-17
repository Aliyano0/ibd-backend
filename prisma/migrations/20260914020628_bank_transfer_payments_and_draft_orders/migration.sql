-- Spec 023: Bank/Wallet Transfer Payment API
-- OrderStatus: append PAYMENT_REJECTED (safe — appending enum values is non-breaking)
ALTER TYPE "OrderStatus" ADD VALUE 'PAYMENT_REJECTED';

-- PaymentMethod: rename dormant value ONLINE -> PAYFAST_ONLINE for future PayFast integration (spec 021).
-- Safe: zero rows reference 'ONLINE' (payments table is empty; no write path ever used it).
-- RENAME VALUE is atomic and avoids the full type rebuild + table rewrites.
ALTER TYPE "PaymentMethod" RENAME VALUE 'ONLINE' TO 'PAYFAST_ONLINE';

-- Payment model: drop never-used bankTransferProof, add bank-transfer verification fields
ALTER TABLE "payments" DROP COLUMN "bankTransferProof";
ALTER TABLE "payments" ADD COLUMN     "accountUsed" TEXT;
ALTER TABLE "payments" ADD COLUMN     "receiptPublicId" TEXT;
ALTER TABLE "payments" ADD COLUMN     "rejectedReason" TEXT;
ALTER TABLE "payments" ADD COLUMN     "verifiedAt" TIMESTAMP(3);
ALTER TABLE "payments" ADD COLUMN     "verifiedBy" TEXT;

-- DraftOrder model: abandoned checkout snapshots for recovery emails
CREATE TABLE "draft_orders" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "guestEmail" TEXT,
    "shippingAddress" JSONB NOT NULL,
    "billingAddress" JSONB NOT NULL,
    "items" JSONB NOT NULL,
    "paymentMethod" "PaymentMethod" NOT NULL,
    "paymentAccountSelected" TEXT,
    "subtotal" DECIMAL(10,2) NOT NULL,
    "shippingCost" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "discountAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(10,2) NOT NULL,
    "promoCodeId" TEXT,
    "shippingMethodId" TEXT,
    "resumeTokenHash" TEXT,
    "abandonedCartEmailSent" BOOLEAN NOT NULL DEFAULT false,
    "lastAbandonedEmailAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "draft_orders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "draft_orders_resumeTokenHash_key" ON "draft_orders"("resumeTokenHash");

-- CreateIndex
CREATE INDEX "draft_orders_userId_idx" ON "draft_orders"("userId");

-- CreateIndex
CREATE INDEX "draft_orders_guestEmail_idx" ON "draft_orders"("guestEmail");

-- CreateIndex
CREATE INDEX "draft_orders_expiresAt_idx" ON "draft_orders"("expiresAt");

-- CreateIndex
CREATE INDEX "draft_orders_abandonedCartEmailSent_createdAt_idx" ON "draft_orders"("abandonedCartEmailSent", "createdAt");

-- AddForeignKey
ALTER TABLE "draft_orders" ADD CONSTRAINT "draft_orders_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
