-- Spec 045: bulk-order / school-list inquiries + optional category photo.
-- Additive only: one enum value, two enums, one nullable column, one new table. Nothing existing changes.

-- AlterEnum
ALTER TYPE "EmailType" ADD VALUE 'INQUIRY_NOTIFICATION';

-- CreateEnum
CREATE TYPE "InquiryType" AS ENUM ('BULK_ORDER', 'SCHOOL_LIST');

-- CreateEnum
CREATE TYPE "InquiryStatus" AS ENUM ('NEW', 'CONTACTED', 'CLOSED');

-- AlterTable
ALTER TABLE "categories" ADD COLUMN "imageUrl" TEXT;

-- CreateTable
CREATE TABLE "inquiries" (
    "id" TEXT NOT NULL,
    "type" "InquiryType" NOT NULL,
    "status" "InquiryStatus" NOT NULL DEFAULT 'NEW',
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "message" TEXT NOT NULL,
    "quantity" TEXT,
    "deliveryArea" TEXT,
    "source" TEXT,
    "ipHash" TEXT,
    "adminNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inquiries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inquiries_status_createdAt_idx" ON "inquiries"("status", "createdAt");

-- CreateIndex
CREATE INDEX "inquiries_type_idx" ON "inquiries"("type");
