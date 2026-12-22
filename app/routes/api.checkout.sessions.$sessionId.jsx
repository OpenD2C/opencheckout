import {
  applyLivePricesToCheckoutSession,
  assertCheckoutSessionForShop,
  formatCheckoutSessionForApi,
  getCheckoutSessionById,
  linkPhoneToCheckoutSession,
  setCheckoutSessionLineQuantity,
} from "../services/checkout-session.server";
import {
  applyStoreCouponToSession,
  removeStoreCouponFromSession,
} from "../services/checkout-store-coupons.server";
import { checkoutLog, checkoutError } from "../utils/acme-checkout-log";

export const loader = async ({ params }) => {
  const sessionId = String(params.sessionId ?? "").trim();
  if (!sessionId) {
    return Response.json({ error: "Missing session id." }, { status: 400 });
  }

  const loaded = await getCheckoutSessionById(sessionId);
  if (!loaded) {
    return Response.json({ error: "Checkout session not found." }, { status: 404 });
  }
  const session =
    loaded.status === "active"
      ? (await applyLivePricesToCheckoutSession(loaded.id)) || loaded
      : loaded;

  return Response.json({
    success: true,
    session: formatCheckoutSessionForApi(session),
  });
};

export const action = async ({ request, params }) => {
  if (request.method !== "PATCH") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const sessionId = String(params.sessionId ?? "").trim();
  if (!sessionId) {
    return Response.json({ error: "Missing session id." }, { status: 400 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const shop = String(body.shop ?? "").trim();

  try {
    if (body.op === "linkPhone") {
      const phoneE164 = String(body.phoneE164 ?? "").trim();
      if (!phoneE164) {
        return Response.json({ error: "Missing phone." }, { status: 400 });
      }

      const session = await linkPhoneToCheckoutSession({
        sessionId,
        phoneE164,
        customerId: body.customerId ? String(body.customerId) : undefined,
      });

      if (!session) {
        return Response.json({ error: "Could not link phone." }, { status: 400 });
      }

      checkoutLog("api.checkout.sessions", "linked phone", { sessionId, phoneE164 });
      return Response.json({
        success: true,
        session: formatCheckoutSessionForApi(session),
      });
    }

    if (body.op === "applyCoupon" || body.op === "removeCoupon") {
      if (!shop) {
        return Response.json({ error: "Missing shop." }, { status: 400 });
      }
      const code = String(body.code ?? "").trim().toUpperCase();
      const result =
        body.op === "applyCoupon"
          ? await applyStoreCouponToSession({
              shop,
              sessionId,
              code,
              recoveryDiscountCode: String(body.recoveryDiscountCode ?? "").trim(),
            })
          : await removeStoreCouponFromSession({ shop, sessionId, code });
      if (!result.ok) {
        return Response.json({ error: result.error }, { status: result.status || 400 });
      }
      checkoutLog("api.checkout.sessions", body.op, { sessionId, code });
      return Response.json({
        success: true,
        session: formatCheckoutSessionForApi(result.session),
      });
    }

    const variantId = String(body.variantId ?? "").trim();
    if (!variantId) {
      return Response.json({ error: "Missing variantId." }, { status: 400 });
    }

    if (shop) {
      const check = await assertCheckoutSessionForShop(sessionId, shop);
      if (!check.ok) {
        return Response.json({ error: check.error }, { status: check.status });
      }
    }

    const quantity = Math.max(0, Math.round(Number(body.quantity) || 0));

    checkoutLog("api.checkout.sessions", "set line qty", { sessionId, variantId, quantity });

    const session = await setCheckoutSessionLineQuantity({
      sessionId,
      variantId,
      quantity,
      title: body.title,
      variantTitle: body.variantTitle,
      sku: body.sku,
      imageUrl: body.imageUrl,
      unitPriceMinor: body.unitPriceMinor,
      shopifyVariantGid: body.shopifyVariantGid,
    });

    if (!session) {
      return Response.json({ error: "Checkout session not found." }, { status: 404 });
    }

    return Response.json({
      success: true,
      session: formatCheckoutSessionForApi(session),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    checkoutError("api.checkout.sessions", "patch failed", error, { sessionId });
    return Response.json({ error: message }, { status: 400 });
  }
};
