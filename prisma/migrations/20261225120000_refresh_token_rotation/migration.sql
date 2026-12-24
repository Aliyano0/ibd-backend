-- Spec 071 §3: replacing the refresh token on use. Additive only: four empty columns, no default, so no table rewrite.
-- AlterTable
ALTER TABLE "sessions" ADD COLUMN     "confirmedAt" TIMESTAMP(3),
ADD COLUMN     "nextIssuedAt" TIMESTAMP(3),
ADD COLUMN     "nextTokenId" TEXT,
ADD COLUMN     "previousTokenHash" TEXT;
