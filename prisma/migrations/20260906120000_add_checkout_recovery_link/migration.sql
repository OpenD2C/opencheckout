-- CreateTable
CREATE TABLE IF NOT EXISTS "CheckoutRecoveryLink" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "token" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "checkoutSessionId" TEXT NOT NULL,
    "discountCode" TEXT,
    "storefrontOrigin" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "useCount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "CheckoutRecoveryLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "CheckoutRecoveryLink_token_key" ON "CheckoutRecoveryLink"("token");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CheckoutRecoveryLink_shop_idx" ON "CheckoutRecoveryLink"("shop");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CheckoutRecoveryLink_checkoutSessionId_idx" ON "CheckoutRecoveryLink"("checkoutSessionId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CheckoutRecoveryLink_expiresAt_idx" ON "CheckoutRecoveryLink"("expiresAt");
