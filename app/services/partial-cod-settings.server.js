import prisma from "../db.server";
import { normalizeShopDomain } from "./shopify-admin.server";
import { computePartialCodPrepaidMinor } from "../utils/partial-cod.js";

export { computePartialCodPrepaidMinor };

/**
 * @param {string} shop
 */
export async function getPartialCodSettingsForShop(shop) {
  const shopDomain = normalizeShopDomain(shop);
  if (!shopDomain) return null;

  const row = await prisma.partialCodSettings.findUnique({
    where: { shop: shopDomain },
  });

  if (!row) {
    return {
      enabled: false,
      chargeType: "fixed",
      chargeValueMinor: 0,
      chargePercent: 0,
    };
  }

  return {
    enabled: Boolean(row.enabled),
    chargeType: row.chargeType === "percent" ? "percent" : "fixed",
    chargeValueMinor: Math.max(0, Math.round(Number(row.chargeValueMinor) || 0)),
    chargePercent: Math.min(100, Math.max(0, Number(row.chargePercent) || 0)),
  };
}

/**
 * @param {{
 *   shop: string;
 *   enabled: boolean;
 *   chargeType: "fixed" | "percent";
 *   chargeValueMinor?: number;
 *   chargePercent?: number;
 * }} input
 */
export async function upsertPartialCodSettingsForShop(input) {
  const shopDomain = normalizeShopDomain(input.shop);
  if (!shopDomain) {
    throw new Error("Invalid shop.");
  }

  const chargeType = input.chargeType === "percent" ? "percent" : "fixed";
  const chargeValueMinor = Math.max(0, Math.round(Number(input.chargeValueMinor) || 0));
  const chargePercent = Math.min(100, Math.max(0, Number(input.chargePercent) || 0));

  const row = await prisma.partialCodSettings.upsert({
    where: { shop: shopDomain },
    create: {
      shop: shopDomain,
      enabled: Boolean(input.enabled),
      chargeType,
      chargeValueMinor,
      chargePercent,
    },
    update: {
      enabled: Boolean(input.enabled),
      chargeType,
      chargeValueMinor,
      chargePercent,
    },
  });

  return {
    enabled: row.enabled,
    chargeType: row.chargeType === "percent" ? "percent" : "fixed",
    chargeValueMinor: row.chargeValueMinor,
    chargePercent: row.chargePercent,
  };
}
