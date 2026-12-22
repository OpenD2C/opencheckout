/**
 * Country dial codes for the checkout phone field (login + address form) and the
 * international address form. India (+91) keeps the strict Indian-mobile rules from
 * indian-mobile.js; other countries get a length check from `min`/`max` (national digits).
 */
import {
  INVALID_MOBILE_MESSAGE,
  isValidIndianMobile,
  normalizeIndianMobileInput,
} from "./indian-mobile.js";

export const DEFAULT_DIAL_CODE = "91";

/** @type {Array<{ iso: string; name: string; dial: string; min: number; max: number }>} */
export const PHONE_COUNTRIES = [
  { iso: "IN", name: "India", dial: "91", min: 10, max: 10 },
  { iso: "US", name: "United States", dial: "1", min: 10, max: 10 },
  { iso: "CA", name: "Canada", dial: "1", min: 10, max: 10 },
  { iso: "GB", name: "United Kingdom", dial: "44", min: 9, max: 10 },
  { iso: "AE", name: "United Arab Emirates", dial: "971", min: 8, max: 9 },
  { iso: "SA", name: "Saudi Arabia", dial: "966", min: 9, max: 9 },
  { iso: "QA", name: "Qatar", dial: "974", min: 8, max: 8 },
  { iso: "KW", name: "Kuwait", dial: "965", min: 8, max: 8 },
  { iso: "OM", name: "Oman", dial: "968", min: 8, max: 8 },
  { iso: "BH", name: "Bahrain", dial: "973", min: 8, max: 8 },
  { iso: "AU", name: "Australia", dial: "61", min: 9, max: 9 },
  { iso: "NZ", name: "New Zealand", dial: "64", min: 8, max: 10 },
  { iso: "SG", name: "Singapore", dial: "65", min: 8, max: 8 },
  { iso: "MY", name: "Malaysia", dial: "60", min: 9, max: 10 },
  { iso: "TH", name: "Thailand", dial: "66", min: 9, max: 9 },
  { iso: "ID", name: "Indonesia", dial: "62", min: 9, max: 12 },
  { iso: "PH", name: "Philippines", dial: "63", min: 10, max: 10 },
  { iso: "HK", name: "Hong Kong", dial: "852", min: 8, max: 8 },
  { iso: "JP", name: "Japan", dial: "81", min: 10, max: 10 },
  { iso: "KR", name: "South Korea", dial: "82", min: 9, max: 10 },
  { iso: "CN", name: "China", dial: "86", min: 11, max: 11 },
  { iso: "NP", name: "Nepal", dial: "977", min: 10, max: 10 },
  { iso: "BD", name: "Bangladesh", dial: "880", min: 10, max: 10 },
  { iso: "LK", name: "Sri Lanka", dial: "94", min: 9, max: 9 },
  { iso: "BT", name: "Bhutan", dial: "975", min: 8, max: 8 },
  { iso: "MV", name: "Maldives", dial: "960", min: 7, max: 7 },
  { iso: "PK", name: "Pakistan", dial: "92", min: 10, max: 10 },
  { iso: "DE", name: "Germany", dial: "49", min: 10, max: 11 },
  { iso: "FR", name: "France", dial: "33", min: 9, max: 9 },
  { iso: "IT", name: "Italy", dial: "39", min: 9, max: 10 },
  { iso: "ES", name: "Spain", dial: "34", min: 9, max: 9 },
  { iso: "NL", name: "Netherlands", dial: "31", min: 9, max: 9 },
  { iso: "BE", name: "Belgium", dial: "32", min: 9, max: 9 },
  { iso: "CH", name: "Switzerland", dial: "41", min: 9, max: 9 },
  { iso: "AT", name: "Austria", dial: "43", min: 10, max: 11 },
  { iso: "IE", name: "Ireland", dial: "353", min: 9, max: 9 },
  { iso: "SE", name: "Sweden", dial: "46", min: 9, max: 9 },
  { iso: "NO", name: "Norway", dial: "47", min: 8, max: 8 },
  { iso: "DK", name: "Denmark", dial: "45", min: 8, max: 8 },
  { iso: "FI", name: "Finland", dial: "358", min: 9, max: 10 },
  { iso: "PL", name: "Poland", dial: "48", min: 9, max: 9 },
  { iso: "PT", name: "Portugal", dial: "351", min: 9, max: 9 },
  { iso: "RU", name: "Russia", dial: "7", min: 10, max: 10 },
  { iso: "TR", name: "Turkey", dial: "90", min: 10, max: 10 },
  { iso: "IL", name: "Israel", dial: "972", min: 9, max: 9 },
  { iso: "ZA", name: "South Africa", dial: "27", min: 9, max: 9 },
  { iso: "KE", name: "Kenya", dial: "254", min: 9, max: 9 },
  { iso: "NG", name: "Nigeria", dial: "234", min: 10, max: 10 },
  { iso: "EG", name: "Egypt", dial: "20", min: 10, max: 10 },
  { iso: "MU", name: "Mauritius", dial: "230", min: 8, max: 8 },
  { iso: "BR", name: "Brazil", dial: "55", min: 10, max: 11 },
  { iso: "MX", name: "Mexico", dial: "52", min: 10, max: 10 },
  { iso: "TW", name: "Taiwan", dial: "886", min: 9, max: 9 },
  { iso: "MO", name: "Macau", dial: "853", min: 8, max: 8 },
  { iso: "VN", name: "Vietnam", dial: "84", min: 9, max: 10 },
  { iso: "KH", name: "Cambodia", dial: "855", min: 8, max: 9 },
  { iso: "LA", name: "Laos", dial: "856", min: 8, max: 10 },
  { iso: "MM", name: "Myanmar", dial: "95", min: 8, max: 10 },
  { iso: "BN", name: "Brunei", dial: "673", min: 7, max: 7 },
  { iso: "MN", name: "Mongolia", dial: "976", min: 8, max: 8 },
  { iso: "AF", name: "Afghanistan", dial: "93", min: 9, max: 9 },
  { iso: "IR", name: "Iran", dial: "98", min: 10, max: 10 },
  { iso: "IQ", name: "Iraq", dial: "964", min: 10, max: 10 },
  { iso: "JO", name: "Jordan", dial: "962", min: 9, max: 9 },
  { iso: "LB", name: "Lebanon", dial: "961", min: 7, max: 8 },
  { iso: "SY", name: "Syria", dial: "963", min: 9, max: 9 },
  { iso: "YE", name: "Yemen", dial: "967", min: 9, max: 9 },
  { iso: "UZ", name: "Uzbekistan", dial: "998", min: 9, max: 9 },
  { iso: "AM", name: "Armenia", dial: "374", min: 8, max: 8 },
  { iso: "GE", name: "Georgia", dial: "995", min: 9, max: 9 },
  { iso: "AZ", name: "Azerbaijan", dial: "994", min: 9, max: 9 },
  { iso: "CY", name: "Cyprus", dial: "357", min: 8, max: 8 },
  { iso: "UA", name: "Ukraine", dial: "380", min: 9, max: 9 },
  { iso: "BY", name: "Belarus", dial: "375", min: 9, max: 9 },
  { iso: "MD", name: "Moldova", dial: "373", min: 8, max: 8 },
  { iso: "GR", name: "Greece", dial: "30", min: 10, max: 10 },
  { iso: "CZ", name: "Czech Republic", dial: "420", min: 9, max: 9 },
  { iso: "SK", name: "Slovakia", dial: "421", min: 9, max: 9 },
  { iso: "HU", name: "Hungary", dial: "36", min: 9, max: 9 },
  { iso: "RO", name: "Romania", dial: "40", min: 9, max: 9 },
  { iso: "BG", name: "Bulgaria", dial: "359", min: 8, max: 9 },
  { iso: "HR", name: "Croatia", dial: "385", min: 8, max: 9 },
  { iso: "RS", name: "Serbia", dial: "381", min: 8, max: 9 },
  { iso: "SI", name: "Slovenia", dial: "386", min: 8, max: 8 },
  { iso: "EE", name: "Estonia", dial: "372", min: 7, max: 8 },
  { iso: "LV", name: "Latvia", dial: "371", min: 8, max: 8 },
  { iso: "LT", name: "Lithuania", dial: "370", min: 8, max: 8 },
  { iso: "LU", name: "Luxembourg", dial: "352", min: 9, max: 9 },
  { iso: "MT", name: "Malta", dial: "356", min: 8, max: 8 },
  { iso: "IS", name: "Iceland", dial: "354", min: 7, max: 7 },
  { iso: "AR", name: "Argentina", dial: "54", min: 10, max: 11 },
  { iso: "CL", name: "Chile", dial: "56", min: 9, max: 9 },
  { iso: "CO", name: "Colombia", dial: "57", min: 10, max: 10 },
  { iso: "PE", name: "Peru", dial: "51", min: 9, max: 9 },
  { iso: "VE", name: "Venezuela", dial: "58", min: 10, max: 10 },
  { iso: "EC", name: "Ecuador", dial: "593", min: 9, max: 9 },
  { iso: "FJ", name: "Fiji", dial: "679", min: 7, max: 7 },
  { iso: "PG", name: "Papua New Guinea", dial: "675", min: 8, max: 8 },
  { iso: "GH", name: "Ghana", dial: "233", min: 9, max: 9 },
  { iso: "TZ", name: "Tanzania", dial: "255", min: 9, max: 9 },
  { iso: "UG", name: "Uganda", dial: "256", min: 9, max: 9 },
  { iso: "RW", name: "Rwanda", dial: "250", min: 9, max: 9 },
  { iso: "ET", name: "Ethiopia", dial: "251", min: 9, max: 9 },
  { iso: "ZM", name: "Zambia", dial: "260", min: 9, max: 9 },
  { iso: "ZW", name: "Zimbabwe", dial: "263", min: 9, max: 9 },
  { iso: "BW", name: "Botswana", dial: "267", min: 8, max: 8 },
  { iso: "NA", name: "Namibia", dial: "264", min: 9, max: 9 },
  { iso: "MZ", name: "Mozambique", dial: "258", min: 9, max: 9 },
  { iso: "MA", name: "Morocco", dial: "212", min: 9, max: 9 },
  { iso: "DZ", name: "Algeria", dial: "213", min: 9, max: 9 },
  { iso: "TN", name: "Tunisia", dial: "216", min: 8, max: 8 },
  { iso: "LY", name: "Libya", dial: "218", min: 9, max: 9 },
  { iso: "SD", name: "Sudan", dial: "249", min: 9, max: 9 },
  { iso: "SC", name: "Seychelles", dial: "248", min: 7, max: 7 },
];

