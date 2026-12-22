import prisma from "../db.server";
import { normalizeShopDomain } from "./shopify-admin.server";

const CONFIGURABLE_PROCESSORS = ["easebuzz", "razorpay"];

function isProcessorConfigured(row) {
  return Boolean(row?.merchantKey?.trim() && row?.salt?.trim());
}

/**
 * Returns the processor used at checkout: primary + enabled, else first enabled configurable.
 */
export async function getActivePaymentProcessorForShop(shop) {
  const shopDomain = normalizeShopDomain(shop);
  if (!shopDomain) return null;

  const rows = await prisma.paymentProcessorIntegration.findMany({
    where: {
      shop: shopDomain,
      processor: { in: CONFIGURABLE_PROCESSORS },
      enabled: true,
    },
  });

  const primary = rows.find((row) => row.isPrimary);
  if (primary && isProcessorConfigured(primary)) {
    return {
      processor: primary.processor,
      integration: primary,
    };
  }

  const configured = rows.find((row) => isProcessorConfigured(row));
  if (!configured) return null;

  return {
    processor: configured.processor,
    integration: configured,
  };
}

/**
 * Enabled + credentialed processors for per-method preference resolution (EMI → Razorpay, etc.).
 * @param {string} shop
 * @returns {Promise<string[]>}
 */
export async function listConfiguredPaymentProcessorIdsForShop(shop) {
  const shopDomain = normalizeShopDomain(shop);
  if (!shopDomain) return [];

  const rows = await prisma.paymentProcessorIntegration.findMany({
    where: {
      shop: shopDomain,
      processor: { in: CONFIGURABLE_PROCESSORS },
      enabled: true,
    },
  });

  return rows.filter((row) => isProcessorConfigured(row)).map((row) => row.processor);
}
