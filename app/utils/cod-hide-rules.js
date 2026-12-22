/**
 * COD visibility rules for the Acme checkout modal (OR semantics).
 */

export const DEFAULT_COD_HIDE_RULES = {
  fullCodEnabled: true,
  cartTotalAboveEnabled: false,
  cartTotalAboveMinor: 0,
  cartTotalBelowEnabled: false,
  cartTotalBelowMinor: 0,
  pincodeListEnabled: false,
  pincodeList: "",
  addressLengthBelowEnabled: false,
  addressLengthBelowMin: 0,
  hideProductsEnabled: false,
  hideProducts: [],
  hideProductVariantIds: [],
};

/**
 * @param {unknown} raw
 */
export function parseCodHideRulesRow(raw) {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_COD_HIDE_RULES, hideProducts: [], hideProductVariantIds: [] };
  }

  const row = /** @type {Record<string, unknown>} */ (raw);
  let hideProducts = [];
  let hideProductVariantIds = [];

  try {
    const parsed = JSON.parse(String(row.hideProductsJson || "[]"));
    if (Array.isArray(parsed)) {
      hideProducts = parsed
        .filter((p) => p && typeof p === "object" && "id" in p)
        .map((p) => ({
          id: String(/** @type {{ id: unknown }} */ (p).id),
          title: String(/** @type {{ title?: unknown }} */ (p).title || ""),
        }));
    }
  } catch {
    hideProducts = [];
  }

  try {
    const parsed = JSON.parse(String(row.hideProductVariantIdsJson || "[]"));
    if (Array.isArray(parsed)) {
      hideProductVariantIds = parsed.map((id) => String(id).replace(/\D/g, "")).filter(Boolean);
    }
  } catch {
    hideProductVariantIds = [];
  }

  return {
    fullCodEnabled: row.fullCodEnabled !== false,
    cartTotalAboveEnabled: Boolean(row.cartTotalAboveEnabled),
    cartTotalAboveMinor: Math.max(0, Math.round(Number(row.cartTotalAboveMinor) || 0)),
    cartTotalBelowEnabled: Boolean(row.cartTotalBelowEnabled),
    cartTotalBelowMinor: Math.max(0, Math.round(Number(row.cartTotalBelowMinor) || 0)),
    pincodeListEnabled: Boolean(row.pincodeListEnabled),
    pincodeList: String(row.pincodeList || ""),
    addressLengthBelowEnabled: Boolean(row.addressLengthBelowEnabled),
    addressLengthBelowMin: Math.max(0, Math.round(Number(row.addressLengthBelowMin) || 0)),
    hideProductsEnabled: Boolean(row.hideProductsEnabled),
    hideProducts,
    hideProductVariantIds,
  };
}

/**
 * @param {string} text
 */
export function parsePincodeList(text) {
  return String(text || "")
    .split(/[\s,;]+/)
    .map((part) => part.replace(/\D/g, "").slice(0, 6))
    .filter((pin) => pin.length === 6);
}

/**
 * @param {string | null | undefined} value
 */
export function normalizePincode(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length >= 6) {
    return digits.slice(-6);
  }
  return digits.length === 6 ? digits : "";
}

/**
 * @param {string | null | undefined} fullAddress
 */
export function extractPincodeFromFullAddress(fullAddress) {
  const matches = String(fullAddress || "").match(/\b(\d{6})\b/g);
  if (!matches?.length) return "";
  return matches[matches.length - 1];
}

/**
 * Delivery address length for rules (structured fields preferred).
 * @param {{
 *   houseFlatNo?: string;
 *   landmark?: string;
 *   locality?: string;
 *   city?: string;
 *   fullAddress?: string;
 * } | null | undefined} address
 */
export function computeDeliveryAddressLength(address) {
  if (!address) return 0;
  const structured = [address.houseFlatNo, address.landmark, address.locality, address.city]
    .map((part) => String(part || "").trim())
    .filter(Boolean)
    .join(" ");
  const source = structured || String(address.fullAddress || "").trim();
  return source.replace(/\s+/g, "").length;
}

