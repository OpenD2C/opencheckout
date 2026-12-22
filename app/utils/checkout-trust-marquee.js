export const TRUST_MARQUEE_SLOT_COUNT = 3;

/** @type {{ id: string; label: string; icon: string; alt: string }[]} */
export const TRUST_MARQUEE_ICON_OPTIONS = [
  { id: "lock-check", label: "Secure lock", icon: "/Iconex/Broken/Lock%20check.svg", alt: "Secure" },
  { id: "box", label: "Orders box", icon: "/Iconex/Broken/Box%202.svg", alt: "Orders" },
  { id: "heart", label: "Returns heart", icon: "/Iconex/Broken/Heart.png", alt: "Returns" },
  { id: "star", label: "Star", icon: "/Iconex/Filled/Star.svg", alt: "Rating" },
  { id: "check", label: "Check", icon: "/Iconex/Filled/Check.svg", alt: "Verified" },
  { id: "rocket", label: "Fast delivery", icon: "/Iconex/Filled/Rocket.svg", alt: "Fast delivery" },
  { id: "location", label: "Location", icon: "/Iconex/Filled/Location.svg", alt: "Delivery" },
  { id: "cart", label: "Cart", icon: "/Iconex/Filled/Cart.svg", alt: "Cart" },
  { id: "wallet", label: "Wallet", icon: "/Iconex/Light/Wallet.svg", alt: "Payments" },
  { id: "sale", label: "Sale", icon: "/Iconex/Light/Sale.svg", alt: "Offers" },
  { id: "gift", label: "Gift", icon: "/Iconex/Glass/Gift.svg", alt: "Gift" },
  { id: "receipt", label: "Receipt", icon: "/Iconex/Glass/Receipt.svg", alt: "Receipt" },
  { id: "users", label: "Customers", icon: "/Iconex/Broken/Users.svg", alt: "Customers" },
  { id: "home", label: "Home", icon: "/Iconex/Broken/Home.svg", alt: "Home" },
];

export const DEFAULT_TRUST_MARQUEE_ITEMS = [
  { text: "SHOPIFY SECURE", icon: "/Iconex/Broken/Lock%20check.svg", alt: "Secure" },
  { text: "10,000+ ORDERS", icon: "/Iconex/Broken/Box%202.svg", alt: "Orders" },
  { text: "7-DAY RETURNS", icon: "/Iconex/Broken/Heart.png", alt: "Returns" },
];

const iconByPath = new Map(TRUST_MARQUEE_ICON_OPTIONS.map((option) => [option.icon, option]));

function normalizeItem(raw, index) {
  if (!raw || typeof raw !== "object") return null;
  const text = String(raw.text ?? "").trim().slice(0, 48);
  const icon = String(raw.icon ?? "").trim();
  if (!text || !icon) return null;
  const known = iconByPath.get(icon);
  return {
    text: text.toUpperCase(),
    icon,
    alt: String(raw.alt ?? known?.alt ?? `Trust badge ${index + 1}`).trim().slice(0, 40),
  };
}

export function parseTrustMarqueePreference(value) {
  if (!value) {
    return DEFAULT_TRUST_MARQUEE_ITEMS.map((item) => ({ ...item }));
  }

  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return DEFAULT_TRUST_MARQUEE_ITEMS.map((item) => ({ ...item }));
    }
  }

  if (!Array.isArray(parsed)) {
    return DEFAULT_TRUST_MARQUEE_ITEMS.map((item) => ({ ...item }));
  }

  const items = parsed
    .slice(0, TRUST_MARQUEE_SLOT_COUNT)
    .map((entry, index) => normalizeItem(entry, index))
    .filter(Boolean);

  if (items.length === 0) {
    return DEFAULT_TRUST_MARQUEE_ITEMS.map((item) => ({ ...item }));
  }

  while (items.length < TRUST_MARQUEE_SLOT_COUNT) {
    const fallback = DEFAULT_TRUST_MARQUEE_ITEMS[items.length];
    if (fallback) items.push({ ...fallback });
  }

  return items;
}

export function serializeTrustMarqueePreference(items) {
  const normalized = parseTrustMarqueePreference(items);
  return JSON.stringify(normalized);
}

export function buildTrustMarqueeItemsFromForm(formData) {
  const items = [];
  for (let index = 0; index < TRUST_MARQUEE_SLOT_COUNT; index += 1) {
    items.push({
      text: String(formData.get(`trustMarqueeText_${index}`) ?? ""),
      icon: String(formData.get(`trustMarqueeIcon_${index}`) ?? ""),
      alt: String(formData.get(`trustMarqueeAlt_${index}`) ?? ""),
    });
  }
  return parseTrustMarqueePreference(items);
}
