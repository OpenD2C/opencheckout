import prisma from "../db.server";
import { normalizeShopDomain } from "./shopify-admin.server";
import {
  defaultCheckoutPaymentMethodPreferences,
  parseCheckoutPaymentMethodPreferences,
  serializeCheckoutPaymentMethodPreferences,
} from "../utils/checkout-payment-method-preferences.js";

/**
 * @param {string} shop
 */
export async function getCheckoutPaymentMethodSettingsForShop(shop) {
  const shopDomain = normalizeShopDomain(shop);
  if (!shopDomain) {
    return defaultCheckoutPaymentMethodPreferences();
  }

  try {
    const row = await prisma.checkoutPaymentMethodSettings.findUnique({
      where: { shop: shopDomain },
    });
    if (!row?.methodsJson) {
      return defaultCheckoutPaymentMethodPreferences();
    }
    return parseCheckoutPaymentMethodPreferences(row.methodsJson);
  } catch (error) {
    // Table may not exist yet on a store that has not migrated — fall back to defaults.
    console.error("getCheckoutPaymentMethodSettingsForShop failed:", error);
    return defaultCheckoutPaymentMethodPreferences();
  }
}

/**
 * @param {{ shop: string; methods: unknown }} input
 */
export async function upsertCheckoutPaymentMethodSettingsForShop(input) {
  const shopDomain = normalizeShopDomain(input.shop);
  if (!shopDomain) {
    throw new Error("Invalid shop.");
  }

  const methods = parseCheckoutPaymentMethodPreferences(input.methods);
  const methodsJson = serializeCheckoutPaymentMethodPreferences(methods);

  await prisma.checkoutPaymentMethodSettings.upsert({
    where: { shop: shopDomain },
    create: {
      shop: shopDomain,
      methodsJson,
    },
    update: {
      methodsJson,
    },
  });

  return methods;
}
