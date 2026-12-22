-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "isOnline" BOOLEAN NOT NULL DEFAULT false,
    "scope" TEXT,
    "expires" TIMESTAMP(3),
    "accessToken" TEXT NOT NULL,
    "userId" BIGINT,
    "firstName" TEXT,
    "lastName" TEXT,
    "email" TEXT,
    "accountOwner" BOOLEAN NOT NULL DEFAULT false,
    "locale" TEXT,
    "collaborator" BOOLEAN DEFAULT false,
    "emailVerified" BOOLEAN DEFAULT false,
    "collectionId" TEXT,
    "collectionTitle" TEXT,
    "checkoutCollectionProductsJson" TEXT,
    "heroSquareColor" TEXT,
    "brandLeftText" TEXT,
    "brandRightText" TEXT,
    "brandLeftColor" TEXT,
    "brandRightColor" TEXT,
    "brandLeftWeight" INTEGER,
    "brandRightWeight" INTEGER,
    "brandLogoMode" TEXT,
    "brandLogoDataUrl" TEXT,
    "checkoutPalette" TEXT DEFAULT 'blue',
    "checkoutTrustMarqueeJson" TEXT,
    "checkoutLastTimeOfferJson" TEXT,
    "checkoutDeliveryOptionsJson" TEXT,
    "checkoutJourneyEnabled" BOOLEAN DEFAULT true,
    "checkoutReviewCardJson" TEXT,
    "checkoutWhatsappUpdatesEnabled" BOOLEAN DEFAULT true,
    "checkoutCouponsEnabled" BOOLEAN DEFAULT true,
    "checkoutBillingExtrasEnabled" BOOLEAN DEFAULT true,
    "checkoutSkipOtpEnabled" BOOLEAN DEFAULT false,
    "checkoutPolicyCardsJson" TEXT,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "shop" TEXT NOT NULL,
    "phoneE164" TEXT,
    "phoneVerifiedAt" TIMESTAMP(3),
    "shopifyCustomerId" TEXT,
    "shopifyLegacyResourceId" TEXT,
    "email" TEXT,
    "verifiedEmail" BOOLEAN,
    "firstName" TEXT,
    "lastName" TEXT,
    "displayName" TEXT,
    "ordersCount" INTEGER,
    "amountSpent" TEXT,
    "amountSpentCurrency" TEXT,
    "lastShopifyOrderId" TEXT,
    "lastShopifyOrderName" TEXT,
    "state" TEXT,
    "taxExempt" BOOLEAN,
    "tags" JSONB,
    "note" TEXT,
    "acceptsEmailMarketing" BOOLEAN,
    "acceptsSmsMarketing" BOOLEAN,
    "shopifyCreatedAt" TIMESTAMP(3),
    "shopifyUpdatedAt" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3),
    "deliveryPreferencesJson" TEXT,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Address" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "customerId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isFrequentlyUsed" BOOLEAN NOT NULL DEFAULT false,
    "isLastUsed" BOOLEAN NOT NULL DEFAULT false,
    "lastUsedAt" TIMESTAMP(3),
    "fullName" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "alternativePhone" TEXT,
    "pincode" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "houseFlatNo" TEXT,
    "landmark" TEXT,
    "locality" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "countryCode" TEXT DEFAULT 'IN',

    CONSTRAINT "Address_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentProcessorIntegration" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "shop" TEXT NOT NULL,
    "processor" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "merchantKey" TEXT,
    "salt" TEXT,
    "environment" TEXT,
    "merchantAccountName" TEXT,
    "webhookSecret" TEXT,

    CONSTRAINT "PaymentProcessorIntegration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartialCodSettings" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "shop" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "chargeType" TEXT NOT NULL DEFAULT 'fixed',
    "chargeValueMinor" INTEGER NOT NULL DEFAULT 0,
    "chargePercent" DOUBLE PRECISION NOT NULL DEFAULT 0,

    CONSTRAINT "PartialCodSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CodHideRules" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "shop" TEXT NOT NULL,
    "fullCodEnabled" BOOLEAN NOT NULL DEFAULT true,
    "cartTotalAboveEnabled" BOOLEAN NOT NULL DEFAULT false,
    "cartTotalAboveMinor" INTEGER NOT NULL DEFAULT 0,
    "cartTotalBelowEnabled" BOOLEAN NOT NULL DEFAULT false,
    "cartTotalBelowMinor" INTEGER NOT NULL DEFAULT 0,
    "pincodeListEnabled" BOOLEAN NOT NULL DEFAULT false,
    "pincodeList" TEXT,
    "addressLengthBelowEnabled" BOOLEAN NOT NULL DEFAULT false,
    "addressLengthBelowMin" INTEGER NOT NULL DEFAULT 0,
    "hideProductsEnabled" BOOLEAN NOT NULL DEFAULT false,
    "hideProductsJson" TEXT,
    "hideProductVariantIdsJson" TEXT,

    CONSTRAINT "CodHideRules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CheckoutSession" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "shop" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "expiresAt" TIMESTAMP(3),
    "customerId" TEXT,
    "phoneE164" TEXT,
    "browserToken" TEXT,
    "subtotalMinor" INTEGER NOT NULL DEFAULT 0,
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "discountMinor" INTEGER NOT NULL DEFAULT 0,
    "totalMinor" INTEGER NOT NULL DEFAULT 0,
    "ipAddress" TEXT,
    "macAddress" TEXT,
    "userAgent" TEXT,
    "deviceType" TEXT,
    "deviceOs" TEXT,
    "deviceOsVersion" TEXT,
    "deviceBrowser" TEXT,
    "deviceBrowserVersion" TEXT,
    "deviceBrand" TEXT,
    "deviceModel" TEXT,
    "deviceRaw" JSONB,
    "shopifyCartFingerprint" TEXT,

    CONSTRAINT "CheckoutSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CheckoutLineItem" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "checkoutSessionId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "shopifyVariantGid" TEXT,
    "quantity" INTEGER NOT NULL,
    "unitPriceMinor" INTEGER NOT NULL,
    "lineTotalMinor" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "variantTitle" TEXT,
    "sku" TEXT,
    "imageUrl" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "CheckoutLineItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CheckoutSessionCoupon" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "checkoutSessionId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT,
    "discountType" TEXT NOT NULL DEFAULT 'fixed_amount',
    "discountMinor" INTEGER NOT NULL DEFAULT 0,
    "discountPercent" DOUBLE PRECISION,
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CheckoutSessionCoupon_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CheckoutPaymentDraft" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "shop" TEXT NOT NULL,
    "txnid" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "payload" JSONB NOT NULL,
    "checkoutSessionId" TEXT,
    "shopifyOrderId" TEXT,
    "shopifyOrderName" TEXT,
    "statusPageUrl" TEXT,

    CONSTRAINT "CheckoutPaymentDraft_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Customer_shopifyCustomerId_key" ON "Customer"("shopifyCustomerId");

