import prisma from "../db.server.js";
import {
  buildCustomerDeliveryPreferencesFromBody,
  parseCustomerDeliveryPreferences,
  serializeCustomerDeliveryPreferences,
} from "../utils/customer-delivery-preferences.js";
import { normalizeCheckoutCustomerScope } from "./customer-addresses.server.js";

/**
 * @param {{ shop: string; phoneE164: string }} params
 */
export async function getCustomerDeliveryPreferencesForCheckout({ shop, phoneE164 }) {
  const { shop: shopDomain, phoneE164: normalizedPhone } = normalizeCheckoutCustomerScope({
    shop,
    phoneE164,
  });
  if (!shopDomain || !normalizedPhone) {
    return parseCustomerDeliveryPreferences(null);
  }

  const customer = await prisma.customer.findFirst({
    where: { shop: shopDomain, phoneE164: normalizedPhone },
  });

  return parseCustomerDeliveryPreferences(customer?.deliveryPreferencesJson ?? null);
}

/**
 * Upsert customer by shop + phone and persist delivery preferences JSON.
 *
 * @param {{
 *   shop: string;
 *   phoneE164: string;
 *   saveForFutureOrders?: boolean;
 *   prefs?: Record<string, boolean>;
 *   customNote?: string;
 *   alternativeNumber?: string;
 * }} input
 */
export async function saveCustomerDeliveryPreferencesForCheckout(input) {
  const { shop: shopDomain, phoneE164 } = normalizeCheckoutCustomerScope({
    shop: input.shop,
    phoneE164: input.phoneE164,
  });
  if (!shopDomain || !phoneE164) {
    throw new Error("Missing shop or phone.");
  }

  const preferences = buildCustomerDeliveryPreferencesFromBody(input);
  const deliveryPreferencesJson = serializeCustomerDeliveryPreferences(preferences);
  const now = new Date();

  let customer = await prisma.customer.findFirst({
    where: { shop: shopDomain, phoneE164 },
  });

  if (!customer) {
    customer = await prisma.customer.create({
      data: {
        shop: shopDomain,
        phoneE164,
        phoneVerifiedAt: now,
        deliveryPreferencesJson,
      },
    });
  } else {
    customer = await prisma.customer.update({
      where: { id: customer.id },
      data: {
        deliveryPreferencesJson,
        phoneVerifiedAt: customer.phoneVerifiedAt || now,
      },
    });
  }

  return parseCustomerDeliveryPreferences(customer.deliveryPreferencesJson);
}
