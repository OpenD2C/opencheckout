export const DEFAULT_LAST_TIME_OFFER_DISCOUNT_PERCENT = 0;

/**
 * @typedef {{
 *   productId: string;
 *   variantId: string;
 *   variantNumericId: string;
 *   title: string;
 *   variantTitle: string;
 *   image: string;
 *   unitPriceMinor: number;
 *   discountPercent: number;
 * }} LastTimeOfferPreference
 */

export function computeLastTimeOfferDiscountedMinor(unitPriceMinor, discountPercent) {
  const original = Math.max(0, Math.round(Number(unitPriceMinor) || 0));
  const pct = Math.min(100, Math.max(0, Number(discountPercent) || 0));
  return Math.round(original * (1 - pct / 100));
}

export function parseLastTimeOfferPreference(value) {
  if (!value) return null;

  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
  }

  if (!parsed || typeof parsed !== "object") return null;

  const productId = String(parsed.productId ?? "").trim();
  const variantId = String(parsed.variantId ?? "").trim();
  const variantNumericId = String(parsed.variantNumericId ?? variantId.replace(/\D/g, "") ?? "").trim();
  const title = String(parsed.title ?? "").trim();
  const variantTitle = String(parsed.variantTitle ?? "").trim();
  const image = String(parsed.image ?? "").trim();
  const unitPriceMinor = Math.max(0, Math.round(Number(parsed.unitPriceMinor) || 0));
  const discountPercent = Math.min(100, Math.max(0, Number(parsed.discountPercent) || 0));

  if (!productId || !variantId || !title || unitPriceMinor <= 0) {
    return null;
  }

  return {
    productId,
    variantId,
    variantNumericId,
    title,
    variantTitle: variantTitle || "Default",
    image,
    unitPriceMinor,
    discountPercent,
  };
}

export function serializeLastTimeOfferPreference(preference) {
  const parsed = parseLastTimeOfferPreference(preference);
  if (!parsed) return null;
  return JSON.stringify(parsed);
}

export function buildLastTimeOfferCartItem(preference) {
  const parsed = parseLastTimeOfferPreference(preference);
  if (!parsed) return null;

  const discountedMinor = computeLastTimeOfferDiscountedMinor(
    parsed.unitPriceMinor,
    parsed.discountPercent,
  );

  return {
    id: parsed.variantNumericId || parsed.variantId,
    shopifyVariantGid: parsed.variantId,
    key: "",
    title: parsed.title,
    variant: parsed.variantTitle,
    image: parsed.image,
    defaultQuantity: 1,
    unitPrice: discountedMinor,
    originalUnitPrice: parsed.unitPriceMinor,
    discountPercent: parsed.discountPercent,
  };
}

export function formatLastTimeOfferFromForm(formData) {
  const productId = String(formData.get("lastTimeOfferProductId") ?? "").trim();
  const variantId = String(formData.get("lastTimeOfferVariantId") ?? "").trim();
  const variantNumericId = String(formData.get("lastTimeOfferVariantNumericId") ?? "").trim();
  const title = String(formData.get("lastTimeOfferTitle") ?? "").trim();
  const variantTitle = String(formData.get("lastTimeOfferVariantTitle") ?? "").trim();
  const image = String(formData.get("lastTimeOfferImage") ?? "").trim();
  const unitPriceMinor = Math.max(0, Math.round(Number(formData.get("lastTimeOfferUnitPriceMinor") || 0)));
  const discountPercent = Math.min(
    100,
    Math.max(0, Number(formData.get("lastTimeOfferDiscountPercent") || 0)),
  );

  return parseLastTimeOfferPreference({
    productId,
    variantId,
    variantNumericId,
    title,
    variantTitle,
    image,
    unitPriceMinor,
    discountPercent,
  });
}
