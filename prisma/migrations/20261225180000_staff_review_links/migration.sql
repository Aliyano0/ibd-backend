-- CreateEnum
CREATE TYPE "ReviewInviteChannel" AS ENUM ('EMAIL', 'STAFF');

-- AlterTable
ALTER TABLE "review_invites" ADD COLUMN     "channel" "ReviewInviteChannel" NOT NULL DEFAULT 'EMAIL',
ADD COLUMN     "created_by_id" TEXT,
ADD COLUMN     "customer_name" TEXT,
ALTER COLUMN "orderId" DROP NOT NULL,
ALTER COLUMN "email" DROP NOT NULL;

-- CreateTable
CREATE TABLE "review_invite_items" (
    "id" TEXT NOT NULL,
    "invite_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,

    CONSTRAINT "review_invite_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "review_invite_items_product_id_idx" ON "review_invite_items"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "review_invite_items_invite_id_product_id_key" ON "review_invite_items"("invite_id", "product_id");

-- CreateIndex
CREATE INDEX "review_invites_created_by_id_idx" ON "review_invites"("created_by_id");

-- AddForeignKey
ALTER TABLE "review_invites" ADD CONSTRAINT "review_invites_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_invite_items" ADD CONSTRAINT "review_invite_items_invite_id_fkey" FOREIGN KEY ("invite_id") REFERENCES "review_invites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_invite_items" ADD CONSTRAINT "review_invite_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

