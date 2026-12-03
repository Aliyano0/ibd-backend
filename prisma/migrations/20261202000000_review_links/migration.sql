-- Spec 056 §3 — review moderation and emailed invites. Additive: no existing data is deleted.

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterTable: existing reviews keep their approval state in the new status column.
ALTER TABLE "reviews"
    ADD COLUMN "status" "ReviewStatus" NOT NULL DEFAULT 'PENDING',
    ADD COLUMN "guestName" TEXT,
    ADD COLUMN "orderId" TEXT,
    ADD COLUMN "inviteId" TEXT,
    ADD COLUMN "moderatedAt" TIMESTAMP(3),
    ADD COLUMN "moderatedBy" TEXT,
    ALTER COLUMN "userId" DROP NOT NULL,
    ALTER COLUMN "isApproved" SET DEFAULT false;

-- Backfill: everything previously approved stays public; everything else waits for moderation.
UPDATE "reviews" SET "status" = 'APPROVED' WHERE "isApproved" = true;
UPDATE "reviews" SET "status" = 'PENDING', "isApproved" = false WHERE "isApproved" = false;

-- CreateTable
CREATE TABLE "review_invites" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "tokenHash" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_invites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reviews_status_idx" ON "reviews"("status");
CREATE INDEX "reviews_orderId_idx" ON "reviews"("orderId");
CREATE UNIQUE INDEX "reviews_inviteId_productId_key" ON "reviews"("inviteId", "productId");
CREATE UNIQUE INDEX "review_invites_orderId_key" ON "review_invites"("orderId");
CREATE UNIQUE INDEX "review_invites_tokenHash_key" ON "review_invites"("tokenHash");
CREATE INDEX "review_invites_scheduledFor_sentAt_idx" ON "review_invites"("scheduledFor", "sentAt");

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_inviteId_fkey" FOREIGN KEY ("inviteId") REFERENCES "review_invites"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_moderatedBy_fkey" FOREIGN KEY ("moderatedBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "review_invites" ADD CONSTRAINT "review_invites_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
