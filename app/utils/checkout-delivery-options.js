export const DELIVERY_OPTION_SLOT_COUNT = 3;

export const DELIVERY_OPTION_SLOT_IDS = ["standard", "express", "premium"];

/** @type {{ id: string; iconSrc: string; iconVector: boolean }[]} */
export const DELIVERY_OPTION_SLOT_META = [
  { id: "standard", iconSrc: "/Iconex/Filled/Box%202.svg", iconVector: true },
  { id: "express", iconSrc: "/Iconex/Filled/Rocket.svg", iconVector: true },
  { id: "premium", iconSrc: "/Iconex/Filled/Bag%203.svg", iconVector: true },
];

/**
 * Option 4: shown only to shoppers with a non-Indian (+91) number, and then it is the only
 * option. Price is a fixed amount, or a % of the cart subtotal with a minimum.
 * @type {InternationalDeliveryPreference}
 */
export const DEFAULT_INTERNATIONAL_DELIVERY = {
  enabled: false,
  name: "International Shipping",
  badge: "",
  addDays: 14,
  pricingMode: "percent",
  fixedPriceMinor: 0,
  percent: 50,
  minPriceMinor: 250000,
};

/** @type {{ enabled: boolean; options: import("./checkout-delivery-options.js").DeliveryOptionPreference[] }} */
export const DEFAULT_DELIVERY_OPTIONS_PREFERENCE = {
  enabled: true,
  options: [
    {
      id: "standard",
      enabled: true,
      name: "Standard",
      badge: "",
      addDays: 7,
      priceMinor: 0,
      isDefault: true,
    },
    {
      id: "express",
      enabled: true,
      name: "Express",
      badge: "Fastest",
      addDays: 5,
      priceMinor: 10000,
      isDefault: false,
    },
    {
      id: "premium",
      enabled: true,
      name: "Premium",
      badge: "",
      addDays: 7,
      priceMinor: 25000,
      isDefault: false,
    },
  ],
};

/**
 * @typedef {{
 *   id: string;
 *   enabled: boolean;
 *   name: string;
 *   badge: string;
 *   addDays: number;
 *   priceMinor: number;
 *   isDefault: boolean;
 * }} DeliveryOptionPreference
 *
 * @typedef {{
 *   enabled: boolean;
 *   name: string;
 *   badge: string;
 *   addDays: number;
 *   pricingMode: "fixed" | "percent";
 *   fixedPriceMinor: number;
 *   percent: number;
 *   minPriceMinor: number;
 * }} InternationalDeliveryPreference
 *
 * @typedef {{
 *   enabled: boolean;
 *   options: DeliveryOptionPreference[];
 *   international: InternationalDeliveryPreference;
 * }} DeliveryOptionsPreference
 *
 * @typedef {DeliveryOptionPreference & {
 *   label: string;
 *   dayCaption: string;
 *   priceText: string;
 *   iconSrc: string;
 *   iconVector: boolean;
 * }} DeliveryOptionForModal
 */

const slotMetaById = new Map(DELIVERY_OPTION_SLOT_META.map((entry) => [entry.id, entry]));

function normalizeOption(raw, slotIndex) {
  const slotId = DELIVERY_OPTION_SLOT_IDS[slotIndex] || DELIVERY_OPTION_SLOT_IDS[0];
  const fallback = DEFAULT_DELIVERY_OPTIONS_PREFERENCE.options[slotIndex];
  if (!raw || typeof raw !== "object") {
    return fallback ? { ...fallback } : null;
  }

  const id = String(raw.id ?? slotId).trim() || slotId;
  const name = String(raw.name ?? fallback?.name ?? "Delivery").trim().slice(0, 40);
  const badge = String(raw.badge ?? "").trim().slice(0, 24);
  const addDays = Math.min(60, Math.max(1, Math.round(Number(raw.addDays ?? fallback?.addDays ?? 7))));
  const priceMinor = Math.max(0, Math.round(Number(raw.priceMinor ?? fallback?.priceMinor ?? 0)));

  return {
    id,
    enabled: raw.enabled !== false,
    name,
    badge,
    addDays,
    priceMinor,
    isDefault: Boolean(raw.isDefault),
  };
}

