import prisma from "../db.server";
import {
  persistCheckoutPaymentDraft,
  scheduleEasebuzzOrphanReconcile,
} from "../services/checkout-order.server";
import {
  assertCheckoutSessionForShop,
  checkoutLineItemsFromSession,
} from "../services/checkout-session.server";
import { isStaticDemoAddressId } from "../utils/checkout-address";
import {
  createEasebuzzCheckout,
  resolveAppBaseUrl,
  sanitizeEasebuzzEmail,
} from "../services/easebuzz.server";
import {
  computePartialCodPrepaidMinor,
  getPartialCodSettingsForShop,
} from "../services/partial-cod-settings.server";
import { computeGatewayOrderTotalMinor } from "../utils/checkout-gateway-amount";
import { computePrepaidDiscountMinor, prepaidDiscountCode } from "../utils/checkout-prepaid-discount";
import { getPrepaidDiscountSettingMinor } from "../services/prepaid-discount.server";
import { validateStoreCouponsForPayment } from "../services/checkout-store-coupons.server";
import { checkoutLog, checkoutError } from "../utils/acme-checkout-log";

export const action = async ({ request }) => {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const shop = String(body.shop ?? "").trim();
  let amountMinor = Math.round(Number(body.amountMinor) || 0);
  const paymentMode = String(body.paymentMode ?? "upi").trim().toLowerCase();
  const paymentMethodId = String(body.paymentMethodId ?? body.checkout?.paymentMethodId ?? "").trim();
  const checkoutSessionId = String(body.checkoutSessionId ?? "").trim();

  if (!shop) {
    return Response.json({ error: "Missing shop." }, { status: 400 });
  }

  const appBase = resolveAppBaseUrl(request);
  const returnQuery = new URLSearchParams({ shop });
  const successUrl = `${appBase}/checkout/easebuzz/return?${returnQuery}&status=success`;
  const failureUrl = `${appBase}/checkout/easebuzz/return?${returnQuery}&status=failure`;

  const fullName = String(body.firstname ?? body.fullName ?? "").trim();
  const firstname = fullName.split(/\s+/)[0] || "Customer";

  let checkout = body.checkout && typeof body.checkout === "object" ? body.checkout : null;
  let sessionForPay = null;
  const paymentKind = String(checkout?.paymentKind ?? body.paymentKind ?? "").trim().toLowerCase();
  const isPartialCod = paymentKind === "partial_cod";

  if (checkoutSessionId) {
    const sessionCheck = await assertCheckoutSessionForShop(checkoutSessionId, shop);
    if (!sessionCheck.ok) {
      return Response.json({ error: sessionCheck.error }, { status: sessionCheck.status });
    }
    sessionForPay = sessionCheck.session;
    const storeCouponError = await validateStoreCouponsForPayment(
      sessionForPay,
      checkout?.discountCode,
    );
    if (storeCouponError) {
      return Response.json({ error: storeCouponError }, { status: 400 });
    }
    const sessionLineItems = checkoutLineItemsFromSession(sessionForPay);
    checkout = {
      ...(checkout || {}),
      currency: sessionForPay.currency,
      lineItems: sessionLineItems,
      checkoutSessionId,
    };

    // Session totalMinor is items − session coupons only (no shipping, no recovery SAVE5).
    // Include checkout.discountMinor so Easebuzz matches the modal total (no Refund owed).
    const priced = computeGatewayOrderTotalMinor({
      subtotalMinor: sessionForPay.subtotalMinor,
      sessionDiscountMinor: sessionForPay.discountMinor,
      sessionTotalMinor: sessionForPay.totalMinor,
      deliveryShippingMinor: checkout.deliveryShippingMinor,
      checkoutDiscountMinor: checkout.discountMinor,
    });
    const { deliveryShippingMinor, discountMinor, orderTotalMinor } = priced;

    if (isPartialCod) {
      const partialSettings = await getPartialCodSettingsForShop(shop);
      if (!partialSettings?.enabled) {
        return Response.json({ error: "Partial COD is not enabled for this store." }, { status: 400 });
      }
      const prepaidMinor = computePartialCodPrepaidMinor(orderTotalMinor, partialSettings);
      if (prepaidMinor <= 0) {
        return Response.json({ error: "Invalid partial COD amount." }, { status: 400 });
      }
      amountMinor = prepaidMinor;
      checkout = {
        ...checkout,
        paymentKind: "partial_cod",
        deliveryShippingMinor,
        discountMinor,
        prepaidMinor,
        orderTotalMinor,
        balanceDueMinor: Math.max(0, orderTotalMinor - prepaidMinor),
      };
    } else {
      // Fully prepaid: flat "pay online and save" discount, priced here (never trusted from the client).
      const prepaidDiscountMinor = computePrepaidDiscountMinor(
        orderTotalMinor,
        getPrepaidDiscountSettingMinor(),
      );
      amountMinor = Math.max(0, orderTotalMinor - prepaidDiscountMinor);
      checkout = {
        ...checkout,
        deliveryShippingMinor,
        discountMinor: discountMinor + prepaidDiscountMinor,
        ...(prepaidDiscountMinor > 0
          ? {
              prepaidDiscountMinor,
              discountCode:
                discountMinor > 0
                  ? `${String(checkout.discountCode || "DISCOUNT").trim()}+${prepaidDiscountCode(prepaidDiscountMinor)}`
                  : prepaidDiscountCode(prepaidDiscountMinor),
            }
          : {}),
        orderTotalMinor: amountMinor,
      };
    }
  } else if (isPartialCod) {
    return Response.json({ error: "Checkout session is required for partial COD." }, { status: 400 });
  }

  if (amountMinor <= 0) {
    return Response.json({ error: "Invalid amount." }, { status: 400 });
  }

  if (checkout) {
    const addressId = String(checkout.addressId ?? "").trim();
    const lineItems = Array.isArray(checkout.lineItems) ? checkout.lineItems : [];
    if (lineItems.length === 0) {
      return Response.json({ error: "Cart is empty." }, { status: 400 });
    }
    if (!addressId || isStaticDemoAddressId(addressId)) {
      return Response.json(
        { error: "Add and select a delivery address before paying." },
        { status: 400 },
      );
    }
  }

  checkoutLog("api.easebuzz.pay", "creating checkout", {
    shop,
    amountMinor,
    paymentMode,
    checkoutSessionId: checkoutSessionId || undefined,
    lineItemCount: checkout?.lineItems?.length ?? 0,
    addressId: checkout?.addressId,
  });

  const result = await createEasebuzzCheckout({
    shop,
    amountMinor,
    paymentMode,
    customer: {
      firstname,
      email: sanitizeEasebuzzEmail(body.email ?? ""),
      phone: String(body.phone ?? "").trim(),
      productinfo: String(body.productinfo ?? "Acme checkout").trim(),
    },
    returnUrls: {
      success: successUrl,
      failure: failureUrl,
    },
  });

  if (!result.ok) {
    checkoutError("api.easebuzz.pay", "createEasebuzzCheckout failed", result.error, { shop });
    return Response.json({ error: result.error }, { status: 400 });
  }

  if (checkout) {
    try {
      await persistCheckoutPaymentDraft({
        shop,
        txnid: result.txnid,
        amountMinor,
        currency: String(checkout.currency ?? "INR"),
        checkoutSessionId: checkoutSessionId || undefined,
        checkout: {
          ...checkout,
          processor: "easebuzz",
          paymentMode,
          paymentMethodId: paymentMethodId || undefined,
          email: sanitizeEasebuzzEmail(body.email ?? checkout.email ?? ""),
          phone: String(body.phone ?? checkout.phone ?? "").trim(),
          customerName: fullName || firstname,
        },
      });

      if (sessionForPay && checkoutSessionId) {
        await prisma.checkoutSession.update({
          where: { id: checkoutSessionId },
          data: { status: "paying" },
        });
      }

      // 5 OR 6: even if Easebuzz SDK never postMessages back, keep verifying via retrieve
      // and create the Shopify order once Easebuzz marks the txn successful.
      scheduleEasebuzzOrphanReconcile({ shop, txnid: result.txnid });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      checkoutError("api.easebuzz.pay", "draft save failed", error, { shop, txnid: result.txnid });
      return Response.json({ error: `Could not save checkout: ${message}` }, { status: 500 });
    }
  }

  checkoutLog("api.easebuzz.pay", "checkout ready", {
    shop,
    txnid: result.txnid,
    environment: result.environment,
    paymentMode: result.paymentMode,
  });

  return Response.json({
    success: true,
    processor: "easebuzz",
    txnid: result.txnid,
    accessKey: result.accessKey,
    merchantKey: result.merchantKey,
    environment: result.environment,
    iframePayUrl: result.iframePayUrl,
    hostedPayUrl: result.hostedPayUrl,
    paymentMode: result.paymentMode,
  });
};
