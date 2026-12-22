import { checkoutLog, checkoutError } from "./acme-checkout-log";

export function redirectToShopifyOrderStatus(statusPageUrl) {
  const url = String(statusPageUrl || "").trim();
  if (!url) return;

  checkoutLog("checkout-order-client", "redirecting to status page", { statusPageUrl: url });

  try {
    if (window.top && window.top !== window.self) {
      window.top.location.assign(url);
      return;
    }
  } catch {
    // cross-origin — fall through to postMessage
  }

  window.parent.postMessage({ type: "acme-order-complete", statusPageUrl: url }, "*");
}

/**
 * @param {{ shop: string; txnid: string; paymentResult?: unknown }} params
 */
export async function completeEasebuzzCheckoutOrder({ shop, txnid, paymentResult }) {
  checkoutLog("checkout-order-client", "POST /api/checkout/easebuzz/complete", {
    shop,
    txnid,
    paymentResult,
  });

  const response = await fetch("/api/checkout/easebuzz/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      shop,
      txnid,
      paymentStatus: "success",
      paymentResult: paymentResult ?? null,
    }),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok || !data.success) {
    checkoutError("checkout-order-client", "complete API failed", data.error || data, {
      httpStatus: response.status,
      txnid,
      shop,
      body: data,
    });
    throw new Error(data.error || "Could not create your order. Contact support with your payment reference.");
  }

  checkoutLog("checkout-order-client", "complete API success", {
    orderName: data.orderName,
    orderId: data.orderId,
    alreadyCompleted: data.alreadyCompleted,
  });

  return data;
}

/**
 * @param {{ shop: string; txnid: string; paymentResult?: unknown }} params
 */
export async function completeRazorpayCheckoutOrder({ shop, txnid, paymentResult }) {
  checkoutLog("checkout-order-client", "POST /api/checkout/razorpay/complete", {
    shop,
    txnid,
    paymentResult,
  });

  const response = await fetch("/api/checkout/razorpay/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      shop,
      txnid,
      paymentResult: paymentResult ?? null,
    }),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok || !data.success) {
    checkoutError("checkout-order-client", "razorpay complete API failed", data.error || data, {
      httpStatus: response.status,
      txnid,
      shop,
      body: data,
    });
    throw new Error(data.error || "Could not create your order. Contact support with your payment reference.");
  }

  checkoutLog("checkout-order-client", "razorpay complete API success", {
    orderName: data.orderName,
    orderId: data.orderId,
    alreadyCompleted: data.alreadyCompleted,
  });

  return data;
}

/**
 * On login / reopen: ask server to complete any pending Razorpay drafts that are already captured.
 * @param {{
 *   shop: string;
 *   phoneE164?: string;
 *   email?: string;
 *   checkoutSessionId?: string;
 * }} params
 * @returns {Promise<{ checked: number; completed: Array<{ orderName?: string; statusPageUrl?: string }> } | null>}
 */
export async function resumePendingRazorpayCheckoutOrders({
  shop,
  phoneE164,
  email,
  checkoutSessionId,
}) {
  if (!shop) return null;
  if (!phoneE164 && !email && !checkoutSessionId) return null;

  checkoutLog("checkout-order-client", "POST /api/checkout/razorpay/resume", {
    shop,
    phoneE164: phoneE164 || undefined,
    checkoutSessionId: checkoutSessionId || undefined,
  });

  try {
    const response = await fetch("/api/checkout/razorpay/resume", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shop,
        phoneE164: phoneE164 || undefined,
        email: email || undefined,
        checkoutSessionId: checkoutSessionId || undefined,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) {
      checkoutLog("checkout-order-client", "razorpay resume skipped/failed", {
        httpStatus: response.status,
        error: data.error,
      });
      return null;
    }
    return {
      checked: Number(data.checked) || 0,
      completed: Array.isArray(data.completed) ? data.completed : [],
    };
  } catch (error) {
    checkoutError("checkout-order-client", "razorpay resume request failed", error, { shop });
    return null;
  }
}

/**
 * @param {{
 *   shop: string;
 *   checkoutSessionId?: string;
 *   checkout: Record<string, unknown>;
 *   codFeeMinor?: number;
 * }} params
 */
export async function createCodCheckoutOrder({ shop, checkoutSessionId, checkout, codFeeMinor }) {
  checkoutLog("checkout-order-client", "POST /api/checkout/cod/create", { shop, checkoutSessionId });

  const response = await fetch("/api/checkout/cod/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      shop,
      checkoutSessionId,
      checkout,
      codFeeMinor,
    }),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok || !data.success) {
    checkoutError("checkout-order-client", "COD create failed", data.error || data, {
      httpStatus: response.status,
      shop,
    });
    throw new Error(data.error || "Could not place your COD order. Try again.");
  }

  return data;
}
