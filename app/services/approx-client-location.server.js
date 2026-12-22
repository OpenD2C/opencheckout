import { getClientIpFromRequest } from "./device-from-request.server.js";

/**
 * Best-effort approximate location from client IP (no MapMyIndia).
 * Returns null on private IPs / lookup failure.
 *
 * @param {Request} request
 * @returns {Promise<{
 *   source: "ip";
 *   ip: string;
 *   city: string;
 *   region: string;
 *   country: string;
 *   lat: number | null;
 *   lng: number | null;
 *   label: string;
 * } | null>}
 */
export async function resolveApproxClientLocationFromRequest(request) {
  const ip = String(getClientIpFromRequest(request) || "").trim();
  if (!ip || ip === "127.0.0.1" || ip === "::1" || ip.startsWith("10.") || ip.startsWith("192.168.")) {
    return null;
  }

  try {
    const url = `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,message,city,regionName,country,lat,lon`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(3500),
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data || data.status !== "success") return null;

    const city = String(data.city || "").trim();
    const region = String(data.regionName || "").trim();
    const country = String(data.country || "").trim();
    const lat = Number.isFinite(Number(data.lat)) ? Number(data.lat) : null;
    const lng = Number.isFinite(Number(data.lon)) ? Number(data.lon) : null;
    const label = [city, region, country].filter(Boolean).join(", ");
    if (!label) return null;

    return {
      source: "ip",
      ip,
      city,
      region,
      country,
      lat,
      lng,
      label,
    };
  } catch {
    return null;
  }
}
