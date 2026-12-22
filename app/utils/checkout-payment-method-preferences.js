/** Checkout payment-option cards + processor preference helpers (admin + modal). */

export const CHECKOUT_PAYMENT_PROCESSORS = [
  { id: "easebuzz", label: "Easebuzz" },
  { id: "razorpay", label: "Razorpay" },
];

/**
 * Admin / preference keys. Defaults keep historical behaviour:
 * Easebuzz first for everything except EMI (Razorpay).
 */
export const CHECKOUT_PAYMENT_METHOD_DEFINITIONS = [
  {
    id: "upi",
    label: "UPI",
    description: "GPay, PhonePe, Paytm & more",
    iconSrc: "/payment.svg",
    paymentMode: "upi",
    sheetIds: [],
    processors: ["easebuzz", "razorpay"],
    preference1: "easebuzz",
    preference2: "razorpay",
  },
  {
    id: "cards",
    label: "Debit/Credit Cards",
    description: "",
    iconSrc: "/card.svg",
    paymentMode: "cards",
    sheetIds: ["pm-cards"],
    processors: ["easebuzz", "razorpay"],
    preference1: "easebuzz",
    preference2: "razorpay",
  },
  {
    id: "wallets",
    label: "Wallets",
    description: "Paytm, PhonePe & more",
    iconSrc: "/wallet.svg",
    paymentMode: "wallet",
    sheetIds: ["pm-wallet"],
    processors: ["easebuzz", "razorpay"],
    preference1: "easebuzz",
    preference2: "razorpay",
  },
  {
    id: "paylater",
    label: "Buy now, Pay later",
    description: "EMI available at 0% interest on select cards",
    iconSrc: "/Frame%2072.svg",
    paymentMode: "paylater",
    sheetIds: ["pm-bnpl"],
    processors: ["easebuzz", "razorpay"],
    preference1: "easebuzz",
    preference2: "razorpay",
  },
  {
    id: "emi",
    label: "EMI",
    description: "Credit & debit card EMI",
    iconSrc: "/Frame%2072.svg",
    paymentMode: "emi",
    sheetIds: ["pm-emi"],
    processors: ["razorpay"],
    preference1: "razorpay",
    preference2: "easebuzz",
  },
  {
    id: "international",
    label: "International payments",
    description: "Cards issued outside India",
    iconSrc: "/globe.svg",
    paymentMode: "international",
    sheetIds: ["pm-international"],
    processors: ["razorpay"],
    preference1: "razorpay",
    preference2: "easebuzz",
  },
  {
    id: "partial_cod",
    label: "Partial COD",
    description: "Pay part online now, rest on delivery.",
    iconSrc: "/Frame%2086.svg",
    paymentMode: "partial_cod",
    sheetIds: ["pm-partial-cod"],
    processors: ["easebuzz", "razorpay"],
    preference1: "easebuzz",
    preference2: "razorpay",
  },
];

const METHOD_IDS = new Set(CHECKOUT_PAYMENT_METHOD_DEFINITIONS.map((d) => d.id));
const PROCESSOR_IDS = new Set(CHECKOUT_PAYMENT_PROCESSORS.map((p) => p.id));

export function defaultCheckoutPaymentMethodPreferences() {
  return Object.fromEntries(
    CHECKOUT_PAYMENT_METHOD_DEFINITIONS.map((def) => [
      def.id,
      {
        enabled: true,
        preference1: def.preference1,
        preference2: def.preference2,
      },
    ]),
  );
}

function normalizeProcessorId(value, fallback) {
  const id = String(value ?? "").trim().toLowerCase();
  return PROCESSOR_IDS.has(id) ? id : fallback;
}

/**
 * @param {unknown} raw
 * @returns {Record<string, { enabled: boolean; preference1: string; preference2: string }>}
 */
