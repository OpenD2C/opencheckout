/**
 * Flat "pay online and save" discount for fully prepaid payments (UPI, cards, netbanking,
 * wallets, pay later, EMI). Never for COD or partial COD.
 *
 * The amount comes from the server (env PREPAID_DISCOUNT_MINOR, in paise); 0 turns it off.
 * The same helper prices the popup and the pay routes, so the gateway charges what the
 * shopper saw.
 *
 * @param {number} orderTotalMinor  order total before this discount (items + shipping − other discounts)
 * @param {number} settingMinor     configured discount in paise
 * @returns {number} discount in paise (keeps at least ₹1 payable)
 */
export function computePrepaidDiscountMinor(orderTotalMinor, settingMinor) {
  const total = Math.max(0, Math.round(Number(orderTotalMinor) || 0));
  const setting = Math.max(0, Math.round(Number(settingMinor) || 0));
  if (!setting || total <= 100) return 0;
  return Math.min(setting, total - 100);
}

/** Order discount code shown on the Shopify order, e.g. PREPAID200. */
export function prepaidDiscountCode(discountMinor) {
  return `PREPAID${Math.round((Number(discountMinor) || 0) / 100)}`;
}
