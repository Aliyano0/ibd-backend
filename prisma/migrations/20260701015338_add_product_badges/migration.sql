-- AlterTable
ALTER TABLE "products" ADD COLUMN     "badges" TEXT[] DEFAULT ARRAY[]::TEXT[];
