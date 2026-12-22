/**
 * @param {unknown} item
 * @param {Record<string, boolean> | null | undefined} availabilityByVariantId
 */
export function isCheckoutCartLineOutOfStock(item, availabilityByVariantId) {
  if (!item || typeof item !== "object") return false;
  if (item.outOfStock === true) return true;
  if (typeof item.availableForSale === "boolean") return item.availableForSale === false;
  if (typeof item.available === "boolean") return item.available === false;

  const raw = item.variantId ?? item.id ?? "";
  const digits = String(raw).replace(/\D/g, "");
  if (digits && availabilityByVariantId && typeof availabilityByVariantId[digits] === "boolean") {
    return availabilityByVariantId[digits] === false;
  }
  return false;
}