/** Same countries A–Z by name, for the dropdowns (the list above keeps +1 → United States first). */
export const PHONE_COUNTRIES_SORTED = [...PHONE_COUNTRIES].sort((a, b) => a.name.localeCompare(b.name));

/** Timezone → country, for auto-detecting the shopper's dial code. */
const TIMEZONE_COUNTRY = {
  "Asia/Kolkata": "IN",
  "Asia/Calcutta": "IN",
  "Asia/Dubai": "AE",
  "Asia/Riyadh": "SA",
  "Asia/Qatar": "QA",
  "Asia/Kuwait": "KW",
  "Asia/Muscat": "OM",
  "Asia/Bahrain": "BH",
  "Asia/Singapore": "SG",
  "Asia/Kuala_Lumpur": "MY",
  "Asia/Bangkok": "TH",
  "Asia/Jakarta": "ID",
  "Asia/Manila": "PH",
  "Asia/Hong_Kong": "HK",
  "Asia/Tokyo": "JP",
  "Asia/Seoul": "KR",
  "Asia/Shanghai": "CN",
  "Asia/Kathmandu": "NP",
  "Asia/Katmandu": "NP",
  "Asia/Dhaka": "BD",
  "Asia/Colombo": "LK",
  "Asia/Thimphu": "BT",
  "Indian/Maldives": "MV",
  "Asia/Karachi": "PK",
  "Europe/London": "GB",
  "Europe/Dublin": "IE",
  "Europe/Berlin": "DE",
  "Europe/Paris": "FR",
  "Europe/Rome": "IT",
  "Europe/Madrid": "ES",
  "Europe/Amsterdam": "NL",
  "Europe/Brussels": "BE",
  "Europe/Zurich": "CH",
  "Europe/Vienna": "AT",
  "Europe/Stockholm": "SE",
  "Europe/Oslo": "NO",
  "Europe/Copenhagen": "DK",
  "Europe/Helsinki": "FI",
  "Europe/Warsaw": "PL",
  "Europe/Lisbon": "PT",
  "Europe/Moscow": "RU",
  "Europe/Istanbul": "TR",
  "Asia/Jerusalem": "IL",
  "Africa/Johannesburg": "ZA",
  "Africa/Nairobi": "KE",
  "Africa/Lagos": "NG",
  "Africa/Cairo": "EG",
  "Indian/Mauritius": "MU",
  "Australia/Sydney": "AU",
  "Australia/Melbourne": "AU",
  "Australia/Brisbane": "AU",
  "Australia/Perth": "AU",
  "Australia/Adelaide": "AU",
  "Pacific/Auckland": "NZ",
  "America/Sao_Paulo": "BR",
  "America/Mexico_City": "MX",
  "America/Toronto": "CA",
  "America/Vancouver": "CA",
  "Asia/Taipei": "TW",
  "Asia/Macau": "MO",
  "Asia/Ho_Chi_Minh": "VN",
  "Asia/Saigon": "VN",
  "Asia/Phnom_Penh": "KH",
  "Asia/Vientiane": "LA",
  "Asia/Yangon": "MM",
  "Asia/Rangoon": "MM",
  "Asia/Brunei": "BN",
  "Asia/Ulaanbaatar": "MN",
  "Asia/Kabul": "AF",
  "Asia/Tehran": "IR",
  "Asia/Baghdad": "IQ",
  "Asia/Amman": "JO",
  "Asia/Beirut": "LB",
  "Asia/Damascus": "SY",
  "Asia/Aden": "YE",
  "Asia/Tashkent": "UZ",
  "Asia/Yerevan": "AM",
  "Asia/Tbilisi": "GE",
  "Asia/Baku": "AZ",
  "Asia/Nicosia": "CY",
  "Europe/Kyiv": "UA",
  "Europe/Kiev": "UA",
  "Europe/Minsk": "BY",
  "Europe/Chisinau": "MD",
  "Europe/Athens": "GR",
  "Europe/Prague": "CZ",
  "Europe/Bratislava": "SK",
  "Europe/Budapest": "HU",
  "Europe/Bucharest": "RO",
  "Europe/Sofia": "BG",
  "Europe/Zagreb": "HR",
  "Europe/Belgrade": "RS",
  "Europe/Ljubljana": "SI",
  "Europe/Tallinn": "EE",
  "Europe/Riga": "LV",
  "Europe/Vilnius": "LT",
  "Europe/Luxembourg": "LU",
  "Europe/Malta": "MT",
  "Atlantic/Reykjavik": "IS",
  "America/Argentina/Buenos_Aires": "AR",
  "America/Buenos_Aires": "AR",
  "America/Santiago": "CL",
  "America/Bogota": "CO",
  "America/Lima": "PE",
  "America/Caracas": "VE",
  "America/Guayaquil": "EC",
  "Pacific/Fiji": "FJ",
  "Pacific/Port_Moresby": "PG",
  "Africa/Accra": "GH",
  "Africa/Dar_es_Salaam": "TZ",
  "Africa/Kampala": "UG",
  "Africa/Kigali": "RW",
  "Africa/Addis_Ababa": "ET",
  "Africa/Lusaka": "ZM",
  "Africa/Harare": "ZW",
  "Africa/Gaborone": "BW",
  "Africa/Windhoek": "NA",
  "Africa/Maputo": "MZ",
  "Africa/Casablanca": "MA",
  "Africa/Algiers": "DZ",
  "Africa/Tunis": "TN",
  "Africa/Tripoli": "LY",
  "Africa/Khartoum": "SD",
  "Indian/Mahe": "SC",
};

