/**
 * Mirror checkout modal order total: subtotal + delivery + fees − coupon discount.
 */
export function computeCheckoutOrderAmountMinor({
  subtotalMinor,
  deliveryShippingMinor = 0,
  codFeeMinor = 0,
  discountMinor = 0,
}) {
  const subtotal = Math.max(0, Math.round(Number(subtotalMinor) || 0));
  const delivery = Math.max(0, Math.round(Number(deliveryShippingMinor) || 0));
  const codFee = Math.max(0, Math.round(Number(codFeeMinor) || 0));
  const discount = Math.max(0, Math.round(Number(discountMinor) || 0));
  return Math.max(0, subtotal + delivery + codFee - discount);
}

/**
 * @param {{
 *   deliveryShippingMinor?: number;
 *   deliveryShippingTitle?: string;
 *   codFeeMinor?: number;
 *   currency?: string;
 * }} params
 */
export function buildShopifyOrderShippingLines({
  deliveryShippingMinor = 0,
  deliveryShippingTitle = "Shipping",
  codFeeMinor = 0,
  currency = "INR",
}) {
  const currencyCode = String(currency || "INR").trim() || "INR";
  const lines = [];

  const deliveryMinor = Math.max(0, Math.round(Number(deliveryShippingMinor) || 0));
  if (deliveryMinor > 0) {
    lines.push({
      title: String(deliveryShippingTitle || "Shipping").trim() || "Shipping",
      code: "DELIVERY",
      priceSet: {
        shopMoney: {
          amount: (deliveryMinor / 100).toFixed(2),
          currencyCode,
        },
      },
    });
  }

  const feeMinor = Math.max(0, Math.round(Number(codFeeMinor) || 0));
  if (feeMinor > 0) {
    lines.push({
      title: "COD shipping fee",
      code: "COD_FEE",
      priceSet: {
        shopMoney: {
          amount: (feeMinor / 100).toFixed(2),
          currencyCode,
        },
      },
    });
  }

  return lines;
}

/**
 * @param {number | undefined | null} discountMinor
 * @param {string | undefined | null} discountCode
 * @param {string} [currency]
 */
export function buildShopifyOrderDiscountInput(discountMinor, discountCode, currency = "INR") {
  const minor = Math.max(0, Math.round(Number(discountMinor) || 0));
  if (minor <= 0) return undefined;

  const currencyCode = String(currency || "INR").trim() || "INR";
  const code = String(discountCode || "SCAYSIS-CHECKOUT").trim() || "SCAYSIS-CHECKOUT";

  return {
    itemFixedDiscountCode: {
      amountSet: {
        shopMoney: {
          amount: (minor / 100).toFixed(2),
          currencyCode,
        },
      },
      code: code.slice(0, 255),
    },
  };
}

/**
 * Attach shipping lines + discount to an orderCreate input object.
 *
 * @param {Record<string, unknown>} orderInput
 * @param {Record<string, unknown>} payload
 * @param {string} currency
 * @param {{ codFeeMinor?: number }} [options]
 */
export function applyShopifyOrderPricingExtras(orderInput, payload, currency, options = {}) {
  const codFeeMinor =
    options.codFeeMinor != null
      ? options.codFeeMinor
      : Math.max(0, Math.round(Number(payload.codFeeMinor) || 0));

  const shippingLines = buildShopifyOrderShippingLines({
    deliveryShippingMinor: payload.deliveryShippingMinor,
    deliveryShippingTitle: payload.deliveryShippingTitle,
    codFeeMinor,
    currency,
  });

  if (shippingLines.length > 0) {
    orderInput.shippingLines = shippingLines;
  }

  const discountCode = buildShopifyOrderDiscountInput(
    payload.discountMinor,
    payload.discountCode,
    currency,
  );
  if (discountCode) {
    orderInput.discountCode = discountCode;
  }

  return orderInput;
}

/**
 * @param {Array<{ code?: string | null }> | null | undefined} coupons
 */
export function resolveCheckoutDiscountFromCoupons(coupons) {
  const list = Array.isArray(coupons) ? coupons : [];
  const discountMinor = list.reduce(
    (sum, coupon) => sum + Math.max(0, Math.round(Number(coupon.discountMinor) || 0)),
    0,
  );
  const discountCode = String(list[0]?.code || "").trim() || "SCAYSIS-CHECKOUT";
  return { discountMinor, discountCode };
}
