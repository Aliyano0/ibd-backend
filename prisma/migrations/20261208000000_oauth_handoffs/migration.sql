-- Spec 065: one-time codes that carry a Google sign-in from the backend's host to the storefront's server. Additive only.
-- CreateTable
CREATE TABLE "oauth_handoffs" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "returnTo" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "oauth_handoffs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "oauth_handoffs_codeHash_key" ON "oauth_handoffs"("codeHash");

-- CreateIndex
CREATE INDEX "oauth_handoffs_expiresAt_idx" ON "oauth_handoffs"("expiresAt");

-- AddForeignKey
ALTER TABLE "oauth_handoffs" ADD CONSTRAINT "oauth_handoffs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