const BY_ISO = new Map(PHONE_COUNTRIES.map((c) => [c.iso, c]));

export function countryByIso(iso) {
  return BY_ISO.get(String(iso || "").toUpperCase()) || null;
}

/** First listed country for a dial code (+1 → United States). */
export function countryByDialCode(dial) {
  const d = String(dial || "").replace(/\D/g, "");
  return PHONE_COUNTRIES.find((c) => c.dial === d) || null;
}

/** 🇮🇳 from "IN". */
export function flagEmoji(iso) {
  const code = String(iso || "").toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return "";
  return String.fromCodePoint(...[...code].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
}

/**
 * Best guess of the shopper's country (browser only) from the timezone; other American
 * timezones use the browser language region (CA / MX / BR, else US). Anything else: India.
 * (Language alone is not used elsewhere: most browsers worldwide report en-US.)
 */
export function detectShopperCountryIso() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    if (TIMEZONE_COUNTRY[tz]) return TIMEZONE_COUNTRY[tz];
    if (tz.startsWith("America/")) {
      const region = String(navigator.language || "").split("-")[1]?.toUpperCase();
      return region === "CA" ? "CA" : region === "MX" ? "MX" : region === "BR" ? "BR" : "US";
    }
  } catch {
    // ignore (SSR / locked-down browsers)
  }
  return "IN";
}

