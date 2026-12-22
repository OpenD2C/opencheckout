/**
 * Acme-owned abandoned-cart recovery offer helpers (not Shopify price rules).
 */

/**
 * @param {string | null | undefined} code
 * @returns {{ type: "percent"; value: number } | { type: "fixed"; valueMajor: number } | null}
 */
export function parseRecoveryDiscountCode(code) {
  const raw = String(code || "")
    .trim()
    .toUpperCase();
  if (!raw) return null;
  const pct = /^SAVE(\d{1,3})$/.exec(raw);
  if (pct) {
    const value = Math.min(100, Math.max(0, Number(pct[1]) || 0));
    return value > 0 ? { type: "percent", value } : null;
  }
  const flat = /^FLAT(\d+)$/.exec(raw);
  if (flat) {
    const valueMajor = Math.max(0, Number(flat[1]) || 0);
    return valueMajor > 0 ? { type: "fixed", valueMajor } : null;
  }
  return null;
}

/**
 * @param {number} subtotalMinor
 * @param {{ type: string; value?: number; valueMajor?: number } | null} offer
 */
export function computeRecoveryDiscountMinor(subtotalMinor, offer) {
  const sub = Math.max(0, Math.round(Number(subtotalMinor) || 0));
  if (!offer || sub <= 0) return 0;
  if (offer.type === "percent") {
    return Math.min(sub, Math.round((sub * Number(offer.value || 0)) / 100));
  }
  if (offer.type === "fixed") {
    return Math.min(sub, Math.round(Number(offer.valueMajor || 0) * 100));
  }
  return 0;
}

export const RECOVERY_FREE_GIFT = Object.freeze({
  id: "acme-recovery-free-gift",
  variantId: "acme-recovery-free-gift",
  title: "Free gift",
  variant: "",
  unitPrice: 0,
  defaultQuantity: 1,
  image:
    "/Iconex/Glass/Gift.svg",
  isRecoveryFreeGift: true,
  availableForSale: true,
  outOfStock: false,
});

/** Cart subtotal must be strictly greater than ₹10,000 for the free gift. */
export const RECOVERY_FREE_GIFT_MIN_SUBTOTAL_MINOR = 1_000_000;

/**
 * @param {number | null | undefined} subtotalMinor
 */
export function isRecoveryFreeGiftEligible(subtotalMinor) {
  return Math.max(0, Math.round(Number(subtotalMinor) || 0)) > RECOVERY_FREE_GIFT_MIN_SUBTOTAL_MINOR;
}

/**
 * Format remaining ms as HH:MM:SS (clamped at 0).
 * @param {number} remainingMs
 */
export function formatRecoveryOfferCountdown(remainingMs) {
  const ms = Math.max(0, Math.floor(Number(remainingMs) || 0));
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export const RECOVERY_OFFER_WINDOW_MS = 24 * 60 * 60 * 1000;
