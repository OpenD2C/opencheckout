import { getOfflineSessionForShop, adminGraphql } from "./shopify-admin.server.js";
import { checkoutError, checkoutLog } from "../utils/acme-checkout-log.js";

/**
 * @param {string | number | null | undefined} id
 */
export function numericVariantId(id) {
  const digits = String(id ?? "").replace(/\D/g, "");
  return digits || "";
}

/**
 * Live Shopify catalog unit prices for cart/checkout lines (paise).
 * Cart.js snapshots stay stale after a merchant price change; this is the source of truth.
 *
 * @param {string} shop
 * @param {Array<string | number | null | undefined>} variantIds
 * @returns {Promise<Map<string, { unitPriceMinor: number; gid: string }>>}
 */
export async function fetchLiveVariantPricesMinor(shop, variantIds) {
  const prices = new Map();
  const uniqueIds = [
    ...new Set((variantIds || []).map((id) => numericVariantId(id)).filter(Boolean)),
  ];
  if (uniqueIds.length === 0) return prices;

  const session = await getOfflineSessionForShop(shop);
  if (!session?.accessToken) return prices;

  const gids = uniqueIds.map((id) => `gid://shopify/ProductVariant/${id}`);

  try {
    const data = await adminGraphql({
      shop: session.shop,
      accessToken: session.accessToken,
      query: `#graphql
        query CheckoutLiveVariantPrices($ids: [ID!]!) {
          nodes(ids: $ids) {
            ... on ProductVariant {
              id
              legacyResourceId
              price
            }
          }
        }
      `,
      variables: { ids: gids },
    });

    for (const node of data?.nodes || []) {
      if (!node?.id) continue;
      const numericId = numericVariantId(node.legacyResourceId || node.id);
      const unitPriceMinor = Math.round(Number(node.price || 0) * 100);
      if (!numericId || unitPriceMinor <= 0) continue;
      prices.set(numericId, { unitPriceMinor, gid: String(node.id) });
    }

    checkoutLog("checkout-live-prices", "fetched", {
      shop: session.shop,
      requested: uniqueIds.length,
      found: prices.size,
    });
  } catch (error) {
    checkoutError("checkout-live-prices", "fetch failed", error, { shop });
  }

  return prices;
}

/**
 * Apply live catalog unit prices onto interceptor cart lines (linePrice is minor units).
 *
 * @param {Array<Record<string, unknown>>} cartItems
 * @param {Map<string, { unitPriceMinor: number; gid: string }>} prices
 */
export function applyLivePricesToCartItems(cartItems, prices) {
  if (!Array.isArray(cartItems) || !prices?.size) return cartItems;
  return cartItems.map((item) => {
    const vid = numericVariantId(item?.variantId || item?.id);
    const live = vid ? prices.get(vid) : null;
    if (!live) return item;
    const quantity = Math.max(1, Math.round(Number(item?.quantity) || 1));
    return {
      ...item,
      linePrice: live.unitPriceMinor * quantity,
    };
  });
}
