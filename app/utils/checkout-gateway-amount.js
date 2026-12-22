/**
 * Charge amount for gateway checkout: subtotal + shipping − discount.
 * Recovery discounts (e.g. SAVE5) live on the client checkout payload, not always
 * on CheckoutSession.coupons — pay routes must include them or Easebuzz/Razorpay
 * charge full cart and Shopify "Refund owed" appears.
 *
 * @param {{
 *   subtotalMinor?: number;
 *   sessionDiscountMinor?: number;
 *   sessionTotalMinor?: number;
 *   deliveryShippingMinor?: number;
 *   checkoutDiscountMinor?: number;
 * }} input
 */
export function computeGatewayOrderTotalMinor(input) {
  const deliveryShippingMinor = Math.max(
    0,
    Math.round(Number(input.deliveryShippingMinor) || 0),
  );
  const sessionDiscountMinor = Math.max(
    0,
    Math.round(Number(input.sessionDiscountMinor) || 0),
  );
  const checkoutDiscountMinor = Math.max(
    0,
    Math.round(Number(input.checkoutDiscountMinor) || 0),
  );
  const discountMinor = Math.max(sessionDiscountMinor, checkoutDiscountMinor);

  let subtotalMinor = Math.round(Number(input.subtotalMinor) || 0);
  if (subtotalMinor <= 0) {
    // Fallback: session.totalMinor is items − session coupons only.
    const sessionTotal = Math.max(0, Math.round(Number(input.sessionTotalMinor) || 0));
    subtotalMinor = sessionTotal + sessionDiscountMinor;
  }
  subtotalMinor = Math.max(0, subtotalMinor);

  return {
    subtotalMinor,
    deliveryShippingMinor,
    discountMinor,
    orderTotalMinor: Math.max(0, subtotalMinor + deliveryShippingMinor - discountMinor),
  };
}
