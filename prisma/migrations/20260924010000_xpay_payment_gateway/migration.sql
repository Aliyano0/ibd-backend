-- Spec 041: XPay payment gateway (embedded element checkout)
--
-- HAND-EDITED. Prisma cannot express an enum-value rename, so it would generate a
-- destructive DROP TYPE / CREATE TYPE for step 1 — which recreates the column
-- type under an ACCESS EXCLUSIVE lock. `PAYFAST_ONLINE` was reserved by spec 021
-- and never used (PayFast was never implemented), so an in-place rename is safe,
-- lock-free and reversible.
--
-- Run these BEFORE applying, to prove the old value is unused (both must return 0):
--   SELECT COUNT(*) FROM orders   WHERE payment_method = 'PAYFAST_ONLINE';
--   SELECT COUNT(*) FROM payments WHERE payment_method = 'PAYFAST_ONLINE';
--
-- Apply with: npx prisma migrate deploy   (uses DIRECT_URL)
-- then:       npx prisma generate

-- RenameEnumValue
ALTER TYPE "PaymentMethod" RENAME VALUE 'PAYFAST_ONLINE' TO 'XPAY_ONLINE';

-- AlterEnum: XPay failure / expiry notification types (spec 041 §10)
ALTER TYPE "EmailType" ADD VALUE 'PAYMENT_FAILED';
ALTER TYPE "EmailType" ADD VALUE 'PAYMENT_EXPIRED';

-- AlterTable: every column is nullable or defaulted, so this is metadata-only —
-- no table rewrite and no downtime on a large orders table.
ALTER TABLE "payments"
    ADD COLUMN "xpayPaymentIntentId" TEXT,
    ADD COLUMN "xpayPiStatus" TEXT,
    ADD COLUMN "xpayPaymentMethod" TEXT,
    ADD COLUMN "xpayAmountSent" INTEGER,
    ADD COLUMN "xpayRoundingAdjustment" DECIMAL(10,2),
    ADD COLUMN "xpayTransactionId" TEXT,
    ADD COLUMN "xpayTransactionStatus" TEXT,
    ADD COLUMN "xpayFailureCode" TEXT,
    ADD COLUMN "xpayFailureMessage" TEXT,
    ADD COLUMN "xpayCustomerId" TEXT,
    ADD COLUMN "xpayAttemptCount" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "xpayIntentLockedAt" TIMESTAMP(3),
    ADD COLUMN "xpayReviewFlag" TEXT;

-- CreateIndex
CREATE INDEX "payments_paymentStatus_idx" ON "payments"("paymentStatus");

-- CreateIndex
CREATE INDEX "payments_xpayPaymentIntentId_idx" ON "payments"("xpayPaymentIntentId");

-- CreateTable: per-attempt PaymentIntent history (spec 041 §4.3)
CREATE TABLE "xpay_payment_attempts" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "xpayPaymentIntentId" TEXT NOT NULL,
    "paymentMethod" TEXT NOT NULL,
    "amountSent" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'PKR',
    "piStatus" TEXT NOT NULL,
    "lastWebhookPayload" JSONB,
    "lastWebhookAt" TIMESTAMP(3),
    "transactionId" TEXT,
    "transactionStatus" TEXT,
    "failureCode" TEXT,
    "failureMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "xpay_payment_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "xpay_payment_attempts_xpayPaymentIntentId_key" ON "xpay_payment_attempts"("xpayPaymentIntentId");

-- CreateIndex
CREATE INDEX "xpay_payment_attempts_orderId_idx" ON "xpay_payment_attempts"("orderId");

-- CreateIndex
CREATE INDEX "xpay_payment_attempts_paymentId_idx" ON "xpay_payment_attempts"("paymentId");

-- CreateIndex
CREATE INDEX "xpay_payment_attempts_piStatus_idx" ON "xpay_payment_attempts"("piStatus");

-- AddForeignKey
ALTER TABLE "xpay_payment_attempts" ADD CONSTRAINT "xpay_payment_attempts_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "xpay_payment_attempts" ADD CONSTRAINT "xpay_payment_attempts_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable: webhook idempotency + dead-letter ledger (spec 041 §4.4)
CREATE TABLE "processed_webhook_events" (
    "id" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "providerEventId" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'XPAY',
    "eventType" TEXT NOT NULL,
    "mode" TEXT,
    "xpayPaymentIntentId" TEXT,
    "orderId" TEXT,
    "payload" JSONB,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "signatureVerified" BOOLEAN NOT NULL DEFAULT true,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMP(3),
    "lastError" TEXT,

    CONSTRAINT "processed_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex: the dedupe guarantee — a repeated notification cannot re-apply
CREATE UNIQUE INDEX "processed_webhook_events_eventKey_key" ON "processed_webhook_events"("eventKey");

-- CreateIndex
CREATE INDEX "processed_webhook_events_provider_receivedAt_idx" ON "processed_webhook_events"("provider", "receivedAt");

-- CreateIndex
CREATE INDEX "processed_webhook_events_eventType_idx" ON "processed_webhook_events"("eventType");

-- CreateIndex
CREATE INDEX "processed_webhook_events_orderId_idx" ON "processed_webhook_events"("orderId");

-- CreateIndex
CREATE INDEX "processed_webhook_events_xpayPaymentIntentId_idx" ON "processed_webhook_events"("xpayPaymentIntentId");

-- CreateIndex: powers the stuck-event / dead-letter alert and the daily report
CREATE INDEX "processed_webhook_events_processedAt_attempts_idx" ON "processed_webhook_events"("processedAt", "attempts");