-- CreateIndex
CREATE INDEX "Customer_shop_idx" ON "Customer"("shop");

-- CreateIndex
CREATE INDEX "Customer_shop_phoneE164_idx" ON "Customer"("shop", "phoneE164");

-- CreateIndex
CREATE INDEX "Customer_shop_email_idx" ON "Customer"("shop", "email");

-- CreateIndex
CREATE INDEX "Address_customerId_idx" ON "Address"("customerId");

-- CreateIndex
CREATE INDEX "Address_customerId_isDefault_idx" ON "Address"("customerId", "isDefault");

-- CreateIndex
CREATE INDEX "Address_customerId_label_idx" ON "Address"("customerId", "label");

-- CreateIndex
CREATE INDEX "PaymentProcessorIntegration_shop_idx" ON "PaymentProcessorIntegration"("shop");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentProcessorIntegration_shop_processor_key" ON "PaymentProcessorIntegration"("shop", "processor");

-- CreateIndex
CREATE UNIQUE INDEX "PartialCodSettings_shop_key" ON "PartialCodSettings"("shop");

-- CreateIndex
CREATE UNIQUE INDEX "CodHideRules_shop_key" ON "CodHideRules"("shop");

-- CreateIndex
CREATE INDEX "CheckoutSession_shop_idx" ON "CheckoutSession"("shop");

-- CreateIndex
CREATE INDEX "CheckoutSession_shop_status_idx" ON "CheckoutSession"("shop", "status");

-- CreateIndex
CREATE INDEX "CheckoutSession_shop_phoneE164_idx" ON "CheckoutSession"("shop", "phoneE164");

-- CreateIndex
CREATE INDEX "CheckoutSession_browserToken_idx" ON "CheckoutSession"("browserToken");

-- CreateIndex
CREATE INDEX "CheckoutSession_expiresAt_idx" ON "CheckoutSession"("expiresAt");

-- CreateIndex
CREATE INDEX "CheckoutLineItem_checkoutSessionId_idx" ON "CheckoutLineItem"("checkoutSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "CheckoutLineItem_checkoutSessionId_variantId_key" ON "CheckoutLineItem"("checkoutSessionId", "variantId");

-- CreateIndex
CREATE INDEX "CheckoutSessionCoupon_checkoutSessionId_idx" ON "CheckoutSessionCoupon"("checkoutSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "CheckoutSessionCoupon_checkoutSessionId_code_key" ON "CheckoutSessionCoupon"("checkoutSessionId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "CheckoutPaymentDraft_txnid_key" ON "CheckoutPaymentDraft"("txnid");

-- CreateIndex
CREATE INDEX "CheckoutPaymentDraft_shop_idx" ON "CheckoutPaymentDraft"("shop");

-- CreateIndex
CREATE INDEX "CheckoutPaymentDraft_shop_status_idx" ON "CheckoutPaymentDraft"("shop", "status");

-- CreateIndex
CREATE INDEX "CheckoutPaymentDraft_checkoutSessionId_idx" ON "CheckoutPaymentDraft"("checkoutSessionId");

-- AddForeignKey
ALTER TABLE "Address" ADD CONSTRAINT "Address_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutSession" ADD CONSTRAINT "CheckoutSession_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutLineItem" ADD CONSTRAINT "CheckoutLineItem_checkoutSessionId_fkey" FOREIGN KEY ("checkoutSessionId") REFERENCES "CheckoutSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutSessionCoupon" ADD CONSTRAINT "CheckoutSessionCoupon_checkoutSessionId_fkey" FOREIGN KEY ("checkoutSessionId") REFERENCES "CheckoutSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckoutPaymentDraft" ADD CONSTRAINT "CheckoutPaymentDraft_checkoutSessionId_fkey" FOREIGN KEY ("checkoutSessionId") REFERENCES "CheckoutSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

