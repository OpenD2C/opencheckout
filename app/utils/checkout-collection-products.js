/**
 * Cached collection products for checkout modal (saved when merchant updates customisations).
 */

/**
 * @param {unknown} value
 * @returns {Array<{
 *   id: string;
 *   shopifyVariantGid: string | null;
 *   title: string;
 *   image: string;
 *   imageGallery: string[];
 *   variant: string;
 *   unitPrice: number;
 *   defaultQuantity: number;
 *   availableForSale: boolean;
 *   inventoryQuantity: number | null;
 * }>}
 */
export function parseCheckoutCollectionProducts(value) {
  if (!value) return [];
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item, index) => {
        const inventoryRaw = item?.inventoryQuantity;
        const inventoryQuantity =
          inventoryRaw == null || inventoryRaw === ""
            ? null
            : Math.max(0, Math.round(Number(inventoryRaw)));
        let availableForSale = true;
        if (typeof item?.availableForSale === "boolean") {
          availableForSale = item.availableForSale;
        } else if (inventoryQuantity != null) {
          availableForSale = inventoryQuantity > 0;
        }

        return {
          id: String(item?.id || `collection-product-${index}`),
          shopifyVariantGid: item?.shopifyVariantGid ? String(item.shopifyVariantGid) : null,
          title: String(item?.title || "Collection product"),
          image: String(item?.image || ""),
          imageGallery: Array.isArray(item?.imageGallery)
            ? item.imageGallery.map((url) => String(url || "")).filter(Boolean)
            : [],
          variant: String(item?.variant || "Default variant"),
          unitPrice: Math.max(0, Math.round(Number(item?.unitPrice) || 0)),
          defaultQuantity: Math.max(1, Math.round(Number(item?.defaultQuantity) || 1)),
          availableForSale,
          inventoryQuantity: Number.isFinite(inventoryQuantity) ? inventoryQuantity : null,
        };
      })
      .filter((item) => item.image);
  } catch {
    return [];
  }
}

/**
 * Shopify `availableForSale` is authoritative (respects inventory policy CONTINUE).
 * Legacy cache rows without stock fields stay sellable so we don't brick ADD.
 *
 * @param {unknown} item
 */
export function isCheckoutCollectionProductOutOfStock(item) {
  if (!item || typeof item !== "object") return false;
  if (typeof item.availableForSale === "boolean") {
    return item.availableForSale === false;
  }
  if (item.inventoryQuantity == null || item.inventoryQuantity === "") return false;
  return Number(item.inventoryQuantity) <= 0;
}

/**
 * @param {Array<Record<string, unknown>>} products
 */
export function serializeCheckoutCollectionProducts(products) {
  const list = Array.isArray(products) ? products : [];
  return JSON.stringify(list);
}
