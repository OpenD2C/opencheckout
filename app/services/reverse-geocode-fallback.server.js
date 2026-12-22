/**
 * Free fallback reverse-geocoding using OpenStreetMap Nominatim.
 * Used automatically when Mappls is down or has exhausted its daily quota,
 * so the checkout address-map UX keeps working without the customer noticing.
 */

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/reverse";
// Nominatim usage policy requires a descriptive User-Agent and no hammering.
const NOMINATIM_USER_AGENT = "AcmeCheckout/1.0 (contact@acme.com)";

/**
 * @param {number} lat
 * @param {number} lng
 * @returns {Promise<Record<string, unknown> | null>} Mappls-shaped row, or null on failure.
 */
export async function fetchNominatimReverseGeocodeRow(lat, lng) {
  const qs = new URLSearchParams({
    lat: String(lat),
    lon: String(lng),
    format: "jsonv2",
    addressdetails: "1",
    zoom: "18",
  });

  const res = await fetch(`${NOMINATIM_URL}?${qs.toString()}`, {
    headers: {
      Accept: "application/json",
      "User-Agent": NOMINATIM_USER_AGENT,
    },
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) return null;

  const data = await res.json().catch(() => null);
  if (!data || !data.address) return null;

  const address = data.address;
  const locality =
    address.suburb || address.neighbourhood || address.city_district || address.county || "";
  const city = address.city || address.town || address.village || address.county || "";
  const state = address.state || "";
  const pincode = address.postcode || "";
  const formattedAddress = String(data.display_name || "").trim();

  return {
    formatted_address: formattedAddress,
    locality,
    pincode,
    city,
    state,
  };
}
