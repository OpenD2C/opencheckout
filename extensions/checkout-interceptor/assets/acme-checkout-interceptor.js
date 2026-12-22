/**
 * Acme Checkout Interceptor (standalone asset)
 * Only opens checkout for: cart checkout, Buy Now, and /checkout links — not Add to cart.
 */

(function () {
  "use strict";

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  function init() {
    if (!window.acmeConfig || !window.acmeConfig.enabled) {
      return;
    }

    const appUrl = window.acmeConfig.appUrl || window.location.origin;
    interceptCartButtons(appUrl);
    interceptCartForms(appUrl);
    interceptDocumentCheckout(appUrl);

    setTimeout(() => {
      interceptCartButtons(appUrl);
      interceptCartForms(appUrl);
    }, 100);

    const observer = new MutationObserver(function () {
      if (window.acmeConfig && window.acmeConfig.enabled) {
        interceptCartButtons(window.acmeConfig.appUrl);
        interceptCartForms(window.acmeConfig.appUrl);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function getButtonLabel(element) {
    return String(
      element?.textContent ||
        element?.value ||
        element?.getAttribute?.("aria-label") ||
        "",
    )
      .replace(/\s+/g, " ")
      .trim();
  }

  function isAddToCartElement(element) {
    if (!element) return false;
    const name = String(element.getAttribute?.("name") || "").toLowerCase();
    const label = getButtonLabel(element).toLowerCase();
    const form = element.closest?.("form");
    const formAction = String(form?.getAttribute?.("action") || form?.action || "").toLowerCase();

    if (name === "add" && (label.includes("add to cart") || label === "add")) {
      return true;
    }
    if (formAction.includes("/cart/add") && !label.includes("buy it now") && !label.includes("buy now")) {
      return true;
    }
    if (label.includes("add to cart") || label === "add to bag" || label === "add to basket") {
      return true;
    }
    return false;
  }

  function isCheckoutTrigger(element) {
    if (!element || isAddToCartElement(element)) return false;

    const tag = String(element.tagName || "").toLowerCase();
    const name = String(element.getAttribute?.("name") || "").toLowerCase();
    const href = String(element.getAttribute?.("href") || "").toLowerCase();
    const label = getButtonLabel(element).toLowerCase();
    const form = element.closest?.("form");
    const formAction = String(form?.getAttribute?.("action") || form?.action || "").toLowerCase();

    if (name === "checkout") return true;
    if (tag === "a" && href.includes("/checkout")) return true;
    if (label.includes("buy it now") || label.includes("buy now")) return true;
    if (label === "check out" || label === "checkout" || label.includes("proceed to checkout")) {
      return true;
    }
    if (
      element.matches?.(
        ".cart__checkout-button, .cart-checkout, .checkout-button, #checkout, [data-checkout]",
      )
    ) {
      return true;
    }
    if (formAction.includes("/checkout")) return true;
    return false;
  }

  function isShopifyCartCheckoutForm(form) {
    if (!form) return false;
    const action = String(form.getAttribute?.("action") || form.action || "").toLowerCase();
    if (!action || action.includes("/cart/add")) return false;
    try {
      const path = new URL(action, window.location.origin).pathname.replace(/\/+$/, "");
      return path === "/cart" || path.endsWith("/cart");
    } catch (_e) {
      return /\/cart\/?(?:\?|$)/.test(action);
    }
  }

  function openCustomCheckout(appUrl, element) {
    const form = element?.closest?.("form");
    const label = getButtonLabel(element).toLowerCase();
    const isBuyNow = label.includes("buy it now") || label.includes("buy now");

    if (isBuyNow && form) {
      const formData = new FormData(form);
      fetch(form.action, { method: "POST", body: formData })
        .then(() => getCartDataAfterUpdate())
        .then((cartData) => showCheckoutModal(appUrl, cartData))
        .catch(() => showCheckoutModal(appUrl, {}));
      return;
    }

    getCartDataAfterUpdate()
      .then((cartData) => showCheckoutModal(appUrl, cartData))
      .catch(() => showCheckoutModal(appUrl, {}));
  }

  function interceptDocumentCheckout(appUrl) {
    if (document.documentElement.dataset.acmeDocCheckout) return;
    document.documentElement.dataset.acmeDocCheckout = "true";

    document.addEventListener(
      "click",
      function (e) {
        const el = e.target?.closest?.(
          'button, a, input[type="submit"], [name="checkout"], .cart__checkout-button, [data-checkout]',
        );
        if (!el || !isCheckoutTrigger(el)) return;

        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        openCustomCheckout(appUrl, el);
        return false;
      },
      true,
    );

    document.addEventListener(
      "submit",
      function (e) {
        const form = e.target;
        if (!form || form.tagName !== "FORM") return;

        const submitter = e.submitter;
        if (isShopifyCartCheckoutForm(form)) {
          const name = String(submitter?.getAttribute?.("name") || "").toLowerCase();
          const label = getButtonLabel(submitter).toLowerCase();
          const isCheckoutIntent =
            name === "checkout" ||
            label === "check out" ||
            label === "checkout" ||
            label.includes("proceed to checkout") ||
            submitter?.matches?.(".cart__checkout-button, [data-checkout]");
          if (!isCheckoutIntent) return;
        } else if (submitter && isCheckoutTrigger(submitter)) {
          // ok
        } else if (
          String(form.getAttribute?.("action") || form.action || "")
            .toLowerCase()
            .includes("/checkout")
        ) {
          // ok
        } else {
          return;
        }

        if (submitter && isAddToCartElement(submitter) && !isCheckoutTrigger(submitter)) {
          return;
        }

        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        openCustomCheckout(appUrl, submitter || form);
        return false;
      },
      true,
    );
  }

  function bindCheckoutOpen(element, appUrl) {
    if (!element || element.dataset.acmeIntercepted) return;
    element.dataset.acmeIntercepted = "true";

    element.addEventListener(
      "click",
      function (e) {
        if (!isCheckoutTrigger(element)) return;

        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        openCustomCheckout(appUrl, element);
        return false;
      },
      true,
    );
  }

  function interceptCartButtons(appUrl) {
    const selectors = [
      'button[name="checkout"]',
      'input[name="checkout"]',
      'a[href*="/checkout"]',
      ".cart__checkout-button",
      ".cart-checkout",
      ".checkout-button",
      "#checkout",
      "[data-checkout]",
      ".shopify-payment-button button",
      'form[action*="/cart/add"] button[type="submit"]',
      'form[action*="/cart/add"] input[type="submit"]',
      'form[action*="/checkout"] button[type="submit"]',
      'form[action*="/checkout"] input[type="submit"]',
    ];

    selectors.forEach((selector) => {
      try {
        document.querySelectorAll(selector).forEach((element) => {
          bindCheckoutOpen(element, appUrl);
        });
      } catch (_e) {
        // ignore invalid selectors
      }
    });
  }

  function interceptCartForms(appUrl) {
    document.querySelectorAll('form[action*="/checkout"]').forEach((form) => {
      if (form.dataset.acmeIntercepted) return;
      form.dataset.acmeIntercepted = "true";
      form.addEventListener(
        "submit",
        function (e) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          getCartDataAfterUpdate()
            .then((cartData) => showCheckoutModal(appUrl, cartData))
            .catch(() => showCheckoutModal(appUrl, {}));
        },
        true,
      );
    });

    document.querySelectorAll('form[action*="/cart"]').forEach((form) => {
      if (!isShopifyCartCheckoutForm(form)) return;
      if (form.dataset.acmeCartIntercepted) return;
      form.dataset.acmeCartIntercepted = "true";
      form.addEventListener(
        "submit",
        function (e) {
          const submitter = e.submitter;
          const name = String(submitter?.getAttribute?.("name") || "").toLowerCase();
          const label = getButtonLabel(submitter).toLowerCase();
          const isCheckoutIntent =
            name === "checkout" ||
            label === "check out" ||
            label === "checkout" ||
            label.includes("proceed to checkout") ||
            submitter?.matches?.(".cart__checkout-button, [data-checkout]");
          if (!isCheckoutIntent) return;

          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          openCustomCheckout(appUrl, submitter || form);
          return false;
        },
        true,
      );
    });

    document.querySelectorAll('form[action*="/cart/add"]').forEach((form) => {
      const hasBuyNow = Array.from(form.querySelectorAll('button, input[type="submit"]')).some(
        (btn) => {
          const text = getButtonLabel(btn).toLowerCase();
          return text.includes("buy it now") || text.includes("buy now");
        },
      );
      if (!hasBuyNow || form.dataset.acmeIntercepted) return;
      form.dataset.acmeIntercepted = "true";
      form.addEventListener(
        "submit",
        function (e) {
          const submitter = e.submitter;
          const submitterLabel = getButtonLabel(submitter).toLowerCase();
          if (
            submitter &&
            !submitterLabel.includes("buy it now") &&
            !submitterLabel.includes("buy now")
          ) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          const formData = new FormData(form);
          fetch(form.action, { method: "POST", body: formData })
            .then(() => getCartDataAfterUpdate())
            .then((cartData) => showCheckoutModal(appUrl, cartData))
            .catch(() => showCheckoutModal(appUrl, {}));
        },
        true,
      );
    });
  }

  function getCartData() {
    return fetch("/cart.js")
      .then((res) => res.json())
      .catch(() => ({}));
  }

  async function getCartDataAfterUpdate() {
    await new Promise((resolve) => setTimeout(resolve, 120));
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const cart = await getCartData();
      if (Array.isArray(cart?.items) && cart.items.length > 0) {
        return cart;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return getCartData();
  }

  function showCheckoutModal(appUrl, cartData) {
    const existing = document.getElementById("acme-modal-overlay");
    if (existing) {
      existing.remove();
    }

    const shopDomain =
      window.acmeConfig?.shop ||
      window.Shopify?.shop ||
      window.location.hostname.replace(".myshopify.com", "") ||
      "";

    const overlay = document.createElement("div");
    overlay.id = "acme-modal-overlay";
    overlay.style.overscrollBehavior = "contain";

    const modal = document.createElement("div");
    modal.id = "acme-modal-content";
    modal.style.overscrollBehavior = "contain";

    const compactCart = {
      currency: cartData?.currency || "INR",
      items: Array.isArray(cartData?.items)
        ? cartData.items.map((item) => ({
            id: item.variant_id || item.id,
            variantId: item.variant_id || item.id,
            key: item.key,
            title: item.product_title || item.title || "",
            variantTitle: item.variant_title || "",
            sku: item.sku || "",
            quantity: item.quantity || 1,
            linePrice: item.final_line_price ?? item.line_price ?? 0,
            image: item.featured_image?.url || item.image || null,
          }))
        : [],
    };

    const cartFingerprint = compactCart.items
      .map((item) => `${item.variantId || item.id}:${item.quantity}`)
      .sort()
      .join("|");

    const modalParams = new URLSearchParams();
    if (shopDomain) {
      modalParams.set("shop", shopDomain);
    }
    modalParams.set("cart", JSON.stringify(compactCart));
    if (cartFingerprint) {
      modalParams.set("cartFingerprint", cartFingerprint);
    }

    try {
      const sessionStorageKey = "acme-checkout-session:" + String(shopDomain || "").trim();
      const fingerprintStorageKey =
        "acme-checkout-cart-fingerprint:" + String(shopDomain || "").trim();
      const previousFingerprint = sessionStorage.getItem(fingerprintStorageKey);
      if (previousFingerprint && cartFingerprint && previousFingerprint !== cartFingerprint) {
        sessionStorage.removeItem(sessionStorageKey);
        localStorage.removeItem(sessionStorageKey);
      }
      if (cartFingerprint) {
        sessionStorage.setItem(fingerprintStorageKey, cartFingerprint);
      }
    } catch (_e) {
      // ignore
    }

    const iframe = document.createElement("iframe");
    // Strip trailing slashes so "https://host/" + "/checkout/modal" never becomes "//checkout/modal"
    const appBase = String(appUrl || "").trim().replace(/\/+$/, "");
    iframe.src = `${appBase}/checkout/modal?${modalParams.toString()}`;
    iframe.setAttribute(
      "sandbox",
      "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox",
    );
    iframe.setAttribute(
      "allow",
      "otp-credentials *; publickey-credentials-get *; clipboard-read; clipboard-write; geolocation",
    );
    iframe.setAttribute("referrerpolicy", "no-referrer-when-downgrade");
    iframe.style.width = "100%";
    iframe.style.height = "100%";
    iframe.style.border = "none";
    iframe.style.borderRadius = "0";
    iframe.style.overscrollBehavior = "contain";

    const previousBodyOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";

    const restoreScroll = function () {
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousHtmlOverflow;
    };

    const messageHandler = function (event) {
      if (event.origin !== new URL(appUrl).origin && !appUrl.includes("localhost") && !appUrl.includes("ngrok")) {
        try {
          if (event.origin !== new URL(appUrl).origin) return;
        } catch (_e) {
          return;
        }
      }

      if (event.data.type === "acme-checkout-session-id") {
        try {
          const sessionShop = String(event.data.shop || shopDomain || "").trim();
          const sessionId = String(event.data.sessionId || "").trim();
          if (sessionShop && sessionId) {
            sessionStorage.setItem("acme-checkout-session:" + sessionShop, sessionId);
            localStorage.setItem("acme-checkout-session:" + sessionShop, sessionId);
          }
        } catch (_e) {
          // ignore
        }
      }

      if (event.data.type === "acme-close-modal") {
        overlay.remove();
        restoreScroll();
        window.removeEventListener("message", messageHandler);
      }

      if (event.data.type === "acme-redirect-checkout") {
        restoreScroll();
        window.location.href = event.data.checkoutUrl;
      }

      if (event.data.type === "acme-update-cart-item") {
        const payload = event.data.payload || {};
        const quantity = Math.max(0, Number(payload.quantity) || 0);
        let changeBody = null;
        if (payload.key) {
          changeBody = { id: payload.key, quantity };
        } else if (payload.id !== undefined && payload.id !== null && payload.id !== "") {
          changeBody = { id: payload.id, quantity };
        } else {
          return;
        }

        fetch("/cart/change.js", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(changeBody),
        }).catch(() => {
          // Keep modal responsive even if cart sync fails.
        });
      }
    };
    window.addEventListener("message", messageHandler);

    modal.appendChild(iframe);
    overlay.appendChild(modal);

    overlay.addEventListener("click", function (e) {
      if (e.target === overlay) {
        overlay.remove();
        restoreScroll();
        window.removeEventListener("message", messageHandler);
      }
    });

    document.addEventListener("keydown", function escHandler(e) {
      if (e.key === "Escape" && document.getElementById("acme-modal-overlay")) {
        overlay.remove();
        restoreScroll();
        window.removeEventListener("message", messageHandler);
        document.removeEventListener("keydown", escHandler);
      }
    });

    document.body.appendChild(overlay);
  }
})();
