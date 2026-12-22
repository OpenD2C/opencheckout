export const CHECKOUT_POLICY_CARD_COUNT = 3;
export const CHECKOUT_POLICY_CARD_TITLE_MAX_CHARS = 48;
export const CHECKOUT_POLICY_CARD_DESCRIPTION_MAX_WORDS = 12;
export const CHECKOUT_POLICY_CARD_LINK_MAX_CHARS = 500;

export const CHECKOUT_POLICY_CARD_ICON_POSITIONS = ["0% 50%", "50% 50%", "100% 50%"];

export const DEFAULT_CHECKOUT_POLICY_CARDS = [
  {
    title: "Refund Policy",
    description: "Easy refunds as per policy terms.",
    link: "",
  },
  {
    title: "Return Policy",
    description: "Simple returns for eligible items.",
    link: "",
  },
  {
    title: "Cancellation",
    description: "Quick cancel support before dispatch.",
    link: "",
  },
];

function countWords(text) {
  return String(text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

function trimToWordLimit(text, maxWords) {
  const words = String(text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return words.slice(0, maxWords).join(" ");
}

function normalizePolicyLink(raw) {
  const value = String(raw || "").trim().slice(0, CHECKOUT_POLICY_CARD_LINK_MAX_CHARS);
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("/")) return value;
  return `https://${value}`;
}

function isAllowedPolicyLink(link) {
  if (!link) return true;
  if (link.startsWith("/")) return true;
  try {
    const url = new URL(link);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function normalizePolicyCard(card, index) {
  const fallback = DEFAULT_CHECKOUT_POLICY_CARDS[index] ?? DEFAULT_CHECKOUT_POLICY_CARDS[0];
  const title = String(card?.title ?? fallback.title)
    .trim()
    .slice(0, CHECKOUT_POLICY_CARD_TITLE_MAX_CHARS);
  const description = trimToWordLimit(
    String(card?.description ?? fallback.description).trim() || fallback.description,
    CHECKOUT_POLICY_CARD_DESCRIPTION_MAX_WORDS,
  );
  const link = normalizePolicyLink(card?.link);

  return {
    title: title || fallback.title,
    description: description || fallback.description,
    link: isAllowedPolicyLink(link) ? link : "",
    iconPosition: CHECKOUT_POLICY_CARD_ICON_POSITIONS[index] ?? CHECKOUT_POLICY_CARD_ICON_POSITIONS[0],
  };
}

/**
 * @param {unknown} value
 */
export function parseCheckoutPolicyCardsPreference(value) {
  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      parsed = null;
    }
  }

  const sourceCards = Array.isArray(parsed?.cards) ? parsed.cards : Array.isArray(parsed) ? parsed : null;

  const cards = Array.from({ length: CHECKOUT_POLICY_CARD_COUNT }, (_, index) =>
    normalizePolicyCard(sourceCards?.[index] ?? DEFAULT_CHECKOUT_POLICY_CARDS[index], index),
  );

  return { cards };
}

export function serializeCheckoutPolicyCardsPreference(preference) {
  return JSON.stringify(parseCheckoutPolicyCardsPreference(preference));
}

/**
 * @param {FormData} formData
 */
export function buildCheckoutPolicyCardsFromForm(formData) {
  const cards = Array.from({ length: CHECKOUT_POLICY_CARD_COUNT }, (_, index) => ({
    title: formData.get(`policyCardTitle_${index}`),
    description: formData.get(`policyCardDescription_${index}`),
    link: formData.get(`policyCardLink_${index}`),
  }));

  return parseCheckoutPolicyCardsPreference({ cards });
}

export function formatPolicyCardDescriptionWordCount(description) {
  return `${countWords(description)}/${CHECKOUT_POLICY_CARD_DESCRIPTION_MAX_WORDS} words`;
}

export function limitPolicyCardDescription(text) {
  return trimToWordLimit(text, CHECKOUT_POLICY_CARD_DESCRIPTION_MAX_WORDS);
}