/** Typed / pasted / autofilled number → national digits for this dial code. */
export function normalizeNationalInput(dial, raw) {
  const d = String(dial || DEFAULT_DIAL_CODE);
  if (d === DEFAULT_DIAL_CODE) return normalizeIndianMobileInput(raw);
  const country = countryByDialCode(d);
  const max = country?.max ?? 14;
  let digits = String(raw ?? "").replace(/\D/g, "");
  // Autofill often includes the country code: +1 415… / 00971 50…
  if (digits.startsWith("00" + d)) digits = digits.slice(2 + d.length);
  else if (digits.length > max && digits.startsWith(d)) digits = digits.slice(d.length);
  // National trunk prefix (UK 07…, UAE 050…) is not part of the international number.
  digits = digits.replace(/^0+/, "");
  return digits.slice(0, max);
}

export function isValidNationalNumber(dial, national) {
  const d = String(dial || DEFAULT_DIAL_CODE);
  if (d === DEFAULT_DIAL_CODE) return isValidIndianMobile(national);
  const digits = String(national ?? "").replace(/\D/g, "");
  const country = countryByDialCode(d);
  const min = country?.min ?? 6;
  const max = country?.max ?? 14;
  if (digits.length < min || digits.length > max) return false;
  if (/^(\d)\1+$/.test(digits)) return false;
  return true;
}

