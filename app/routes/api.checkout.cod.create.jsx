import { createCodCheckoutOrder } from "../services/checkout-cod-order.server";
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
  const checkoutSessionId = String(body.checkoutSessionId ?? "").trim();
  const checkout = body.checkout && typeof body.checkout === "object" ? body.checkout : null;

  if (!shop) {
    return Response.json({ error: "Missing shop." }, { status: 400 });
  }
  if (!checkout) {
    return Response.json({ error: "Missing checkout payload." }, { status: 400 });
  }

  try {
    checkoutLog("api.checkout.cod.create", "creating COD order", { shop, checkoutSessionId });
    const result = await createCodCheckoutOrder({
      shop,
      checkoutSessionId: checkoutSessionId || undefined,
      checkout,
      codFeeMinor: body.codFeeMinor,
    });

    return Response.json({
      success: true,
      orderId: result.orderId,
      orderName: result.orderName,
      statusPageUrl: result.statusPageUrl,
      amountMinor: result.amountMinor,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    checkoutError("api.checkout.cod.create", "failed", error, { shop });
    return Response.json({ error: message }, { status: 400 });
  }
};
