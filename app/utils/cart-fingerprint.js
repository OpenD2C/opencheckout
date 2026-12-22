/**
 * Stable fingerprint for Shopify cart line items (variant id + qty).
 *
 * @param {Array<{ id?: string | number; variantId?: string | number; quantity?: number }>} items
 */
export function computeCartFingerprint(items) {
  return (Array.isArray(items) ? items : [])
    .map((item) => {
      const id = String(item?.variantId ?? item?.id ?? "").replace(/\D/g, "");
      const qty = Math.max(1, Math.round(Number(item?.quantity) || 1));
      return id ? `${id}:${qty}` : "";
    })
    .filter(Boolean)
    .sort()
    .join("|");
}

/**
 * @param {Array<{ variantId?: string; quantity?: number }>} sessionLines
 * @param {Array<{ id?: string | number; variantId?: string | number; quantity?: number }>} cartItems
 */
export function sessionLinesMatchCartItems(sessionLines, cartItems) {
  const sessionFingerprint = computeCartFingerprint(
    (sessionLines || []).map((line) => ({
      variantId: line.variantId,
      quantity: line.quantity,
    })),
  );
  const cartFingerprint = computeCartFingerprint(cartItems);
  return Boolean(sessionFingerprint) && sessionFingerprint === cartFingerprint;
}
