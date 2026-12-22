/**
 * One-shot: copy all app data from prisma/dev.sqlite → DATABASE_URL (Postgres).
 *
 * Usage:
 *   DATABASE_URL="postgresql://USER@localhost:5432/acme_checkout?schema=public" \
 *     node scripts/migrate-sqlite-to-postgres.mjs
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";

const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const sqlitePath = path.join(root, "prisma", "dev.sqlite");

if (!process.env.DATABASE_URL || process.env.DATABASE_URL.startsWith("file:")) {
  console.error("Set DATABASE_URL to a PostgreSQL connection string before running.");
  process.exit(1);
}

const sqlite = new Database(sqlitePath, { readonly: true });
const pg = new PrismaClient();

function rows(table) {
  try {
    return sqlite.prepare(`SELECT * FROM "${table}"`).all();
  } catch (error) {
    console.warn(`Skip ${table}:`, error.message);
    return [];
  }
}

function toBool(value, fallback = false) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "bigint") return value !== 0n;
  const s = String(value).toLowerCase();
  if (s === "true" || s === "1") return true;
  if (s === "false" || s === "0") return false;
  return fallback;
}

function toNullableBool(value) {
  if (value === null || value === undefined || value === "") return null;
  return toBool(value, false);
}

function toDate(value) {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) return value;
  if (typeof value === "number") {
    // SQLite sometimes stores ms epoch
    return new Date(value > 1e12 ? value : value * 1000);
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function toJson(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function toBigInt(value) {
  if (value === null || value === undefined || value === "") return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

async function clearPostgres() {
  // FK-safe wipe (children first)
  await pg.checkoutPaymentDraft.deleteMany();
  await pg.checkoutSessionCoupon.deleteMany();
  await pg.checkoutLineItem.deleteMany();
  await pg.checkoutSession.deleteMany();
  await pg.address.deleteMany();
  await pg.customer.deleteMany();
  await pg.paymentProcessorIntegration.deleteMany();
  await pg.partialCodSettings.deleteMany();
  await pg.codHideRules.deleteMany();
  await pg.session.deleteMany();
}

async function main() {
  console.log("Reading SQLite:", sqlitePath);
  console.log("Writing Postgres:", process.env.DATABASE_URL.replace(/:[^:@/]+@/, ":****@"));

  await clearPostgres();

  const sessions = rows("Session").map((r) => ({
    id: r.id,
    shop: r.shop,
    state: r.state,
    isOnline: toBool(r.isOnline, false),
    scope: r.scope ?? null,
    expires: toDate(r.expires),
    accessToken: r.accessToken,
    userId: toBigInt(r.userId),
    firstName: r.firstName ?? null,
    lastName: r.lastName ?? null,
    email: r.email ?? null,
    accountOwner: toBool(r.accountOwner, false),
    locale: r.locale ?? null,
    collaborator: toNullableBool(r.collaborator),
    emailVerified: toNullableBool(r.emailVerified),
    collectionId: r.collectionId ?? null,
    collectionTitle: r.collectionTitle ?? null,
    checkoutCollectionProductsJson: r.checkoutCollectionProductsJson ?? null,
    heroSquareColor: r.heroSquareColor ?? null,
    brandLeftText: r.brandLeftText ?? null,
    brandRightText: r.brandRightText ?? null,
    brandLeftColor: r.brandLeftColor ?? null,
    brandRightColor: r.brandRightColor ?? null,
    brandLeftWeight: r.brandLeftWeight ?? null,
    brandRightWeight: r.brandRightWeight ?? null,
    brandLogoMode: r.brandLogoMode ?? null,
    brandLogoDataUrl: r.brandLogoDataUrl ?? null,
    checkoutPalette: r.checkoutPalette ?? "blue",
    checkoutTrustMarqueeJson: r.checkoutTrustMarqueeJson ?? null,
    checkoutLastTimeOfferJson: r.checkoutLastTimeOfferJson ?? null,
    checkoutDeliveryOptionsJson: r.checkoutDeliveryOptionsJson ?? null,
    checkoutJourneyEnabled: toNullableBool(r.checkoutJourneyEnabled),
    checkoutReviewCardJson: r.checkoutReviewCardJson ?? null,
    checkoutWhatsappUpdatesEnabled: toNullableBool(r.checkoutWhatsappUpdatesEnabled),
    checkoutCouponsEnabled: toNullableBool(r.checkoutCouponsEnabled),
    checkoutBillingExtrasEnabled: toNullableBool(r.checkoutBillingExtrasEnabled),
    checkoutSkipOtpEnabled: toNullableBool(r.checkoutSkipOtpEnabled),
    checkoutPolicyCardsJson: r.checkoutPolicyCardsJson ?? null,
  }));
  if (sessions.length) {
    await pg.session.createMany({ data: sessions });
    console.log(`Session: ${sessions.length}`);
  }

  const customers = rows("Customer").map((r) => ({
    id: r.id,
    createdAt: toDate(r.createdAt) || new Date(),
    updatedAt: toDate(r.updatedAt) || new Date(),
    shop: r.shop,
    phoneE164: r.phoneE164 ?? null,
    phoneVerifiedAt: toDate(r.phoneVerifiedAt),
    shopifyCustomerId: r.shopifyCustomerId ?? null,
    shopifyLegacyResourceId: r.shopifyLegacyResourceId ?? null,
    email: r.email ?? null,
    verifiedEmail: toNullableBool(r.verifiedEmail),
    firstName: r.firstName ?? null,
    lastName: r.lastName ?? null,
    displayName: r.displayName ?? null,
    ordersCount: r.ordersCount ?? null,
    amountSpent: r.amountSpent ?? null,
    amountSpentCurrency: r.amountSpentCurrency ?? null,
    lastShopifyOrderId: r.lastShopifyOrderId ?? null,
    lastShopifyOrderName: r.lastShopifyOrderName ?? null,
    state: r.state ?? null,
    taxExempt: toNullableBool(r.taxExempt),
    tags: toJson(r.tags),
    note: r.note ?? null,
    acceptsEmailMarketing: toNullableBool(r.acceptsEmailMarketing),
    acceptsSmsMarketing: toNullableBool(r.acceptsSmsMarketing),
    shopifyCreatedAt: toDate(r.shopifyCreatedAt),
    shopifyUpdatedAt: toDate(r.shopifyUpdatedAt),
    lastSyncedAt: toDate(r.lastSyncedAt),
    deliveryPreferencesJson: r.deliveryPreferencesJson ?? null,
  }));
  if (customers.length) {
    await pg.customer.createMany({ data: customers });
    console.log(`Customer: ${customers.length}`);
  }

  const addresses = rows("Address").map((r) => ({
    id: r.id,
    createdAt: toDate(r.createdAt) || new Date(),
    updatedAt: toDate(r.updatedAt) || new Date(),
    customerId: r.customerId,
    label: r.label,
    isDefault: toBool(r.isDefault, false),
    isFrequentlyUsed: toBool(r.isFrequentlyUsed, false),
    isLastUsed: toBool(r.isLastUsed, false),
    lastUsedAt: toDate(r.lastUsedAt),
    fullName: r.fullName,
    phone: r.phone ?? null,
    email: r.email ?? null,
    alternativePhone: r.alternativePhone ?? null,
    pincode: r.pincode,
    state: r.state,
    city: r.city,
    houseFlatNo: r.houseFlatNo ?? null,
    landmark: r.landmark ?? null,
    locality: r.locality ?? null,
    latitude: r.latitude ?? null,
    longitude: r.longitude ?? null,
    countryCode: r.countryCode ?? "IN",
  }));
  if (addresses.length) {
    await pg.address.createMany({ data: addresses });
    console.log(`Address: ${addresses.length}`);
  }

  const processors = rows("PaymentProcessorIntegration").map((r) => ({
    id: r.id,
    createdAt: toDate(r.createdAt) || new Date(),
    updatedAt: toDate(r.updatedAt) || new Date(),
    shop: r.shop,
    processor: r.processor,
    enabled: toBool(r.enabled, false),
    isPrimary: toBool(r.isPrimary, false),
    merchantKey: r.merchantKey ?? null,
    salt: r.salt ?? null,
    environment: r.environment ?? null,
    merchantAccountName: r.merchantAccountName ?? null,
    webhookSecret: r.webhookSecret ?? null,
  }));
  if (processors.length) {
    await pg.paymentProcessorIntegration.createMany({ data: processors });
    console.log(`PaymentProcessorIntegration: ${processors.length}`);
  }

  const partialCod = rows("PartialCodSettings").map((r) => ({
    id: r.id,
    createdAt: toDate(r.createdAt) || new Date(),
    updatedAt: toDate(r.updatedAt) || new Date(),
    shop: r.shop,
    enabled: toBool(r.enabled, false),
    chargeType: r.chargeType || "fixed",
    chargeValueMinor: r.chargeValueMinor ?? 0,
    chargePercent: r.chargePercent ?? 0,
  }));
  if (partialCod.length) {
    await pg.partialCodSettings.createMany({ data: partialCod });
    console.log(`PartialCodSettings: ${partialCod.length}`);
  }

  const codHide = rows("CodHideRules").map((r) => ({
    id: r.id,
    createdAt: toDate(r.createdAt) || new Date(),
    updatedAt: toDate(r.updatedAt) || new Date(),
    shop: r.shop,
    fullCodEnabled: toBool(r.fullCodEnabled, true),
    cartTotalAboveEnabled: toBool(r.cartTotalAboveEnabled, false),
    cartTotalAboveMinor: r.cartTotalAboveMinor ?? 0,
    cartTotalBelowEnabled: toBool(r.cartTotalBelowEnabled, false),
    cartTotalBelowMinor: r.cartTotalBelowMinor ?? 0,
    pincodeListEnabled: toBool(r.pincodeListEnabled, false),
    pincodeList: r.pincodeList ?? null,
    addressLengthBelowEnabled: toBool(r.addressLengthBelowEnabled, false),
    addressLengthBelowMin: r.addressLengthBelowMin ?? 0,
    hideProductsEnabled: toBool(r.hideProductsEnabled, false),
    hideProductsJson: r.hideProductsJson ?? null,
    hideProductVariantIdsJson: r.hideProductVariantIdsJson ?? null,
  }));
  if (codHide.length) {
    await pg.codHideRules.createMany({ data: codHide });
    console.log(`CodHideRules: ${codHide.length}`);
  }

  const sessionsCart = rows("CheckoutSession").map((r) => ({
    id: r.id,
    createdAt: toDate(r.createdAt) || new Date(),
    updatedAt: toDate(r.updatedAt) || new Date(),
    shop: r.shop,
    status: r.status || "active",
    currency: r.currency || "INR",
    expiresAt: toDate(r.expiresAt),
    customerId: r.customerId ?? null,
    phoneE164: r.phoneE164 ?? null,
    browserToken: r.browserToken ?? null,
    subtotalMinor: r.subtotalMinor ?? 0,
    itemCount: r.itemCount ?? 0,
    discountMinor: r.discountMinor ?? 0,
    totalMinor: r.totalMinor ?? 0,
    ipAddress: r.ipAddress ?? null,
    macAddress: r.macAddress ?? null,
    userAgent: r.userAgent ?? null,
    deviceType: r.deviceType ?? null,
    deviceOs: r.deviceOs ?? null,
    deviceOsVersion: r.deviceOsVersion ?? null,
    deviceBrowser: r.deviceBrowser ?? null,
    deviceBrowserVersion: r.deviceBrowserVersion ?? null,
    deviceBrand: r.deviceBrand ?? null,
    deviceModel: r.deviceModel ?? null,
    deviceRaw: toJson(r.deviceRaw),
    shopifyCartFingerprint: r.shopifyCartFingerprint ?? null,
  }));
  if (sessionsCart.length) {
    await pg.checkoutSession.createMany({ data: sessionsCart });
    console.log(`CheckoutSession: ${sessionsCart.length}`);
  }

  const lineItems = rows("CheckoutLineItem").map((r) => ({
    id: r.id,
    createdAt: toDate(r.createdAt) || new Date(),
    updatedAt: toDate(r.updatedAt) || new Date(),
    checkoutSessionId: r.checkoutSessionId,
    variantId: String(r.variantId),
    shopifyVariantGid: r.shopifyVariantGid ?? null,
    quantity: r.quantity,
    unitPriceMinor: r.unitPriceMinor,
    lineTotalMinor: r.lineTotalMinor,
    title: r.title,
    variantTitle: r.variantTitle ?? null,
    sku: r.sku ?? null,
    imageUrl: r.imageUrl ?? null,
    sortOrder: r.sortOrder ?? 0,
  }));
  if (lineItems.length) {
    await pg.checkoutLineItem.createMany({ data: lineItems });
    console.log(`CheckoutLineItem: ${lineItems.length}`);
  }

  const coupons = rows("CheckoutSessionCoupon").map((r) => ({
    id: r.id,
    createdAt: toDate(r.createdAt) || new Date(),
    updatedAt: toDate(r.updatedAt) || new Date(),
    checkoutSessionId: r.checkoutSessionId,
    code: r.code,
    title: r.title ?? null,
    discountType: r.discountType || "fixed_amount",
    discountMinor: r.discountMinor ?? 0,
    discountPercent: r.discountPercent ?? null,
    appliedAt: toDate(r.appliedAt) || new Date(),
  }));
  if (coupons.length) {
    await pg.checkoutSessionCoupon.createMany({ data: coupons });
    console.log(`CheckoutSessionCoupon: ${coupons.length}`);
  }

  const drafts = rows("CheckoutPaymentDraft").map((r) => ({
    id: r.id,
    createdAt: toDate(r.createdAt) || new Date(),
    updatedAt: toDate(r.updatedAt) || new Date(),
    shop: r.shop,
    txnid: r.txnid,
    status: r.status || "pending",
    amountMinor: r.amountMinor,
    currency: r.currency || "INR",
    payload: toJson(r.payload) ?? {},
    checkoutSessionId: r.checkoutSessionId ?? null,
    shopifyOrderId: r.shopifyOrderId ?? null,
    shopifyOrderName: r.shopifyOrderName ?? null,
    statusPageUrl: r.statusPageUrl ?? null,
  }));
  if (drafts.length) {
    await pg.checkoutPaymentDraft.createMany({ data: drafts });
    console.log(`CheckoutPaymentDraft: ${drafts.length}`);
  }

  console.log("Done.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    sqlite.close();
    await pg.$disconnect();
  });