/**
 * @param {{
 *   pincode?: string;
 *   fullAddress?: string;
 * } | null | undefined} address
 */
export function resolveAddressPincode(address) {
  if (!address) return "";
  const direct = normalizePincode(address.pincode);
  if (direct) return direct;
  return extractPincodeFromFullAddress(address.fullAddress);
}

/**
 * @param {ReturnType<typeof parseCodHideRulesRow>} rules
 * @param {{
 *   hasDeliveryAddress: boolean;
 *   cartTotalMinor: number;
 *   address?: {
 *     pincode?: string;
 *     houseFlatNo?: string;
 *     landmark?: string;
 *     locality?: string;
 *     city?: string;
 *     fullAddress?: string;
 *   } | null;
 *   cartVariantIds?: string[];
 * }} context
 * @returns {{ hide: boolean; reasons: string[] }}
 */
export function evaluateCodHideRules(rules, context) {
  const reasons = [];

  if (rules.fullCodEnabled === false) {
    return { hide: true, reasons: ["cod_disabled"] };
  }

  if (!context.hasDeliveryAddress) {
    return { hide: true, reasons: ["no_delivery_address"] };
  }

  const cartTotalMinor = Math.max(0, Math.round(Number(context.cartTotalMinor) || 0));

  if (rules.cartTotalAboveEnabled && rules.cartTotalAboveMinor > 0) {
    if (cartTotalMinor > rules.cartTotalAboveMinor) {
      reasons.push("cart_total_above");
    }
  }

  if (rules.cartTotalBelowEnabled && rules.cartTotalBelowMinor > 0) {
    if (cartTotalMinor < rules.cartTotalBelowMinor) {
      reasons.push("cart_total_below");
    }
  }

  if (rules.pincodeListEnabled) {
    const list = parsePincodeList(rules.pincodeList);
    const pin = resolveAddressPincode(context.address);
    if (list.length > 0 && pin && list.includes(pin)) {
      reasons.push("pincode_list");
    }
  }

  if (rules.addressLengthBelowEnabled && rules.addressLengthBelowMin > 0) {
    const len = computeDeliveryAddressLength(context.address);
    if (len < rules.addressLengthBelowMin) {
      reasons.push("address_length_below");
    }
  }

  if (rules.hideProductsEnabled && rules.hideProductVariantIds.length > 0) {
    const blocked = new Set(rules.hideProductVariantIds);
    const cartIds = (context.cartVariantIds || [])
      .map((id) => String(id).replace(/\D/g, ""))
      .filter(Boolean);
    if (cartIds.some((id) => blocked.has(id))) {
      reasons.push("blocked_product");
    }
  }

  return { hide: reasons.length > 0, reasons };
}

/**
 * @param {ReturnType<typeof evaluateCodHideRules>} result
 */
export function codHideRulesUserMessage(result) {
  if (!result.hide) return "";
  if (result.reasons.includes("cod_disabled")) {
    return "Cash on Delivery is not available for this store.";
  }
  if (result.reasons.includes("no_delivery_address")) {
    return "Cash on Delivery is available after you add a delivery address.";
  }
  if (result.reasons.includes("cart_total_above")) {
    return "Cash on Delivery is not available for this order total.";
  }
  if (result.reasons.includes("cart_total_below")) {
    return "Cash on Delivery is not available for this order total.";
  }
  if (result.reasons.includes("pincode_list")) {
    return "Cash on Delivery is not available for your delivery pincode.";
  }
  if (result.reasons.includes("address_length_below")) {
    return "Please enter a complete delivery address to use Cash on Delivery.";
  }
  if (result.reasons.includes("blocked_product")) {
    return "Cash on Delivery is not available for items in your cart.";
  }
  return "Cash on Delivery is not available for this order.";
}
