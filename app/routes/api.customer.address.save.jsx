import {
  saveCustomerAddressForCheckout,
  updateCustomerAddressForCheckout,
} from "../services/customer-addresses.server";
import { FULL_NAME_HINT, hasFirstAndLastName } from "../utils/customer-full-name.js";

/**
 * POST /api/customer/address/save
 * JSON body: shop, phoneE164 (verified login), address + customer fields.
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

  const requiredKeys = [
    "fullName",
    "email",
    "pincode",
    "city",
    "state",
    "houseFlatNo",
    "landmark",
    "locality",
  ];
  for (const key of requiredKeys) {
    if (!String(body[key] ?? "").trim()) {
      return Response.json({ error: `Missing ${key}` }, { status: 400 });
    }
  }

  const fullName = String(body.fullName).trim();
  if (!hasFirstAndLastName(fullName)) {
    return Response.json({ error: FULL_NAME_HINT }, { status: 400 });
  }

  try {
    const addressId = String(body.addressId || "").trim();
    const address = addressId
      ? await updateCustomerAddressForCheckout({
          addressId,
          shop,
          phoneE164,
          saveAs: body.saveAs,
          fullName,
          email: String(body.email).trim(),
          contactPhoneDigits: body.contactPhoneDigits,
          contactPhoneE164: body.contactPhoneE164,
          countryCode: body.countryCode,
          pincode: String(body.pincode).trim(),
          city: String(body.city).trim(),
          state: String(body.state).trim(),
          houseFlatNo: String(body.houseFlatNo).trim(),
          landmark: String(body.landmark).trim(),
          locality: String(body.locality).trim(),
          latitude: body.latitude,
          longitude: body.longitude,
        })
      : await saveCustomerAddressForCheckout({
          shop,
          phoneE164,
          saveAs: body.saveAs,
          fullName,
          email: String(body.email).trim(),
          contactPhoneDigits: body.contactPhoneDigits,
          contactPhoneE164: body.contactPhoneE164,
          countryCode: body.countryCode,
          pincode: String(body.pincode).trim(),
          city: String(body.city).trim(),
          state: String(body.state).trim(),
          houseFlatNo: String(body.houseFlatNo).trim(),
          landmark: String(body.landmark).trim(),
          locality: String(body.locality).trim(),
          latitude: body.latitude,
          longitude: body.longitude,
        });
    return Response.json({ address });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ error: message }, { status: 500 });
  }
}