export function invalidPhoneMessage(dial) {
  const d = String(dial || DEFAULT_DIAL_CODE);
  if (d === DEFAULT_DIAL_CODE) return INVALID_MOBILE_MESSAGE;
  return "Please enter a valid mobile number.";
}

export function toE164(dial, national) {
  const digits = String(national ?? "").replace(/\D/g, "");
  if (!digits) return "";
  return `+${String(dial || DEFAULT_DIAL_CODE)}${digits}`;
}

/**
 * "+919876543210" → { dial: "91", national: "9876543210" }. Bare 10 digits are Indian.
 * Longest matching dial code wins (+971 before +97…).
 */
export function splitE164(value) {
  const raw = String(value ?? "").trim();
  const digits = raw.replace(/\D/g, "");
  if (!digits) return { dial: DEFAULT_DIAL_CODE, national: "" };
  if (!raw.startsWith("+")) {
    if (digits.length === 12 && digits.startsWith("91")) return { dial: "91", national: digits.slice(2) };
    return { dial: DEFAULT_DIAL_CODE, national: digits.slice(-10) };
  }
  const dials = [...new Set(PHONE_COUNTRIES.map((c) => c.dial))].sort((a, b) => b.length - a.length);
  for (const d of dials) {
    if (digits.startsWith(d)) return { dial: d, national: digits.slice(d.length) };
  }
  // Only listed dial codes are ever produced by the checkout; treat anything else as Indian.
  return { dial: DEFAULT_DIAL_CODE, national: digits.slice(-10) };
}
