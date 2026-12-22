import { adminGraphql } from "./shopify-admin.server.js";

/**
 * Fill missing cart line images from Shopify Admin (variant / product featured image).
 *
 * @param {{
 *   shop: string;
 *   accessToken: string;
 *   items: Array<Record<string, unknown>>;
 * }} params
 */
export async function enrichCartItemImages({ shop, accessToken, items }) {
  if (!shop || !accessToken || !Array.isArray(items) || items.length === 0) {
    return items;
  }

  const needsImage = items.some((item) => !String(item?.image || "").trim());
  if (!needsImage) return items;

  const variantIds = [
    ...new Set(
      items
        .map((item) => String(item?.variantId ?? item?.id ?? "").replace(/\D/g, ""))
        .filter(Boolean),
    ),
  ];
  if (variantIds.length === 0) return items;

  const gids = variantIds.map((id) => `gid://shopify/ProductVariant/${id}`);

  try {
    const data = await adminGraphql({
      shop,
      accessToken,
      query: `#graphql
        query CheckoutCartVariantImages($ids: [ID!]!) {
          nodes(ids: $ids) {
            ... on ProductVariant {
              id
              image {
                url
              }
              product {
                featuredImage {
                  url
                }
              }
            }
          }
        }
      `,
      variables: { ids: gids },
    });

    const imageByVariantId = new Map();
    for (const node of data?.nodes || []) {
      if (!node?.id) continue;
      const variantId = String(node.id).replace(/\D/g, "");
      const url = String(node?.image?.url || node?.product?.featuredImage?.url || "").trim();
      if (variantId && url) imageByVariantId.set(variantId, url);
    }

    if (imageByVariantId.size === 0) return items;

    return items.map((item) => {
      if (String(item?.image || "").trim()) return item;
      const variantId = String(item?.variantId ?? item?.id ?? "").replace(/\D/g, "");
      const image = imageByVariantId.get(variantId);
      return image ? { ...item, image } : item;
    });
  } catch (error) {
    console.error("[Acme/Checkout] enrichCartItemImages failed:", error);
    return items;
  }
}