function normalizeInternationalDelivery(raw) {
  const d = DEFAULT_INTERNATIONAL_DELIVERY;
  if (!raw || typeof raw !== "object") return { ...d };
  const percent = Number(raw.percent ?? d.percent);
  return {
    enabled: raw.enabled === true,
    name: String(raw.name ?? d.name).trim().slice(0, 40) || d.name,
    badge: String(raw.badge ?? "").trim().slice(0, 24),
    addDays: Math.min(60, Math.max(1, Math.round(Number(raw.addDays ?? d.addDays)))),
    pricingMode: raw.pricingMode === "fixed" ? "fixed" : "percent",
    fixedPriceMinor: Math.max(0, Math.round(Number(raw.fixedPriceMinor ?? d.fixedPriceMinor) || 0)),
    percent: Number.isFinite(percent) ? Math.min(1000, Math.max(0, percent)) : d.percent,
    minPriceMinor: Math.max(0, Math.round(Number(raw.minPriceMinor ?? d.minPriceMinor) || 0)),
  };
}

/** International shipping charge for a cart subtotal (minor units). */
export function computeInternationalShippingMinor(international, subtotalMinor) {
  const intl = normalizeInternationalDelivery(international);
  if (intl.pricingMode === "fixed") return intl.fixedPriceMinor;
  const pct = Math.round((Math.max(0, Number(subtotalMinor) || 0) * intl.percent) / 100);
  return Math.max(intl.minPriceMinor, pct);
}

