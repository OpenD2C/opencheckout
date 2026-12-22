/**
 * Opens Razorpay Standard Checkout on the Shopify storefront document.
 */
(function () {
  "use strict";

  var LOG_PREFIX = "[Acme/Checkout]";
  var SDK_URL = "https://checkout.razorpay.com/v1/checkout.js";
  var activeInstance = null;
  var paymentVerifySent = false;

  function acmeLog(scope, message, data) {
    if (data !== undefined) {
      console.log(LOG_PREFIX + " [" + scope + "] " + message, data);
    } else {
      console.log(LOG_PREFIX + " [" + scope + "] " + message);
    }
  }

  function getCheckoutModalIframes() {
    var frames = [];
    var seen = typeof WeakSet === "function" ? new WeakSet() : null;

    function addFrame(frame) {
      if (!frame) return;
      if (seen) {
        if (seen.has(frame)) return;
        seen.add(frame);
      } else if (frames.indexOf(frame) !== -1) {
        return;
      }
      frames.push(frame);
    }

    addFrame(document.querySelector("#acme-modal-content iframe"));
    document.querySelectorAll("#acme-modal-overlay iframe, #acme-modal-content iframe").forEach(addFrame);
    return frames;
  }

  function notifyCheckoutModal(payload) {
    var frames = getCheckoutModalIframes();
    frames.forEach(function (frame) {
      try {
        if (frame.contentWindow) {
          frame.contentWindow.postMessage(payload, "*");
        }
      } catch (_err) {
        // ignore cross-origin access errors
      }
    });
  }

  function notifyCheckoutModalWithRetry(payload) {
    [0, 150, 400, 900, 1600, 2600].forEach(function (delay) {
      window.setTimeout(function () {
        notifyCheckoutModal(payload);
      }, delay);
    });
  }

  function loadRazorpaySdk() {
    return new Promise(function (resolve, reject) {
      if (window.Razorpay) {
        resolve();
        return;
      }
      var existing = document.querySelector('script[data-acme-razorpay-sdk="true"]');
      if (existing) {
        existing.addEventListener("load", function () {
          resolve();
        });
        existing.addEventListener("error", function () {
          reject(new Error("Failed to load Razorpay SDK"));
        });
        return;
      }
      var script = document.createElement("script");
      script.src = SDK_URL;
      script.async = true;
      script.setAttribute("data-acme-razorpay-sdk", "true");
      script.onload = function () {
        resolve();
      };
      script.onerror = function () {
        reject(new Error("Failed to load Razorpay SDK"));
      };
      document.head.appendChild(script);
    });
  }

  function closeRazorpayCheckout() {
    try {
      if (activeInstance && typeof activeInstance.close === "function") {
        activeInstance.close();
      }
    } catch (_err) {
      // ignore
    }
    activeInstance = null;
    paymentVerifySent = false;
  }

  function openRazorpayCheckout(payload) {
    var checkoutOptions = payload && payload.checkoutOptions;
    if (!checkoutOptions || !checkoutOptions.key || !checkoutOptions.order_id) {
      acmeLog("razorpay-overlay", "open failed: missing checkout options");
      notifyCheckoutModal({
        type: "razorpay-payment-error",
        message: "Missing Razorpay payment details.",
      });
      return;
    }

    acmeLog("razorpay-overlay", "opening checkout", {
      orderId: checkoutOptions.order_id,
      method: checkoutOptions.method || "ALL",
      storefrontOrigin: window.location.origin,
      storefrontHost: window.location.hostname,
    });

    if (/trycloudflare\.com|ngrok|localhost/i.test(window.location.hostname)) {
      console.warn(
        LOG_PREFIX +
          " [razorpay-overlay] Razorpay is opening on a dev/tunnel host. UPI requires your registered Shopify store domain — use checkout via the theme embed, not the app URL directly.",
      );
    }

    paymentVerifySent = false;

    loadRazorpaySdk()
      .then(function () {
        if (!window.Razorpay) {
          throw new Error("Razorpay SDK unavailable");
        }

        closeRazorpayCheckout();

        var options = Object.assign({}, checkoutOptions, {
          handler: function (response) {
            paymentVerifySent = true;
            activeInstance = null;
            acmeLog("razorpay-overlay", "payment success handler", response);
            notifyCheckoutModalWithRetry({
              type: "razorpay-payment-verify",
              data: response,
            });
          },
          modal: {
            ondismiss: function () {
              activeInstance = null;
              window.setTimeout(function () {
                if (paymentVerifySent) return;
                acmeLog("razorpay-overlay", "checkout dismissed");
                notifyCheckoutModal({ type: "acme-razorpay-closed" });
              }, 900);
            },
          },
        });

        activeInstance = new window.Razorpay(options);
        activeInstance.on("payment.failed", function (response) {
          acmeLog("razorpay-overlay", "payment.failed", response);
          notifyCheckoutModalWithRetry({
            type: "razorpay-payment-error",
            message:
              (response &&
                response.error &&
                (response.error.description || response.error.reason)) ||
              "Payment failed.",
          });
        });
        activeInstance.open();
      })
      .catch(function (error) {
        console.error(LOG_PREFIX + " [razorpay-overlay] SDK load/open error", error);
        notifyCheckoutModal({
          type: "razorpay-payment-error",
          message: error && error.message ? error.message : "Could not open Razorpay checkout.",
        });
      });
  }

  window.AcmeRazorpay = {
    open: openRazorpayCheckout,
    close: closeRazorpayCheckout,
  };

  window.addEventListener("message", function (event) {
    if (!event.data || typeof event.data !== "object") return;

    if (event.data.type === "acme-open-razorpay") {
      acmeLog("razorpay-overlay", "received acme-open-razorpay");
      openRazorpayCheckout({
        checkoutOptions: event.data.checkoutOptions,
      });
    }

    if (event.data.type === "acme-close-razorpay") {
      acmeLog("razorpay-overlay", "checkout closed");
      closeRazorpayCheckout();
      notifyCheckoutModal({ type: "acme-razorpay-closed" });
    }
  });

  window.addEventListener("pageshow", function () {
    if (!paymentVerifySent && activeInstance) {
      acmeLog("razorpay-overlay", "pageshow while checkout open");
    }
  });
})();
