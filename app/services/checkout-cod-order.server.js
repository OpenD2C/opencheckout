import prisma from "../db.server";
import { validateStoreCouponsForPayment } from "./checkout-store-coupons.server";
import { getAddressRecordForOrder } from "./customer-addresses.server";
import { assertCheckoutSessionForShop } from "./checkout-session.server";
import { normalizeShopDomain, getOfflineSessionForShop } from "./shopify-admin.server";
import {
  createShopifyCodOrderFromCheckout,
  mailingAddressFromPrismaAddress,
} from "./shopify-order.server";
import { isStaticDemoAddressId } from "../utils/checkout-address";
import {
  resolveCheckoutCustomerEmail,
  resolveCheckoutCustomerName,
} from "../utils/checkout-order-contact.js";
import { checkoutLog, checkoutError } from "../utils/acme-checkout-log";
import { assertCodAllowedForShop } from "./cod-hide-rules.server";
import {
  formatDeliveryOptionOrderNote,
  formatDeliveryPreferencesOrderNote,
  mergeCheckoutOrderNotes,
} from "../utils/customer-delivery-preferences.js";
import {
  computeCheckoutOrderAmountMinor,
  resolveCheckoutDiscountFromCoupons,
} from "../utils/checkout-shopify-order-pricing.js";
import { getOrderAttributionFields, trackOrderPurchase } from "./meta-tracking.server";

export const COD_SHIPPING_FEE_MINOR = 10000;

/**
 * @param {{
 *   shop: string;
 *   checkoutSessionId?: string;
 *   checkout: Record<string, unknown>;
 *   codFeeMinor?: number;
 * }} params
 */
