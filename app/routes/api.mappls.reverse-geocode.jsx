import { getMapplsRestLicenceKey } from "../services/mappls-auth.server.js";
import { fetchNominatimReverseGeocodeRow } from "../services/reverse-geocode-fallback.server.js";

/**
 * Proxy Mappls reverse geocode for the checkout address picker.
 *
 * Resilience layer (in-memory, per server process):
 * - Cache: repeated lookups for (roughly) the same pin skip the network call entirely.
 * - Circuit breaker: once Mappls reports its daily quota is exhausted (or otherwise
 *   fails), we stop calling it for the rest of the day and transparently fall back to
 *   OpenStreetMap Nominatim (free, no key). The response shape is normalized so the
 *   checkout UI (map + pin + "Confirm location") behaves identically either way.
 */

const CACHE_TTL_MS = 10 * 60 * 1000;
/** Round to ~11m precision so nearby pin nudges reuse the same cache entry. */
const CACHE_PRECISION = 4;

/** @type {Map<string, { row: Record<string, unknown>; expiresAt: number }>} */
const reverseGeocodeCache = new Map();

/** Timestamp (ms) until which Mappls is assumed exhausted/unavailable; 0 = not tripped. */
let mapplsCircuitOpenUntil = 0;

function cacheKey(lat, lng) {
  return `${Number(lat).toFixed(CACHE_PRECISION)},${Number(lng).toFixed(CACHE_PRECISION)}`;
}

function readCache(lat, lng) {
  const key = cacheKey(lat, lng);
  const entry = reverseGeocodeCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    reverseGeocodeCache.delete(key);
    return null;
  }
  return entry.row;
}

function writeCache(lat, lng, row) {
  reverseGeocodeCache.set(cacheKey(lat, lng), { row, expiresAt: Date.now() + CACHE_TTL_MS });
  // Simple cap so this never grows unbounded on a long-running process.
  if (reverseGeocodeCache.size > 2000) {
    const oldestKey = reverseGeocodeCache.keys().next().value;
    if (oldestKey) reverseGeocodeCache.delete(oldestKey);
  }
}

/** Next IST (UTC+5:30) midnight, as a UTC epoch ms — Mappls limits reset daily. */
function nextIstMidnightUtcMs() {
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const nowIst = Date.now() + IST_OFFSET_MS;
  const istDate = new Date(nowIst);
  const nextIstMidnight = new Date(
    Date.UTC(istDate.getUTCFullYear(), istDate.getUTCMonth(), istDate.getUTCDate() + 1, 0, 0, 0),
  );
  return nextIstMidnight.getTime() - IST_OFFSET_MS;
}

function isMapplsQuotaError(status, data) {
  if (status === 403) return true;
  const message = String(data?.error || data?.error_description || "").toLowerCase();
  return message.includes("limit") || message.includes("quota") || message.includes("exhaust");
}

function tripMapplsCircuit(reason) {
  const until = Math.min(nextIstMidnightUtcMs(), Date.now() + 12 * 60 * 60 * 1000);
  mapplsCircuitOpenUntil = until;
  console.error("[Acme/Checkout] [mappls-reverse-geocode] circuit OPEN — falling back to OSM", {
    reason,
    resumeAt: new Date(until).toISOString(),
  });
}

function isMapplsCircuitOpen() {
  return Date.now() < mapplsCircuitOpenUntil;
}

async function callMappls(lat, lng) {
  const licenceKey = getMapplsRestLicenceKey();
  const revUrl = `https://apis.mappls.com/advancedmaps/v1/${encodeURIComponent(licenceKey)}/rev_geocode?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`;

  const res = await fetch(revUrl, { headers: { Accept: "application/json" } });
  const data = await res.json().catch(() => ({}));
  console.log("[Acme/Checkout] [mappls-reverse-geocode] mappls response", {
    ok: res.ok,
    status: res.status,
    responseCode: data?.responseCode,
    hasResults: Array.isArray(data?.results) ? data.results.length : 0,
  });

  if (!res.ok || Number(data?.responseCode) !== 200) {
    if (isMapplsQuotaError(res.status, data)) {
      tripMapplsCircuit(data?.error || data?.error_description || `HTTP ${res.status}`);
    }
    return { ok: false, status: res.status, data };
  }

  const row = Array.isArray(data?.results) ? data.results[0] : null;
  return { ok: true, row };
}

async function callFallback(lat, lng) {
  const row = await fetchNominatimReverseGeocodeRow(lat, lng);
  return row ? { ok: true, row } : { ok: false };
}

export async function loader({ request }) {
  const url = new URL(request.url);
  const lat = url.searchParams.get("lat");
  const lng = url.searchParams.get("lng");

  if (!lat || !lng) {
    return Response.json({ error: "lat and lng are required" }, { status: 400 });
  }

  const cached = readCache(lat, lng);
  if (cached) {
    return Response.json({ results: [cached], source: "cache" });
  }

  // Circuit already open from an earlier quota hit today — go straight to fallback.
  if (isMapplsCircuitOpen()) {
    const fallback = await callFallback(lat, lng);
    if (fallback.ok) {
      writeCache(lat, lng, fallback.row);
      return Response.json({ results: [fallback.row], source: "fallback_osm" });
    }
    return Response.json({ error: "Reverse geocode unavailable" }, { status: 502 });
  }

  let mapplsResult;
  try {
    mapplsResult = await callMappls(lat, lng);
  } catch (error) {
    console.error("[Acme/Checkout] [mappls-reverse-geocode] mappls fetch failed:", error);
    mapplsResult = { ok: false, error };
  }

  if (mapplsResult.ok) {
    writeCache(lat, lng, mapplsResult.row);
    return Response.json({ results: [mapplsResult.row], source: "mappls" });
  }

  // Mappls failed (quota, key issue, or transient error) — fall back transparently.
  const fallback = await callFallback(lat, lng);
  if (fallback.ok) {
    writeCache(lat, lng, fallback.row);
    return Response.json({
      results: [fallback.row],
      source: "fallback_osm",
      mapplsStatus: mapplsResult.status,
    });
  }

  return Response.json(
    {
      error: mapplsResult.data?.error || mapplsResult.data?.error_description || "Reverse geocode failed",
      mapplsStatus: mapplsResult.status,
      responseCode: mapplsResult.data?.responseCode,
    },
    { status: mapplsResult.status || 502 },
  );
}
