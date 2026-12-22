/**
 * Checkout popup side of the Tracking feature.
 * - Asks the store page (parent window) for the shopper's ad-click data (UTMs, fbclid, _fbp/_fbc).
 * - Tells our server about checkout steps (it sends them to Meta's Conversions API once).
 * - Hands the browser copy back to the store page, which fires it on the store's own pixel with the
 *   same event ID, so Meta merges the two.
 * Everything here is best-effort and never throws.
 */

/**
 * @param {number} timeoutMs
 * @returns {Promise<Record<string, unknown> | null>}
 */
export function requestStorefrontAttribution(timeoutMs = 1200) {
  if (typeof window === "undefined" || window.parent === window) return Promise.resolve(null);
  return new Promise((resolve) => {
    let finished = false;
    let timer = null;
    const finish = (value) => {
      if (finished) return;
      finished = true;
      window.removeEventListener("message", onMessage);
      if (timer) window.clearTimeout(timer);
      resolve(value);
    };
    const onMessage = (event) => {
      if (event.source !== window.parent) return;
      const data = event.data;
      if (!data || typeof data !== "object" || data.type !== "acme-attribution") return;
      finish(data.attribution && typeof data.attribution === "object" ? data.attribution : null);
    };
    window.addEventListener("message", onMessage);
    timer = window.setTimeout(() => finish(null), timeoutMs);
    try {
      window.parent.postMessage({ type: "acme-attribution-request" }, "*");
    } catch {
      finish(null);
    }
  });
}

/** @param {Array<Record<string, unknown>>} events */
export function fireStorefrontBrowserEvents(events) {
  if (typeof window === "undefined" || !Array.isArray(events) || events.length === 0) return;
  try {
    window.parent.postMessage({ type: "acme-track", events }, "*");
  } catch {
    // ignore
  }
}

/**
 * @param {{
 *   shop: string; checkoutSessionId: string; event: "InitiateCheckout" | "AddPaymentInfo" | "Purchase";
 *   attribution?: Record<string, unknown> | null; paymentMethod?: string; addressId?: string;
 * }} body
 * @returns {Promise<number>} how many browser events were handed to the store page
 */
export async function sendCheckoutTrackEvent(body) {
  if (!body?.shop || !body?.checkoutSessionId) return 0;
  try {
    const response = await fetch("/api/checkout/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true,
    });
    const data = await response.json().catch(() => ({}));
    const events = Array.isArray(data?.browserEvents) ? data.browserEvents : [];
    fireStorefrontBrowserEvents(events);
    return events.length;
  } catch {
    return 0;
  }
}