export async function createCodCheckoutOrder({
  shop,
  checkoutSessionId,
  checkout,
  codFeeMinor = COD_SHIPPING_FEE_MINOR,
}) {
  const shopDomain = normalizeShopDomain(shop);
  checkoutLog("checkout-cod-order", "create started", { shop: shopDomain, checkoutSessionId });

  const addressId = String(checkout.addressId ?? "").trim();
  const phoneE164 = String(checkout.phoneE164 ?? "").trim();

  if (!addressId || isStaticDemoAddressId(addressId)) {
    throw new Error("Add and select a delivery address before placing your order.");
  }
  if (!phoneE164) {
    throw new Error("Phone number is required.");
  }

  let lineItems = Array.isArray(checkout.lineItems) ? checkout.lineItems : [];
  let subtotalMinor = lineItems.reduce(
    (sum, item) =>
      sum + Math.round(Number(item.unitPriceMinor) || 0) * Math.max(1, Number(item.quantity) || 1),
    0,
  );
  let cartTotalMinor = subtotalMinor;
  let discountMinor = Math.max(0, Math.round(Number(checkout.discountMinor) || 0));
  let discountCode = String(checkout.discountCode || "SCAYSIS-CHECKOUT").trim() || "SCAYSIS-CHECKOUT";

  if (checkoutSessionId) {
    const sessionCheck = await assertCheckoutSessionForShop(checkoutSessionId, shopDomain);
    if (!sessionCheck.ok) {
      throw new Error(sessionCheck.error);
    }
    const storeCouponError = await validateStoreCouponsForPayment(
      sessionCheck.session,
      checkout.discountCode,
    );
    if (storeCouponError) {
      throw new Error(storeCouponError);
    }
    lineItems = sessionCheck.lineItems;
    subtotalMinor = sessionCheck.session.subtotalMinor;
    cartTotalMinor = sessionCheck.session.totalMinor;
    const sessionDiscount = resolveCheckoutDiscountFromCoupons(sessionCheck.session.coupons);
    // Keep the larger of session coupons vs recovery/client discount (e.g. SAVE5).
    if (sessionDiscount.discountMinor > discountMinor) {
      discountMinor = sessionDiscount.discountMinor;
      discountCode = sessionDiscount.discountCode;
    } else if (discountMinor <= 0 && sessionDiscount.discountMinor > 0) {
      discountMinor = sessionDiscount.discountMinor;
      discountCode = sessionDiscount.discountCode;
    }
  }

  if (lineItems.length === 0) {
    throw new Error("Cart is empty.");
  }

  const deliveryShippingMinor = Math.max(
    0,
    Math.round(Number(checkout.deliveryShippingMinor) || 0),
  );
  const deliveryShippingTitle =
    String(checkout.deliveryShippingTitle || "Shipping").trim() || "Shipping";
  const feeMinor = Math.max(0, Math.round(Number(codFeeMinor) || 0));
  const amountMinor = computeCheckoutOrderAmountMinor({
    subtotalMinor,
    deliveryShippingMinor,
    codFeeMinor: feeMinor,
    discountMinor,
  });
  const expectedTotalMinor = Math.round(Number(checkout.orderTotalMinor) || 0);
  if (expectedTotalMinor > 0 && Math.abs(amountMinor - expectedTotalMinor) > 1) {
    checkoutLog("checkout-cod-order", "order total mismatch — using server calculation", {
      amountMinor,
      expectedTotalMinor,
      subtotalMinor,
      deliveryShippingMinor,
      codFeeMinor: feeMinor,
      discountMinor,
    });
  }

  const address = await getAddressRecordForOrder({
    shop: shopDomain,
    phoneE164,
    addressId,
  });

  if (!address) {
    throw new Error("Delivery address not found. Select an address and try again.");
  }

  await assertCodAllowedForShop(shopDomain, {
    hasDeliveryAddress: true,
    cartTotalMinor,
    address: {
      pincode: address.pincode,
      houseFlatNo: address.houseFlatNo,
      landmark: address.landmark,
      locality: address.locality,
      city: address.city,
      fullAddress: undefined,
    },
    cartVariantIds: lineItems.map((line) => String(line.variantId || "")),
  });

  const session = await getOfflineSessionForShop(shopDomain);
  if (!session?.accessToken) {
    throw new Error(
      "App is not connected to this store. Re-open the app in Shopify admin and approve order permissions.",
    );
  }

  const shippingAddress = mailingAddressFromPrismaAddress(address, {
    phone: checkout.phone,
    email: checkout.email,
  });

  const customerEmail = resolveCheckoutCustomerEmail({
    payloadEmail: checkout.email,
    addressEmail: address.email,
    customerEmail: address.customer?.email,
  });
  const customerName = resolveCheckoutCustomerName({
    payloadName: checkout.customerName,
    addressFullName: address.fullName,
  });

  const referenceId = checkoutSessionId || `cod-${Date.now()}`;
  const orderAttribution = await getOrderAttributionFields(shopDomain, checkoutSessionId);

  const order = await createShopifyCodOrderFromCheckout({
    shop: session.shop,
    accessToken: session.accessToken,
    amountMinor,
    currency: String(checkout.currency ?? "INR"),
    referenceId,
    codFeeMinor: feeMinor,
    payload: {
      lineItems,
      email: customerEmail,
      phone: checkout.phone,
      customerName,
      shippingAddress,
      billingAddress: shippingAddress,
      deliveryShippingMinor,
      deliveryShippingTitle,
      discountMinor,
      discountCode,
      note: mergeCheckoutOrderNotes(
        formatDeliveryOptionOrderNote(deliveryShippingTitle),
        formatDeliveryPreferencesOrderNote(checkout.deliveryPreferences),
        `Acme COD checkout · Ref ${referenceId}`,
      ),
      customAttributes: orderAttribution.customAttributes,
      attributionTags: orderAttribution.tags,
    },
  });

  if (checkoutSessionId) {
    await prisma.checkoutSession
      .update({
        where: { id: checkoutSessionId },
        data: { status: "completed" },
      })
      .catch(() => null);
  }

  // Meta Purchase (server). Logged before we answer so the popup can fire the browser copy;
  // sending to Meta continues in the background. Never throws.
  await Promise.race([
    trackOrderPurchase({
      shop: shopDomain,
      checkoutSessionId: checkoutSessionId || null,
      orderId: order.orderId,
      orderName: order.orderName,
      amountMinor,
      currency: String(checkout.currency ?? "INR"),
      lineItems,
      contact: { phone: phoneE164 || checkout.phone, email: customerEmail, name: customerName },
      address,
      paymentKind: "cod",
    }),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]);

  checkoutLog("checkout-cod-order", "create success", {
    shop: shopDomain,
    orderName: order.orderName,
    amountMinor,
  });

  return {
    orderId: order.orderId,
    orderName: order.orderName,
    statusPageUrl: order.statusPageUrl,
    amountMinor,
  };
}
