/**
 * Store coupons shown in the checkout "View all coupons" sheet.
 *
 * Mirrors the merchant's Shopify code discounts (the app has no `read_discounts`
 * scope). Keep these in sync with Shopify admin → Discounts. The abandoned-cart
 * recovery code (SAVE5) is intentionally NOT listed — it is applied via the
 * recovery link only.
 */

/**
 * @typedef {{
 *   code: string;
 *   title: string;
 *   type: "percent";
 *   value: number;
 *   minSubtotalMinor: number;
 *   oncePerCustomer: boolean;
 *   combinable: boolean;
 *   terms: string[];
 *   validUntil?: string;
 * }} StoreCoupon
 *
 * `validUntil` (ISO, optional): after this the coupon disappears from the sheet and can no
 * longer be applied; the checkout shows a countdown until then.
 */

/** A payment already in progress when a coupon expires may still go through for this long. */
export const STORE_COUPON_EXPIRY_GRACE_MS = 15 * 60 * 1000;

/** @type {Record<string, StoreCoupon[]>} */
const STORE_COUPONS_BY_SHOP = {
  // "your-store.myshopify.com": [
  //   {
  //     code: "FESTIVE5",
  //     title: "5% off entire order",
  //     type: "percent",
  //     value: 5,
  //     minSubtotalMinor: 200000,
  //     oncePerCustomer: true,
  //     combinable: false,
  //     terms: ["5% off on your entire order.", "Minimum purchase of ₹2,000."],
  //   },
  // ],
};

/** @param {StoreCoupon | null | undefined} coupon */
export function storeCouponExpiresAtMs(coupon) {
  const t = coupon?.validUntil ? Date.parse(coupon.validUntil) : NaN;
  return Number.isFinite(t) ? t : null;
}

/** @param {StoreCoupon | null | undefined} coupon */
export function isStoreCouponExpired(coupon, nowMs = Date.now(), graceMs = 0) {
  const expiresAt = storeCouponExpiresAtMs(coupon);
  return expiresAt != null && nowMs > expiresAt + graceMs;
}

/**
 * @param {string | null | undefined} shop
 * @param {{ includeExpired?: boolean; nowMs?: number }} [options]
 * @returns {StoreCoupon[]}
 */
export function getStoreCouponsForShop(shop, { includeExpired = false, nowMs = Date.now() } = {}) {
  const key = String(shop || "").trim().toLowerCase();
  const coupons = STORE_COUPONS_BY_SHOP[key] || [];
  return includeExpired ? coupons : coupons.filter((c) => !isStoreCouponExpired(c, nowMs));
}

/**
 * @param {string | null | undefined} shop
 * @param {string | null | undefined} code
 * @param {{ includeExpired?: boolean }} [options]
 */
export function findStoreCoupon(shop, code, { includeExpired = false } = {}) {
  const wanted = String(code || "").trim().toUpperCase();
  if (!wanted) return null;
  return getStoreCouponsForShop(shop, { includeExpired }).find((c) => c.code === wanted) || null;
}

/**
 * @param {StoreCoupon} coupon
 * @param {number} subtotalMinor
 */
export function computeStoreCouponDiscountMinor(coupon, subtotalMinor) {
  const sub = Math.max(0, Math.round(Number(subtotalMinor) || 0));
  if (!coupon || sub <= 0 || sub < coupon.minSubtotalMinor) return 0;
  return Math.min(sub, Math.round((sub * coupon.value) / 100));
}

/** "Get 5% OFF on ₹2,000" */
export function formatStoreCouponOfferLine(coupon) {
  const min = Math.round(coupon.minSubtotalMinor / 100).toLocaleString("en-IN");
  return coupon.minSubtotalMinor > 0
    ? `Get ${coupon.value}% OFF on ₹${min}`
    : `Get ${coupon.value}% OFF`;
}

/**
 * Why a coupon can't be applied right now (null = eligible).
 *
 * @param {StoreCoupon} coupon
 * @param {{ subtotalMinor: number; otherDiscountCode?: string; alreadyUsed?: boolean; nowMs?: number; graceMs?: number }} ctx
 */
export function storeCouponBlockedReason(coupon, ctx) {
  if (!coupon) return "Invalid coupon code.";
  if (isStoreCouponExpired(coupon, ctx.nowMs ?? Date.now(), ctx.graceMs || 0)) {
    return "This coupon has expired.";
  }
  if (ctx.alreadyUsed && coupon.oncePerCustomer) {
    return "You have already used this coupon.";
  }
  const other = String(ctx.otherDiscountCode || "").trim().toUpperCase();
  if (other && other !== coupon.code && !coupon.combinable) {
    return `${other} is already applied. Only one discount per order.`;
  }
  const sub = Math.max(0, Math.round(Number(ctx.subtotalMinor) || 0));
  if (sub < coupon.minSubtotalMinor) {
    const short = Math.ceil((coupon.minSubtotalMinor - sub) / 100).toLocaleString("en-IN");
    return `Add ₹${short} more to use this coupon.`;
  }
  return null;
}
