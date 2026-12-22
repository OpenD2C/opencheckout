import prisma from "../db.server";
import { normalizeShopDomain } from "./shopify-admin.server";
import {
  codHideRulesUserMessage,
  evaluateCodHideRules,
  parseCodHideRulesRow,
} from "../utils/cod-hide-rules.js";

export { evaluateCodHideRules, parseCodHideRulesRow };

/**
 * @param {string} shop
 */
export async function getCodHideRulesForShop(shop) {
  const shopDomain = normalizeShopDomain(shop);
  if (!shopDomain) return parseCodHideRulesRow(null);

  const row = await prisma.codHideRules.findUnique({
    where: { shop: shopDomain },
  });

  return parseCodHideRulesRow(row);
}

/**
 * Resolve Shopify product GIDs to variant numeric ids for cart matching.
 * @param {{ graphql: (query: string, options?: { variables?: Record<string, unknown> }) => Promise<Response> }} admin
 * @param {Array<{ id: string; title?: string }>} products
 */
export async function resolveHideProductVariantIds(admin, products) {
  const productIds = products.map((p) => String(p.id || "").trim()).filter(Boolean);
  if (productIds.length === 0) {
    return [];
  }

  const response = await admin.graphql(
    `#graphql
      query CodHideRulesProductVariants($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on Product {
            id
            variants(first: 100) {
              nodes {
                legacyResourceId
              }
            }
          }
        }
      }
    `,
    { variables: { ids: productIds } },
  );

  const json = await response.json();
  const nodes = json?.data?.nodes || [];
  const variantIds = [];

  for (const node of nodes) {
    if (!node?.variants?.nodes) continue;
    for (const variant of node.variants.nodes) {
      const legacy = String(variant?.legacyResourceId || "").replace(/\D/g, "");
      if (legacy) variantIds.push(legacy);
    }
  }

  return [...new Set(variantIds)];
}

/**
 * @param {{
 *   shop: string;
 *   fullCodEnabled: boolean;
 *   cartTotalAboveEnabled: boolean;
 *   cartTotalAboveMinor: number;
 *   cartTotalBelowEnabled: boolean;
 *   cartTotalBelowMinor: number;
 *   pincodeListEnabled: boolean;
 *   pincodeList: string;
 *   addressLengthBelowEnabled: boolean;
 *   addressLengthBelowMin: number;
 *   hideProductsEnabled: boolean;
 *   hideProducts: Array<{ id: string; title: string }>;
 *   hideProductVariantIds: string[];
 * }} input
 */
export async function upsertCodHideRulesForShop(input) {
  const shopDomain = normalizeShopDomain(input.shop);
  if (!shopDomain) {
    throw new Error("Invalid shop.");
  }

  const hideProductsJson = JSON.stringify(input.hideProducts || []);
  const hideProductVariantIdsJson = JSON.stringify(input.hideProductVariantIds || []);

  await prisma.codHideRules.upsert({
    where: { shop: shopDomain },
    create: {
      shop: shopDomain,
      fullCodEnabled: input.fullCodEnabled !== false,
      cartTotalAboveEnabled: Boolean(input.cartTotalAboveEnabled),
      cartTotalAboveMinor: Math.max(0, Math.round(input.cartTotalAboveMinor || 0)),
      cartTotalBelowEnabled: Boolean(input.cartTotalBelowEnabled),
      cartTotalBelowMinor: Math.max(0, Math.round(input.cartTotalBelowMinor || 0)),
      pincodeListEnabled: Boolean(input.pincodeListEnabled),
      pincodeList: input.pincodeList || null,
      addressLengthBelowEnabled: Boolean(input.addressLengthBelowEnabled),
      addressLengthBelowMin: Math.max(0, Math.round(input.addressLengthBelowMin || 0)),
      hideProductsEnabled: Boolean(input.hideProductsEnabled),
      hideProductsJson,
      hideProductVariantIdsJson,
    },
    update: {
      fullCodEnabled: input.fullCodEnabled !== false,
      cartTotalAboveEnabled: Boolean(input.cartTotalAboveEnabled),
      cartTotalAboveMinor: Math.max(0, Math.round(input.cartTotalAboveMinor || 0)),
      cartTotalBelowEnabled: Boolean(input.cartTotalBelowEnabled),
      cartTotalBelowMinor: Math.max(0, Math.round(input.cartTotalBelowMinor || 0)),
      pincodeListEnabled: Boolean(input.pincodeListEnabled),
      pincodeList: input.pincodeList || null,
      addressLengthBelowEnabled: Boolean(input.addressLengthBelowEnabled),
      addressLengthBelowMin: Math.max(0, Math.round(input.addressLengthBelowMin || 0)),
      hideProductsEnabled: Boolean(input.hideProductsEnabled),
      hideProductsJson,
      hideProductVariantIdsJson,
    },
  });

  return getCodHideRulesForShop(shopDomain);
}

/**
 * Server-side guard for COD order creation.
 * @param {string} shop
 * @param {{
 *   hasDeliveryAddress: boolean;
 *   cartTotalMinor: number;
 *   address?: Record<string, unknown> | null;
 *   cartVariantIds?: string[];
 * }} context
 */
export async function assertCodAllowedForShop(shop, context) {
  const rules = await getCodHideRulesForShop(shop);
  const result = evaluateCodHideRules(rules, context);
  if (result.hide) {
    throw new Error(codHideRulesUserMessage(result));
  }
}
