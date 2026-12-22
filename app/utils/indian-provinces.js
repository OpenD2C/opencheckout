/** Indian state codes (ISO-style) → full names for Shopify province field. */
export const INDIAN_STATE_CODE_TO_NAME = {
  AN: "Andaman and Nicobar Islands",
  AP: "Andhra Pradesh",
  AR: "Arunachal Pradesh",
  AS: "Assam",
  BR: "Bihar",
  CH: "Chandigarh",
  CG: "Chhattisgarh",
  DN: "Dadra and Nagar Haveli",
  DD: "Daman and Diu",
  DL: "Delhi",
  GA: "Goa",
  GJ: "Gujarat",
  HR: "Haryana",
  HP: "Himachal Pradesh",
  JK: "Jammu and Kashmir",
  JH: "Jharkhand",
  KA: "Karnataka",
  KL: "Kerala",
  LA: "Ladakh",
  LD: "Lakshadweep",
  MP: "Madhya Pradesh",
  MH: "Maharashtra",
  MN: "Manipur",
  ML: "Meghalaya",
  MZ: "Mizoram",
  NL: "Nagaland",
  OR: "Odisha",
  PY: "Puducherry",
  PB: "Punjab",
  RJ: "Rajasthan",
  SK: "Sikkim",
  TN: "Tamil Nadu",
  TS: "Telangana",
  TR: "Tripura",
  UP: "Uttar Pradesh",
  UK: "Uttarakhand",
  WB: "West Bengal",
};

/** Sorted { value, label } options for state dropdowns. */
export const INDIAN_STATE_OPTIONS = Object.entries(INDIAN_STATE_CODE_TO_NAME)
  .map(([value, label]) => ({ value, label }))
  .sort((a, b) => a.label.localeCompare(b.label));

const INDIAN_STATE_NAME_TO_CODE = Object.fromEntries(
  Object.entries(INDIAN_STATE_CODE_TO_NAME).map(([code, name]) => [
    name.toUpperCase().replace(/\s+/g, " "),
    code,
  ]),
);

function normalizeStateNameKey(name) {
  return String(name || "")
    .trim()
    .toUpperCase()
    .replace(/&/g, "AND")
    .replace(/\s+/g, " ");
}

/**
 * Normalize any stored state (code, name, or map label) to a 2-letter code for forms.
 *
 * @param {string | null | undefined} stateRaw
 * @returns {string}
 */
export function normalizeIndianStateCode(stateRaw) {
  const state = String(stateRaw || "").trim();
  if (!state) return "";
  if (/^[A-Za-z]{2}$/.test(state)) return state.toUpperCase();
  return INDIAN_STATE_NAME_TO_CODE[normalizeStateNameKey(state)] || "";
}

/**
 * Resolve Shopify MailingAddress province + provinceCode from stored state (code or name).
 *
 * @param {string | null | undefined} stateRaw
 * @returns {{ province?: string; provinceCode?: string }}
 */
export function resolveIndianProvinceFields(stateRaw) {
  const state = String(stateRaw || "").trim();
  if (!state) return { province: undefined, provinceCode: undefined };

  if (/^[A-Za-z]{2}$/.test(state)) {
    const code = state.toUpperCase();
    const name = INDIAN_STATE_CODE_TO_NAME[code];
    return name
      ? { province: name, provinceCode: code }
      : { province: state, provinceCode: code };
  }

  const code = INDIAN_STATE_NAME_TO_CODE[normalizeStateNameKey(state)];
  if (code) {
    return { province: INDIAN_STATE_CODE_TO_NAME[code], provinceCode: code };
  }

  return { province: state, provinceCode: undefined };
}
