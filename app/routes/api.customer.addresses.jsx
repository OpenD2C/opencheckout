import { getCustomerAddressesForCheckout } from "../services/customer-addresses.server";
import { getCustomerDeliveryPreferencesForCheckout } from "../services/customer-delivery-preferences.server";

/**
 * GET /api/customer/addresses?shop=…&phone=%2B91…
 * Returns saved addresses for checkout (Prisma), scoped by store + verified phone.
 */
export async function loader({ request }) {
  const url = new URL(request.url);
  const shop = String(url.searchParams.get("shop") || "").trim();
  const phoneE164 = String(url.searchParams.get("phone") || "").trim();

  if (!shop || !phoneE164) {
    return Response.json({ error: "Missing shop or phone" }, { status: 400 });
  }

  const [addressesResult, deliveryPrefsResult] = await Promise.allSettled([
    getCustomerAddressesForCheckout({ shop, phoneE164 }),
    getCustomerDeliveryPreferencesForCheckout({ shop, phoneE164 }),
  ]);

  const addresses =
    addressesResult.status === "fulfilled" && Array.isArray(addressesResult.value)
      ? addressesResult.value
      : [];
  const deliveryPreferences =
    deliveryPrefsResult.status === "fulfilled" ? deliveryPrefsResult.value : null;

  const errors = [addressesResult, deliveryPrefsResult]
    .filter((result) => result.status === "rejected")
    .map((result) => (result.reason instanceof Error ? result.reason.message : String(result.reason)));

  if (errors.length > 0 && addresses.length === 0) {
    return Response.json(
      { addresses: [], deliveryPreferences, error: errors.join("; ") },
      { status: 500 },
    );
  }

  return Response.json({
    addresses,
    deliveryPreferences,
    ...(errors.length > 0 ? { warnings: errors } : {}),
  });
}
