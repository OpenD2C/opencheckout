import { adminGraphql, getOfflineSessionForShop, normalizeShopDomain } from "./shopify-admin.server";

function toVariantGid(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s.startsWith("gid://")) return s;
  const digits = s.replace(/\D/g, "");
  return digits ? `gid://shopify/ProductVariant/${digits}` : "";
}

function toVariantDigits(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (s.startsWith("gid://")) {
    const parts = s.split("/");
    return String(parts[parts.length - 1] || "").replace(/\D/g, "");
  }
  return s.replace(/\D/g, "");
}

/**
 * Batch-resolve availableForSale for cart/checkout variant ids.
 * @param {string} shop
 * @param {Array<string | number>} variantIds
 * @returns {Promise<Record<string, boolean>>} map of numeric variant id → availableForSale
 */
export async function fetchVariantAvailabilityMap(shop, variantIds) {
  const shopDomain = normalizeShopDomain(shop) || String(shop || "").trim();
  const gids = [
    ...new Set(
      (Array.isArray(variantIds) ? variantIds : [])
        .map((id) => toVariantGid(id))
        .filter(Boolean),
    ),
  ].slice(0, 50);

  if (!shopDomain || gids.length === 0) return {};

  const offline = await getOfflineSessionForShop(shopDomain);
  if (!offline?.accessToken) return {};

  try {
    const data = await adminGraphql({
      shop: offline.shop,
      accessToken: offline.accessToken,
      query: `#graphql
        query AcmeVariantAvailability($ids: [ID!]!) {
          nodes(ids: $ids) {
            ... on ProductVariant {
              id
              availableForSale
            }
          }
        }
      `,
      variables: { ids: gids },
    });

    const out = {};
    for (const node of data?.nodes || []) {
      if (!node?.id) continue;
      const digits = toVariantDigits(node.id);
      if (!digits) continue;
      out[digits] = node.availableForSale !== false;
    }
    return out;
  } catch (error) {
    console.error("fetchVariantAvailabilityMap failed:", error);
    return {};
  }
}