export function formatDeliveryOptionPriceText(priceMinor) {
  const minor = Math.max(0, Math.round(Number(priceMinor) || 0));
  if (minor <= 0) return "Free";
  return `+₹${(minor / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

export function formatDeliveryOptionDayCaption(addDays) {
  const days = Math.min(60, Math.max(1, Math.round(Number(addDays) || 1)));
  return `${days}-day`;
}

export function parseDeliveryOptionsPreference(value) {
  if (!value) {
    return {
      enabled: DEFAULT_DELIVERY_OPTIONS_PREFERENCE.enabled,
      options: DEFAULT_DELIVERY_OPTIONS_PREFERENCE.options.map((option) => ({ ...option })),
      international: { ...DEFAULT_INTERNATIONAL_DELIVERY },
    };
  }

  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return {
        enabled: DEFAULT_DELIVERY_OPTIONS_PREFERENCE.enabled,
        options: DEFAULT_DELIVERY_OPTIONS_PREFERENCE.options.map((option) => ({ ...option })),
        international: { ...DEFAULT_INTERNATIONAL_DELIVERY },
      };
    }
  }

  if (!parsed || typeof parsed !== "object") {
    return {
      enabled: DEFAULT_DELIVERY_OPTIONS_PREFERENCE.enabled,
      options: DEFAULT_DELIVERY_OPTIONS_PREFERENCE.options.map((option) => ({ ...option })),
      international: { ...DEFAULT_INTERNATIONAL_DELIVERY },
    };
  }

  const options = DELIVERY_OPTION_SLOT_IDS.map((slotId, index) => {
    const fromArray = Array.isArray(parsed.options) ? parsed.options[index] : null;
    const normalized = normalizeOption(fromArray ?? { id: slotId }, index);
    return normalized;
  }).filter(Boolean);

  while (options.length < DELIVERY_OPTION_SLOT_COUNT) {
    const fallback = DEFAULT_DELIVERY_OPTIONS_PREFERENCE.options[options.length];
    if (fallback) options.push({ ...fallback });
  }

  const enabledOptions = options.filter((option) => option.enabled);
  let defaultCount = enabledOptions.filter((option) => option.isDefault).length;
  if (defaultCount !== 1) {
    for (const option of options) {
      option.isDefault = false;
    }
    const firstEnabled = enabledOptions[0] || options[0];
    if (firstEnabled) firstEnabled.isDefault = true;
  }

  return {
    enabled: parsed.enabled !== false,
    options,
    international: normalizeInternationalDelivery(parsed.international),
  };
}

export function serializeDeliveryOptionsPreference(preference) {
  const parsed = parseDeliveryOptionsPreference(preference);
  return JSON.stringify(parsed);
}

export function resolveDefaultDeliveryTierId(preference) {
  const parsed = parseDeliveryOptionsPreference(preference);
  const enabled = parsed.options.filter((option) => option.enabled);
  const defaultOption = enabled.find((option) => option.isDefault) || enabled[0] || parsed.options[0];
  return defaultOption?.id || "standard";
}

export function buildVisibleDeliveryOptionsForModal(preference) {
  const parsed = parseDeliveryOptionsPreference(preference);
  if (!parsed.enabled) return [];

  return parsed.options
    .filter((option) => option.enabled)
    .map((option) => {
      const meta = slotMetaById.get(option.id) || DELIVERY_OPTION_SLOT_META[0];
      return {
        ...option,
        label: option.name,
        dayCaption: formatDeliveryOptionDayCaption(option.addDays),
        priceText: formatDeliveryOptionPriceText(option.priceMinor),
        iconSrc: meta.iconSrc,
        iconVector: meta.iconVector,
      };
    });
}

/**
 * The international option as a modal card (price for this cart), or null when it is off.
 * @returns {DeliveryOptionForModal | null}
 */
export function buildInternationalDeliveryOptionForModal(preference, subtotalMinor) {
  const intl = parseDeliveryOptionsPreference(preference).international;
  if (!intl.enabled) return null;
  const priceMinor = computeInternationalShippingMinor(intl, subtotalMinor);
  return {
    id: "international",
    enabled: true,
    name: intl.name,
    badge: intl.badge,
    addDays: intl.addDays,
    priceMinor,
    isDefault: true,
    label: intl.name,
    dayCaption: formatDeliveryOptionDayCaption(intl.addDays),
    priceText: formatDeliveryOptionPriceText(priceMinor),
    iconSrc: "/globe.svg",
    iconVector: false,
  };
}

export function findDeliveryOptionForModal(preference, tierId) {
  const options = buildVisibleDeliveryOptionsForModal(preference);
  return options.find((option) => option.id === tierId) || options[0] || null;
}

export function buildDeliveryOptionsFromForm(formData) {
  const enabled = formData.get("deliveryOptionsEnabled") === "true";
  const options = [];

  for (let index = 0; index < DELIVERY_OPTION_SLOT_COUNT; index += 1) {
    const slotId = DELIVERY_OPTION_SLOT_IDS[index];
    const priceRupees = Number(formData.get(`deliveryOption_${index}_priceRupees`) || 0);
    options.push({
      id: slotId,
      enabled: formData.get(`deliveryOption_${index}_enabled`) === "true",
      name: String(formData.get(`deliveryOption_${index}_name`) ?? ""),
      badge: String(formData.get(`deliveryOption_${index}_badge`) ?? ""),
      addDays: Number(formData.get(`deliveryOption_${index}_addDays`) ?? 7),
      priceMinor: Math.max(0, Math.round(priceRupees * 100)),
      isDefault: formData.get("deliveryOptionDefaultIndex") === String(index),
    });
  }

  const international = {
    enabled: formData.get("intlDelivery_enabled") === "true",
    name: String(formData.get("intlDelivery_name") ?? ""),
    badge: String(formData.get("intlDelivery_badge") ?? ""),
    addDays: Number(formData.get("intlDelivery_addDays") ?? 14),
    pricingMode: formData.get("intlDelivery_pricingMode") === "fixed" ? "fixed" : "percent",
    fixedPriceMinor: Math.max(0, Math.round(Number(formData.get("intlDelivery_fixedRupees") || 0) * 100)),
    percent: Number(formData.get("intlDelivery_percent") || 0),
    minPriceMinor: Math.max(0, Math.round(Number(formData.get("intlDelivery_minRupees") || 0) * 100)),
  };

  return parseDeliveryOptionsPreference({ enabled, options, international });
}
