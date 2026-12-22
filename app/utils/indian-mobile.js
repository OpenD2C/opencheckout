/**
 * Indian mobile number rules shared by the checkout modal (login + address form)
 * and the server (Shopify order phone).
 */

export const INVALID_MOBILE_MESSAGE = "Please enter a valid 10-digit mobile number.";

/**
 * Turn whatever the shopper typed/pasted/autofilled into a 10-digit national number:
 * strips +91 / 91 country code and a leading 0 (so "09876543210" → "9876543210").
 *
 * @param {unknown} raw
 */
export function normalizeIndianMobileInput(raw) {
  let digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length > 10 && digits.startsWith("91")) {
    digits = digits.slice(2);
  }
  digits = digits.replace(/^0+/, "");
  return digits.slice(0, 10);
}

/**
 * Real Indian mobile: exactly 10 digits starting with 6–9, not all the same digit,
 * not a straight up/down run (9876543210).
 *
 * @param {unknown} raw
 */
export function isValidIndianMobile(raw) {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (!/^[6-9]\d{9}$/.test(digits)) return false;
  if (/^(\d)\1{9}$/.test(digits)) return false;
  if ("01234567890123456789".includes(digits) || "98765432109876543210".includes(digits)) {
    return false;
  }
  return true;
}

/**
 * First valid candidate as +91XXXXXXXXXX, or undefined (never an invalid phone —
 * Shopify rejects the whole order for that).
 *
 * @param {...unknown} candidates
 */
export function toShopifyIndianPhone(...candidates) {
  for (const candidate of candidates) {
    let digits = String(candidate ?? "").replace(/\D/g, "");
    if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
    if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
    if (isValidIndianMobile(digits)) return `+91${digits}`;
  }
  return undefined;
}
