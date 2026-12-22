import { setDefaultCustomerAddressForCheckout } from "../services/customer-addresses.server.js";

/**
 * POST /api/customer/address/set-default
 * JSON body: shop, phoneE164, addressId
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
  const addressId = String(body.addressId || "").trim();
  if (!shop || !phoneE164 || !addressId) {
    return Response.json({ error: "Missing shop, phone, or addressId" }, { status: 400 });
  }

  try {
    const address = await setDefaultCustomerAddressForCheckout({ shop, phoneE164, addressId });
    return Response.json({ address });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ error: message }, { status: 500 });
  }
}
