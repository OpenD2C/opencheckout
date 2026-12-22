const LOGIN_TTL_MS = 24 * 60 * 60 * 1000;

export function checkoutLoginStorageKey(shop) {
  return `acme-checkout-login:${String(shop || "").trim()}`;
}

/** India: exactly 10 national digits; other countries: 6–14. */
function isStorablePhone(phone, dial) {
  return dial === "91" ? phone.length === 10 : phone.length >= 6 && phone.length <= 14;
}

/**
 * @param {string} shop
 * @param {string} phoneDigits national number without country code
 * @param {string} [dial] country dial code without "+", default "91"
 */
export function persistCheckoutLogin(shop, phoneDigits, dial = "91") {
  const dialCode = String(dial || "91").replace(/\D/g, "") || "91";
  const digits = String(phoneDigits || "").replace(/\D/g, "");
  const phone = dialCode === "91" ? digits.slice(-10) : digits;
  if (!shop || !isStorablePhone(phone, dialCode)) return;
  try {
    sessionStorage.setItem(
      checkoutLoginStorageKey(shop),
      JSON.stringify({ phone, dial: dialCode, verifiedAt: Date.now() }),
    );
  } catch {
    // ignore storage errors in iframe / private mode
  }
}

/**
 * @param {string} shop
 * @returns {{ phone: string; dial: string; verifiedAt: number } | null}
 */
export function readCheckoutLogin(shop) {
  if (!shop) return null;
  try {
    const raw = sessionStorage.getItem(checkoutLoginStorageKey(shop));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const dial = String(parsed?.dial || "91").replace(/\D/g, "") || "91";
    const digits = String(parsed?.phone || "").replace(/\D/g, "");
    const phone = dial === "91" ? digits.slice(-10) : digits;
    const verifiedAt = Number(parsed?.verifiedAt);
    if (!isStorablePhone(phone, dial) || !Number.isFinite(verifiedAt)) return null;
    if (Date.now() - verifiedAt > LOGIN_TTL_MS) {
      sessionStorage.removeItem(checkoutLoginStorageKey(shop));
      return null;
    }
    return { phone, dial, verifiedAt };
  } catch {
    return null;
  }
}

/** @param {string} shop */
export function clearCheckoutLogin(shop) {
  if (!shop) return;
  try {
    sessionStorage.removeItem(checkoutLoginStorageKey(shop));
  } catch {
    // ignore
  }
}
