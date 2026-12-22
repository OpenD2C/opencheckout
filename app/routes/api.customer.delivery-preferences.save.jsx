import { saveCustomerDeliveryPreferencesForCheckout } from "../services/customer-delivery-preferences.server";

/**
 * POST /api/customer/delivery-preferences/save
 * JSON body: shop, phoneE164, saveForFutureOrders, prefs, customNote, alternativeNumber
 */
export async function action({ request }) {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const shop = String(body.shop || "").trim();
  const phoneE164 = String(body.phoneE164 || "").trim();
  if (!shop || !phoneE164) {
    return Response.json({ error: "Missing shop or phone" }, { status: 400 });
  }

  try {
    const deliveryPreferences = await saveCustomerDeliveryPreferencesForCheckout({
      shop,
      phoneE164,
      saveForFutureOrders: body.saveForFutureOrders,
      prefs: body.prefs,
      customNote: body.customNote,
      alternativeNumber: body.alternativeNumber,
    });
    return Response.json({ deliveryPreferences });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ error: message }, { status: 500 });
  }
}
