import { checkoutLog, checkoutError } from "./acme-checkout-log";

let parentPaymentListener = null;

function isInsideIframe() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function closeEasebuzzCheckoutIframe() {
  if (isInsideIframe()) {
    window.parent.postMessage({ type: "acme-close-easebuzz" }, "*");
  }
  if (parentPaymentListener) {
    window.removeEventListener("message", parentPaymentListener);
    parentPaymentListener = null;
  }
}

/**
 * Opens Easebuzz via official SDK on the Shopify parent page (postMessage).
 */
export function openEasebuzzCheckoutIframe({
  accessKey,
  merchantKey,
  environment,
  onComplete,
  onClose,
}) {
  if (!accessKey || !merchantKey) return;

  if (parentPaymentListener) {
    window.removeEventListener("message", parentPaymentListener);
  }

  parentPaymentListener = (event) => {
    if (!event.data || typeof event.data !== "object") return;

    if (
      event.data.type === "easebuzz-payment-verify" ||
      event.data.type === "easebuzz-payment-complete"
    ) {
      checkoutLog("easebuzz-client", `postMessage: ${event.data.type}`, event.data.data);
      onComplete?.({
        status: "verify",
        data: event.data.data ?? null,
        message: event.data.message,
      });
    }

    if (event.data.type === "easebuzz-payment-error") {
      checkoutError("easebuzz-client", "postMessage: easebuzz-payment-error", event.data.message);
      window.removeEventListener("message", parentPaymentListener);
      parentPaymentListener = null;
      onComplete?.({ status: "error", message: event.data.message });
    }

    if (event.data.type === "acme-easebuzz-closed") {
      checkoutLog("easebuzz-client", "postMessage: acme-easebuzz-closed");
      onClose?.();
    }
  };

  window.addEventListener("message", parentPaymentListener);

  checkoutLog("easebuzz-client", "opening Easebuzz on parent", {
    environment,
    hasAccessKey: Boolean(accessKey),
  });

  const target = isInsideIframe() ? window.parent : window;
  target.postMessage(
    {
      type: "acme-open-easebuzz",
      accessKey,
      merchantKey,
      environment: environment === "test" ? "test" : "production",
    },
    "*",
  );

  if (!isInsideIframe() && window.AcmeEasebuzz?.open) {
    window.AcmeEasebuzz.open({ accessKey, merchantKey, environment });
  }
}
