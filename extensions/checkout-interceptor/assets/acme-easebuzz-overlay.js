/**
 * Opens Easebuzz checkout using the official easebuzz-checkout-v2 SDK (same as Shiprocket).
 * Must run on the Shopify storefront document, not inside the checkout modal iframe.
 */
(function () {
  "use strict";

  var LOG_PREFIX = "[Acme/Checkout]";

  function acmeLog(scope, message, data) {
    if (data !== undefined) {
      console.log(LOG_PREFIX + " [" + scope + "] " + message, data);
    } else {
      console.log(LOG_PREFIX + " [" + scope + "] " + message);
    }
  }

  var SDK_URL =
    "https://ebz-static.s3.ap-south-1.amazonaws.com/easecheckout/v2.0.0/easebuzz-checkout-v2.min.js";

  var activeInstance = null;

  function getCheckoutModalIframe() {
    return document.querySelector("#acme-modal-content iframe");
  }

  function notifyCheckoutModal(payload) {
    var modalIframe = getCheckoutModalIframe();
    if (modalIframe && modalIframe.contentWindow) {
      modalIframe.contentWindow.postMessage(payload, "*");
    }
  }

  function mapEasebuzzEnv(environment) {
    return environment === "test" ? "test" : "prod";
  }

  function loadEasebuzzSdk() {
    return new Promise(function (resolve, reject) {
      if (window.EasebuzzCheckout) {
        resolve();
        return;
      }
      var existing = document.querySelector('script[data-acme-easebuzz-sdk="true"]');
      if (existing) {
        existing.addEventListener("load", function () {
          resolve();
        });
        existing.addEventListener("error", function () {
          reject(new Error("Failed to load Easebuzz SDK"));
        });
        return;
      }
      var script = document.createElement("script");
      script.src = SDK_URL;
      script.async = true;
      script.setAttribute("data-acme-easebuzz-sdk", "true");
      script.onload = function () {
        resolve();
      };
      script.onerror = function () {
        reject(new Error("Failed to load Easebuzz SDK"));
      };
      document.head.appendChild(script);
    });
  }

  function closeEasebuzzCheckout() {
    try {
      if (activeInstance && typeof activeInstance.destroyIframe === "function") {
        activeInstance.destroyIframe();
      }
    } catch (_err) {
      // ignore
    }
    activeInstance = null;
    var container = document.querySelector('[id^="easebuzz-container-v2-"]');
    if (container) container.remove();
  }

  function handlePaymentResponse(data) {
    acmeLog("easebuzz-overlay", "onResponse → verify", data);
    notifyCheckoutModal({
      type: "easebuzz-payment-verify",
      data: data,
    });
  }

  function openEasebuzzCheckout(payload) {
    var accessKey = payload && payload.accessKey;
    var merchantKey = payload && payload.merchantKey;
    var environment = payload && payload.environment;

    if (!accessKey || !merchantKey) {
      acmeLog("easebuzz-overlay", "open failed: missing keys");
      notifyCheckoutModal({
        type: "easebuzz-payment-error",
        message: "Missing Easebuzz payment details.",
      });
      return;
    }

    acmeLog("easebuzz-overlay", "opening checkout", {
      environment: environment,
      hasAccessKey: Boolean(accessKey),
    });

    loadEasebuzzSdk()
      .then(function () {
        if (!window.EasebuzzCheckout) {
          throw new Error("EasebuzzCheckout SDK unavailable");
        }

        closeEasebuzzCheckout();

        var ebz = new window.EasebuzzCheckout(merchantKey, mapEasebuzzEnv(environment));
        activeInstance = ebz;

        ebz.initiatePayment(
          { access_key: accessKey },
          {
            onResponse: function (response) {
              activeInstance = null;
              handlePaymentResponse(response);
            },
          },
        );
      })
      .catch(function (error) {
        console.error(LOG_PREFIX + " [easebuzz-overlay] SDK load/open error", error);
        notifyCheckoutModal({
          type: "easebuzz-payment-error",
          message: error && error.message ? error.message : "Could not open Easebuzz checkout.",
        });
      });
  }

  window.AcmeEasebuzz = {
    open: openEasebuzzCheckout,
    close: closeEasebuzzCheckout,
  };

  window.addEventListener("message", function (event) {
    if (!event.data || typeof event.data !== "object") return;

    if (event.data.type === "acme-open-easebuzz") {
      acmeLog("easebuzz-overlay", "received acme-open-easebuzz");
      openEasebuzzCheckout({
        accessKey: event.data.accessKey,
        merchantKey: event.data.merchantKey,
        environment: event.data.environment,
      });
    }

    if (event.data.type === "acme-close-easebuzz") {
      acmeLog("easebuzz-overlay", "checkout closed (no verify)");
      closeEasebuzzCheckout();
      notifyCheckoutModal({ type: "acme-easebuzz-closed" });
    }
  });
})();
