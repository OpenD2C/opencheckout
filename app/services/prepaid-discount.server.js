/** Configured prepaid discount in paise (env PREPAID_DISCOUNT_MINOR); 0 = off. */
export function getPrepaidDiscountSettingMinor() {
  const value = Math.round(Number(process.env.PREPAID_DISCOUNT_MINOR) || 0);
  return value > 0 ? value : 0;
}
