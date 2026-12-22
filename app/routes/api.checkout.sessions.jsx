import {
  createCheckoutSession,
  formatCheckoutSessionForApi,
} from "../services/checkout-session.server";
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
  const currency = String(body.currency ?? "INR").trim() || "INR";
  const items = Array.isArray(body.items) ? body.items : [];
  const browserToken = String(body.browserToken ?? "").trim();
  const shopifyCartFingerprint = String(body.shopifyCartFingerprint ?? "").trim();

  if (!shop) {
    return Response.json({ error: "Missing shop." }, { status: 400 });
  }
  if (items.length === 0) {
    return Response.json({ error: "Cart is empty." }, { status: 400 });
  }

  try {
    checkoutLog("api.checkout.sessions", "create", { shop, itemCount: items.length });
    const session = await createCheckoutSession({
      shop,
      currency,
      items,
      browserToken,
      shopifyCartFingerprint,
      request,
    });

    if (!session) {
      return Response.json({ error: "Could not create checkout session." }, { status: 500 });
    }

    return Response.json({
      success: true,
      session: formatCheckoutSessionForApi(session),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    checkoutError("api.checkout.sessions", "create failed", error, { shop });
    return Response.json({ error: message }, { status: 400 });
  }
};
