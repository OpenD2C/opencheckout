-- CreateTable
CREATE TABLE "CheckoutPaymentMethodSettings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "shop" TEXT NOT NULL,
    "methodsJson" TEXT NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "CheckoutPaymentMethodSettings_shop_key" ON "CheckoutPaymentMethodSettings"("shop");
