/**
 * Shared helpers for abandoned-checkout WhatsApp template variables.
 */

/**
 * @param {unknown} entry
 * @returns {"manual" | string}
 */
export function getAbandonedVarSource(entry) {
  if (entry && typeof entry === "object" && entry.type === "manual") return "manual";
  return String(entry || "");
}

/**
 * @param {unknown} entry
 */
export function getAbandonedManualValue(entry) {
  if (entry && typeof entry === "object" && entry.type === "manual") {
    return String(entry.value ?? "");
  }
  return "";
}

/**
 * Build the shared recovery discount code from merchant settings.
 * @param {{ discountEnabled?: boolean; discountType?: string; discountValue?: number }} settings
 * @returns {string | null}
 */
export function buildAbandonedRecoveryDiscountCode(settings) {
  if (!settings?.discountEnabled) return null;
  const value = Math.round(Number(settings.discountValue) || 0);
  if (value <= 0) return null;
  if (settings.discountType === "fixed") return `FLAT${value}`;
  return `SAVE${Math.min(100, value)}`;
}

/**
 * Public HTTPS URL for the merchant-uploaded WhatsApp header image.
 * @param {string} shop
 * @param {string} [appBaseUrl]
 */
export function buildAbandonedHeaderImagePublicUrl(shop, appBaseUrl = "") {
  const base = String(appBaseUrl || process.env.SHOPIFY_APP_URL || "").replace(/\/+$/, "");
  const shopDomain = String(shop || "").trim();
  if (!base || !shopDomain) return "";
  return `${base}/api/abandoned-checkout/header-image?shop=${encodeURIComponent(shopDomain)}`;
}

/**
 * Resolve ordered Zoko templateArgs from variable map + context.
 * @param {{
 *   variableMap?: Record<string, unknown>;
 *   variableCount?: number;
 *   context: {
 *     imageUrl?: string;
 *     uploadedImage?: string;
 *     name?: string;
 *     store?: string;
 *     recoveryUrl?: string;
 *     discountCode?: string;
 *     unsubscribeUrl?: string;
 *   };
 * }} input
 * @returns {string[]}
 */
export function resolveAbandonedTemplateArgs({ variableMap, variableCount, context }) {
  const map = variableMap && typeof variableMap === "object" ? variableMap : {};
  const ctx = context || {};
  const uploaded = String(ctx.uploadedImage || "").trim();
  const productImage = String(ctx.imageUrl || "").trim();
  const fieldValues = {
    imageUrl: uploaded || productImage,
    uploadedImage: uploaded || productImage,
    name: String(ctx.name || "").trim() || "there",
    store: String(ctx.store || "").trim() || "our store",
    recoveryUrl: String(ctx.recoveryUrl || "").trim(),
    discountCode: String(ctx.discountCode || "").trim(),
    unsubscribeUrl: String(ctx.unsubscribeUrl || "").trim(),
  };

  const count = Math.max(0, Math.floor(Number(variableCount) || 0));
  const keys =
    count > 0
      ? Array.from({ length: count }, (_, i) => String(i + 1))
      : Object.keys(map).sort((a, b) => Number(a) - Number(b));

  return keys.map((idx) => {
    const entry = map[idx];
    const source = getAbandonedVarSource(entry);
    if (source === "manual") {
      return getAbandonedManualValue(entry);
    }
    return fieldValues[source] || "";
  });
}
