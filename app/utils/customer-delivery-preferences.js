export const DELIVERY_PREF_KEYS = [
  "customNote",
  "officeAddress",
  "alternativeNumber",
  "dontRingBell",
  "petAtHome",
];

export const DEFAULT_DELIVERY_PREFS = Object.freeze({
  customNote: false,
  officeAddress: false,
  alternativeNumber: false,
  dontRingBell: false,
  petAtHome: false,
});

export const DEFAULT_CUSTOMER_DELIVERY_PREFERENCES = Object.freeze({
  saveForFutureOrders: false,
  prefs: { ...DEFAULT_DELIVERY_PREFS },
  customNote: "",
  alternativeNumber: "",
});

function normalizePrefs(raw) {
  const prefs = { ...DEFAULT_DELIVERY_PREFS };
  if (raw && typeof raw === "object") {
    for (const key of DELIVERY_PREF_KEYS) {
      prefs[key] = raw[key] === true;
    }
  }
  return prefs;
}

/**
 * @param {string | null | undefined} json
 */
export function parseCustomerDeliveryPreferences(json) {
  if (!json) {
    return { ...DEFAULT_CUSTOMER_DELIVERY_PREFERENCES, prefs: { ...DEFAULT_DELIVERY_PREFS } };
  }
  try {
    const parsed = typeof json === "string" ? JSON.parse(json) : json;
    if (!parsed || typeof parsed !== "object") {
      return { ...DEFAULT_CUSTOMER_DELIVERY_PREFERENCES, prefs: { ...DEFAULT_DELIVERY_PREFS } };
    }
    return {
      saveForFutureOrders: parsed.saveForFutureOrders === true,
      prefs: normalizePrefs(parsed.prefs),
      customNote: String(parsed.customNote ?? "").trim(),
      alternativeNumber: String(parsed.alternativeNumber ?? "").replace(/\D/g, "").slice(0, 10),
    };
  } catch {
    return { ...DEFAULT_CUSTOMER_DELIVERY_PREFERENCES, prefs: { ...DEFAULT_DELIVERY_PREFS } };
  }
}

/**
 * @param {Partial<typeof DEFAULT_CUSTOMER_DELIVERY_PREFERENCES>} input
 */
export function serializeCustomerDeliveryPreferences(input) {
  const normalized = {
    saveForFutureOrders: input?.saveForFutureOrders === true,
    prefs: normalizePrefs(input?.prefs),
    customNote: String(input?.customNote ?? "").trim(),
    alternativeNumber: String(input?.alternativeNumber ?? "").replace(/\D/g, "").slice(0, 10),
  };
  return JSON.stringify(normalized);
}

/**
 * @param {Record<string, unknown>} body
 */
export function buildCustomerDeliveryPreferencesFromBody(body) {
  return {
    saveForFutureOrders: body.saveForFutureOrders === true,
    prefs: normalizePrefs(body.prefs),
    customNote: String(body.customNote ?? "").trim(),
    alternativeNumber: String(body.alternativeNumber ?? "").replace(/\D/g, "").slice(0, 10),
  };
}

/**
 * Build Shopify order note lines for active delivery preferences only.
 * @param {Partial<typeof DEFAULT_CUSTOMER_DELIVERY_PREFERENCES> | null | undefined} deliveryPreferences
 */
export function formatDeliveryPreferencesOrderNote(deliveryPreferences) {
  if (!deliveryPreferences) return "";

  const { prefs, customNote, alternativeNumber } = buildCustomerDeliveryPreferencesFromBody(
    deliveryPreferences,
  );
  const lines = [];

  if (prefs.customNote && customNote) {
    lines.push(`Custom note: ${customNote}`);
  }
  if (prefs.officeAddress) {
    lines.push("Office address: Yes");
  }
  if (prefs.alternativeNumber && alternativeNumber.length === 10) {
    lines.push(`Alternative number: +91${alternativeNumber}`);
  }
  if (prefs.dontRingBell) {
    lines.push("Don't ring bell: Yes");
  }
  if (prefs.petAtHome) {
    lines.push("Pet at home: Yes");
  }

  return lines.join("\n");
}

/**
 * Shipping tier chosen in checkout (e.g. Standard / Express) for the order note.
 * @param {string | null | undefined} deliveryShippingTitle
 */
export function formatDeliveryOptionOrderNote(deliveryShippingTitle) {
  const title = String(deliveryShippingTitle || "").trim();
  if (!title || title.toLowerCase() === "shipping") return "";
  return `Delivery option: ${title}`;
}

/**
 * @param  {...string} sections
 */
export function mergeCheckoutOrderNotes(...sections) {
  return sections
    .map((section) => String(section || "").trim())
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 5000);
}
