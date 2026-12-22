import { checkoutLog, checkoutError } from "./acme-checkout-log";

let parentPaymentListener = null;

function isInsideIframe() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function closeRazorpayCheckoutIframe() {
  if (isInsideIframe()) {
    window.parent.postMessage({ type: "acme-close-razorpay" }, "*");
  }
  if (parentPaymentListener) {
    window.removeEventListener("message", parentPaymentListener);
    parentPaymentListener = null;
  }
}

/**
 * Opens Razorpay Standard Checkout on the Shopify storefront (parent page).
 * Must NOT run inside the checkout app iframe — Razorpay UPI validates the page
 * origin against the merchant website (store domain, not the app tunnel URL).
 */
export function openRazorpayCheckoutIframe({ checkoutOptions, onComplete, onClose }) {
  if (!checkoutOptions?.key || !checkoutOptions?.order_id) return;

  if (parentPaymentListener) {
    window.removeEventListener("message", parentPaymentListener);
  }

  parentPaymentListener = (event) => {
    if (!event.data || typeof event.data !== "object") return;

    if (event.data.type === "razorpay-payment-verify") {
      checkoutLog("razorpay-client", "postMessage: razorpay-payment-verify", event.data.data);
      onComplete?.({
        status: "verify",
        data: event.data.data ?? null,
        message: event.data.message,
      });
    }

    if (event.data.type === "razorpay-payment-error") {
      checkoutError("razorpay-client", "postMessage: razorpay-payment-error", event.data.message);
      window.removeEventListener("message", parentPaymentListener);
      parentPaymentListener = null;
      onComplete?.({ status: "error", message: event.data.message });
    }

    if (event.data.type === "acme-razorpay-closed") {
      checkoutLog("razorpay-client", "postMessage: acme-razorpay-closed");
      onClose?.();
    }
  };

  window.addEventListener("message", parentPaymentListener);

  checkoutLog("razorpay-client", "opening Razorpay on storefront parent", {
    orderId: checkoutOptions.order_id,
    hasKey: Boolean(checkoutOptions.key),
    checkoutOrigin: window.location.origin,
    parentOrigin: isInsideIframe()
      ? (() => {
          try {
            return window.parent.location.origin;
          } catch {
            return "cross-origin-parent";
          }
        })()
      : window.location.origin,
  });

  const target = isInsideIframe() ? window.parent : window;
  target.postMessage(
    {
      type: "acme-open-razorpay",
      checkoutOptions,
    },
    "*",
  );

  if (!isInsideIframe() && window.AcmeRazorpay?.open) {
    window.AcmeRazorpay.open({ checkoutOptions });
  }
}

function sleep(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/**
 * Poll server-side Razorpay order status when the SDK handler did not fire.
 *
 * @param {{
 *   shop: string;
 *   txnid: string;
 *   completeOrder: (args: { shop: string; txnid: string; paymentResult: Record<string, string> }) => Promise<unknown>;
 *   maxAttempts?: number;
 * }} params
 */
export async function recoverRazorpayPaymentFromOrder({
  shop,
  txnid,
  completeOrder,
  maxAttempts = 8,
}) {
  if (!shop || !txnid) return null;

  checkoutLog("razorpay-client", "recovering payment from order", { shop, txnid, maxAttempts });

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const result = await completeOrder({
        shop,
        txnid,
        paymentResult: { razorpay_order_id: txnid },
      });
      checkoutLog("razorpay-client", "recovery succeeded", { txnid, attempt: attempt + 1 });
      return result;
    } catch (error) {
      checkoutLog("razorpay-client", "recovery attempt failed", {
        txnid,
        attempt: attempt + 1,
        message: error instanceof Error ? error.message : String(error),
      });
      if (attempt >= maxAttempts - 1) {
        throw error;
      }
      await sleep(1200 + attempt * 400);
    }
  }

  return null;
}
