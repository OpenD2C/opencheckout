export function parseCheckoutFeatureEnabled(value) {
  if (value === null || value === undefined) return true;
  return value !== false && value !== 0;
}

export const parseCheckoutJourneyEnabled = parseCheckoutFeatureEnabled;
export const parseCheckoutWhatsappUpdatesEnabled = parseCheckoutFeatureEnabled;
export const parseCheckoutCouponsEnabled = parseCheckoutFeatureEnabled;
export const parseCheckoutBillingExtrasEnabled = parseCheckoutFeatureEnabled;

export function parseCheckoutSkipOtpEnabled(value) {
  if (value === null || value === undefined) return false;
  return value === true || value === 1;
}

/** When true, checkout never loads MapMyIndia / Mappls (map step skipped). Default off. */
export function parseCheckoutSkipMapmyindiaEnabled(value) {
  if (value === null || value === undefined) return false;
  return value === true || value === 1;
}