export function parseCheckoutPaymentMethodPreferences(raw) {
  const defaults = defaultCheckoutPaymentMethodPreferences();
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return defaults;
    }
  }
  if (!parsed || typeof parsed !== "object") return defaults;

  const out = { ...defaults };
  for (const def of CHECKOUT_PAYMENT_METHOD_DEFINITIONS) {
    const row = /** @type {Record<string, unknown>} */ (parsed)[def.id];
    if (!row || typeof row !== "object") continue;
    let preference1 = normalizeProcessorId(row.preference1, def.preference1);
    let preference2 = normalizeProcessorId(row.preference2, def.preference2);
    if (preference1 === preference2) {
      preference2 =
        CHECKOUT_PAYMENT_PROCESSORS.find((p) => p.id !== preference1)?.id ?? preference2;
    }
    out[def.id] = {
      enabled: row.enabled !== false && row.enabled !== "false",
      preference1,
      preference2,
    };
  }
  return out;
}

export function serializeCheckoutPaymentMethodPreferences(methods) {
  const normalized = parseCheckoutPaymentMethodPreferences(methods);
  return JSON.stringify(normalized);
}

export function getPaymentMethodDefinitionById(methodId) {
  return CHECKOUT_PAYMENT_METHOD_DEFINITIONS.find((d) => d.id === methodId) || null;
}

export function getPaymentMethodDefinitionByPaymentMode(paymentMode) {
  const mode = String(paymentMode ?? "").trim().toLowerCase();
  if (mode === "partial_cod" || mode === "all") {
    return getPaymentMethodDefinitionById("partial_cod");
  }
  if (mode === "gpay") return getPaymentMethodDefinitionById("upi");
  return (
    CHECKOUT_PAYMENT_METHOD_DEFINITIONS.find((d) => d.paymentMode === mode) ||
    getPaymentMethodDefinitionById("upi")
  );
}

/**
 * Pick preference 1, then 2, among processors that are configured and support the method.
 * @param {{
 *   methodId?: string;
 *   paymentMode?: string;
 *   preferences: Record<string, { enabled: boolean; preference1: string; preference2: string }>;
 *   configuredProcessors: string[];
 * }} args
 */
export function resolveCheckoutPaymentProcessor({
  methodId,
  paymentMode,
  preferences,
  configuredProcessors,
}) {
  const def =
    (methodId && getPaymentMethodDefinitionById(methodId)) ||
    getPaymentMethodDefinitionByPaymentMode(paymentMode);
  if (!def) return null;

  const prefs = preferences?.[def.id] || defaultCheckoutPaymentMethodPreferences()[def.id];
  if (!prefs?.enabled) return null;

  const configured = new Set(
    (configuredProcessors || []).map((p) => String(p).trim().toLowerCase()).filter(Boolean),
  );
  const candidates = [prefs.preference1, prefs.preference2];
  for (const processor of candidates) {
    if (!configured.has(processor)) continue;
    if (!def.processors.includes(processor)) continue;
    return processor;
  }
  return null;
}

/**
 * Prepaid sheet rows driven by merchant preferences (not a single shop-wide primary).
 * EMI shows when Razorpay is preference/configured even if Easebuzz is shop primary.
 */
export function getPrepaidPaymentMethodsFromPreferences({
  preferences,
  configuredProcessors,
}) {
  const prefs = parseCheckoutPaymentMethodPreferences(preferences);
  const configured = configuredProcessors || [];

  return CHECKOUT_PAYMENT_METHOD_DEFINITIONS.filter((def) => {
    if (def.id === "upi" || def.id === "partial_cod") return false;
    const processor = resolveCheckoutPaymentProcessor({
      methodId: def.id,
      preferences: prefs,
      configuredProcessors: configured,
    });
    return Boolean(processor);
  }).map((def) => ({
    id: def.sheetIds[0],
    label: def.label,
    description: def.description || undefined,
    iconSrc: def.iconSrc,
    paymentMode: def.paymentMode,
    preferenceMethodId: def.id,
    processors: def.processors,
  }));
}

export function isCheckoutPaymentMethodEnabled(preferences, methodId) {
  const prefs = parseCheckoutPaymentMethodPreferences(preferences);
  if (!METHOD_IDS.has(methodId)) return true;
  return prefs[methodId]?.enabled !== false;
}
