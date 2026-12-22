import { checkoutLog, checkoutError } from "./acme-checkout-log";

const BROWSER_TOKEN_KEY = "acme-checkout-browser-token";

export function checkoutSessionStorageKey(shop) {
  return `acme-checkout-session:${String(shop || "").trim()}`;
}

/** Mirror session id to parent storefront sessionStorage (iframe storage is separate). */
export function persistCheckoutSessionIdForStorefront(shop, sessionId) {
  const id = String(sessionId || "").trim();
  if (!id) return;
  try {
    localStorage.setItem(checkoutSessionStorageKey(shop), id);
    window.parent.postMessage(
      { type: "acme-checkout-session-id", shop: String(shop || "").trim(), sessionId: id },
      "*",
    );
  } catch {
    // ignore
  }
}

export function getOrCreateCheckoutBrowserToken() {
  try {
    let token = localStorage.getItem(BROWSER_TOKEN_KEY);
    if (!token) {
      token =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `bt-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(BROWSER_TOKEN_KEY, token);
    }
    return token;
  } catch {
    return "";
  }
}

/**
 * @param {{ shop: string; currency?: string; items: unknown[]; browserToken?: string }} body
 */
export async function createCheckoutSessionApi(body) {
  checkoutLog("checkout-session-client", "POST /api/checkout/sessions", {
    shop: body.shop,
    itemCount: body.items?.length ?? 0,
  });

  const response = await fetch("/api/checkout/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.session) {
    checkoutError("checkout-session-client", "create failed", data.error || data, {
      httpStatus: response.status,
    });
    throw new Error(data.error || "Could not start checkout session.");
  }

  return data.session;
}

/**
 * @param {string} sessionId
 */
export async function fetchCheckoutSessionApi(sessionId) {
  const id = String(sessionId || "").trim();
  const response = await fetch(`/api/checkout/sessions/${encodeURIComponent(id)}`);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.session) {
    throw new Error(data.error || "Checkout session not found.");
  }
  return data.session;
}

/**
 * @param {string} sessionId
 * @param {{ variantId: string; quantity: number; title?: string; variantTitle?: string; imageUrl?: string; unitPriceMinor?: number }} body
 */
export async function patchCheckoutSessionLineApi(sessionId, body) {
  const response = await fetch(`/api/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.session) {
    throw new Error(data.error || "Could not update cart.");
  }
  return data.session;
}

/**
 * Apply or remove a store coupon (e.g. FESTIVE5) on the checkout session.
 *
 * @param {string} sessionId
 * @param {{ shop: string; op: "applyCoupon" | "removeCoupon"; code: string; recoveryDiscountCode?: string }} body
 */
export async function patchCheckoutSessionCouponApi(sessionId, body) {
  const response = await fetch(`/api/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.session) {
    throw new Error(data.error || "Could not update coupon.");
  }
  return data.session;
}

/**
 * @param {string} sessionId
 * @param {string} phoneE164
 */
export async function linkCheckoutSessionPhoneApi(sessionId, phoneE164) {
  const response = await fetch(`/api/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ op: "linkPhone", phoneE164 }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    checkoutError("checkout-session-client", "link phone failed", data.error || data);
  }
  return data.session ?? null;
}
