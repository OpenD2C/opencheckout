import crypto from "node:crypto";
import prisma from "../db.server";
import { adminGraphql, getOfflineSessionForShop, normalizeShopDomain } from "./shopify-admin.server";
import { getAddressRecordForOrder } from "./customer-addresses.server";
import { checkoutError, checkoutLog } from "../utils/acme-checkout-log";
import { ATTRIBUTION_PARAM_KEYS, META_CHECKOUT_EVENTS } from "../utils/meta-tracking-events.js";

/**
 * Meta pixel + Conversions API (CAPI) for the Acme checkout.
 *
 * - The storefront embed keeps the shopper's ad-click data (UTMs, fbclid, _fbp/_fbc) and hands it
 *   to the checkout popup, which stores it on the CheckoutSession (`attribution`).
 * - Each checkout event is sent server-side to CAPI once (MetaEventLog unique per event_id) and,
 *   optionally, as a browser pixel event on the store page with the same event_id, so Meta merges them.
 * - Purchase is sent from the server when the Shopify order is created, so it counts even when the
 *   shopper pays through a redirect or closes the tab.
 * Nothing here may ever break checkout or order creation: every entry point swallows its errors.
 */

const META_GRAPH_VERSION = /^v\d+\.\d+$/.test(String(process.env.META_GRAPH_VERSION || "").trim())
  ? String(process.env.META_GRAPH_VERSION).trim()
  : "v26.0";

const DEFAULT_TRACKING_SETTINGS = Object.freeze({
  metaEnabled: false,
  metaPixelId: "",
  metaAccessToken: "",
  metaTestEventCode: "",
  eventInitiateCheckout: true,
  eventAddPaymentInfo: true,
  eventPurchase: true,
  eventPrepaidPurchase: false,
  eventCodPurchase: false,
  metaBrowserEvents: true,
  orderAttribution: true,
});

const SESSION_EVENT_NAMES = new Set(["InitiateCheckout", "AddPaymentInfo"]);
const PURCHASE_EVENT_NAMES = ["Purchase", "PrepaidPurchase", "CODPurchase"];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cleanText(value, max) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, max);
}

/* ------------------------------------------------------------------ settings */

/**
 * Settings with defaults. Never throws (a missing table/row means "off").
 * @param {string} shop
 */
export async function getTrackingSettings(shop) {
  const shopDomain = normalizeShopDomain(shop);
  const base = { ...DEFAULT_TRACKING_SETTINGS, shop: shopDomain };
  if (!shopDomain) return base;
  try {
    const row = await prisma.trackingSettings.findUnique({ where: { shop: shopDomain } });
    if (!row) return base;
    const merged = { ...base };
    for (const key of Object.keys(DEFAULT_TRACKING_SETTINGS)) {
      if (row[key] !== null && row[key] !== undefined) merged[key] = row[key];
    }
    merged.updatedAt = row.updatedAt;
    return merged;
  } catch (error) {
    checkoutError("meta-tracking", "settings read failed", error, { shop: shopDomain });
    return base;
  }
}

export function isValidMetaPixelId(value) {
  return /^\d{8,20}$/.test(String(value || "").trim());
}

/** Meta events go out only when switched on with a pixel ID and an access token. */
export function isMetaActive(settings) {
  return Boolean(
    settings?.metaEnabled &&
      isValidMetaPixelId(settings.metaPixelId) &&
      String(settings.metaAccessToken || "").trim().length >= 20,
  );
}

/** What the checkout popup needs to know (no secrets). */
export function publicTrackingConfig(settings) {
  const meta = isMetaActive(settings);
  return { capture: Boolean(meta || settings?.orderAttribution), meta };
}

/**
 * @param {string} shop
 * @param {{
 *   metaEnabled: boolean; metaPixelId: string; metaAccessToken?: string; clearAccessToken?: boolean;
 *   metaTestEventCode: string; metaBrowserEvents: boolean; orderAttribution: boolean;
 *   events: Record<string, boolean>;
 * }} input
 */
export async function saveTrackingSettings(shop, input) {
  const shopDomain = normalizeShopDomain(shop);
  if (!shopDomain) throw new Error("Invalid shop.");

  const data = {
    metaEnabled: Boolean(input.metaEnabled),
    metaPixelId: cleanText(input.metaPixelId, 30).replace(/\D/g, "") || null,
    metaTestEventCode: cleanText(input.metaTestEventCode, 60) || null,
    metaBrowserEvents: Boolean(input.metaBrowserEvents),
    orderAttribution: Boolean(input.orderAttribution),
  };
  for (const event of META_CHECKOUT_EVENTS) {
    data[event.setting] = Boolean(input.events?.[event.setting]);
  }

  const newToken = cleanText(input.metaAccessToken, 1000).replace(/\s+/g, "");
  if (input.clearAccessToken) {
    data.metaAccessToken = null;
  } else if (newToken) {
    data.metaAccessToken = newToken;
  }

  await prisma.trackingSettings.upsert({
    where: { shop: shopDomain },
    create: { shop: shopDomain, ...data },
    update: data,
  });
  return getTrackingSettings(shopDomain);
}

/* --------------------------------------------------------------- attribution */

const FBP_RE = /^fb\.\d\.\d{10,13}\.\d{1,30}$/;
const FBC_RE = /^fb\.\d\.\d{10,13}\.[A-Za-z0-9_\-.]{4,600}$/;

function cleanUrl(value, max) {
  const text = cleanText(value, max);
  return /^https?:\/\//i.test(text) ? text : "";
}

/**
 * Keep only known fields from what the storefront sent.
 * @param {unknown} raw
 */
export function sanitizeAttribution(raw) {
  if (!raw || typeof raw !== "object") return null;
  const input = /** @type {Record<string, any>} */ (raw);
  const out = {};

  const params = {};
  const source = input.params && typeof input.params === "object" ? input.params : {};
  for (const key of ATTRIBUTION_PARAM_KEYS) {
    const value = cleanText(source[key], 300);
    if (value) params[key] = value;
  }
  if (Object.keys(params).length > 0) out.params = params;

  const fbp = cleanText(input.fbp, 80);
  if (FBP_RE.test(fbp)) out.fbp = fbp;
  const fbc = cleanText(input.fbc, 650);
  if (FBC_RE.test(fbc)) out.fbc = fbc;

  const landing = cleanUrl(input.landing_page, 1000);
  if (landing) out.landing_page = landing;
  const referrer = cleanUrl(input.referrer, 500);
  if (referrer) out.referrer = referrer;
  const pageUrl = cleanUrl(input.page_url, 1000);
  if (pageUrl) out.page_url = pageUrl;

  const capturedAt = Number(input.captured_at ?? input.ts);
  if (Number.isFinite(capturedAt) && capturedAt > 1_500_000_000_000) out.captured_at = Math.round(capturedAt);

  if (input.consent === false) out.consent = false;
  else if (input.consent === true) out.consent = true;

  return Object.keys(out).length > 0 ? out : null;
}

/** Last click wins for the ad parameters; cookies and page fill in when missing. */
function mergeAttribution(existing, incoming) {
  if (!existing || typeof existing !== "object") return incoming;
  if (!incoming) return existing;
  const merged = { ...existing };
  const incomingIsNewerClick =
    incoming.params &&
    (!existing.params || Number(incoming.captured_at || 0) > Number(existing.captured_at || 0));
  if (incomingIsNewerClick) {
    merged.params = incoming.params;
    if (incoming.landing_page) merged.landing_page = incoming.landing_page;
    if (incoming.referrer) merged.referrer = incoming.referrer;
    if (incoming.captured_at) merged.captured_at = incoming.captured_at;
  }
  if (incoming.fbp) merged.fbp = incoming.fbp;
  if (incoming.fbc) merged.fbc = incoming.fbc;
  if (incoming.page_url) merged.page_url = incoming.page_url;
  if (incoming.consent === true || incoming.consent === false) merged.consent = incoming.consent;
  return merged;
}

/**
 * @param {string} shop
 * @param {string} checkoutSessionId
 * @param {unknown} rawAttribution
 */
export async function recordSessionAttribution(shop, checkoutSessionId, rawAttribution) {
  const incoming = sanitizeAttribution(rawAttribution);
  const id = String(checkoutSessionId || "").trim();
  if (!incoming || !id) return null;
  const shopDomain = normalizeShopDomain(shop);
  const row = await prisma.checkoutSession.findUnique({
    where: { id },
    select: { shop: true, attribution: true },
  });
  if (!row || row.shop !== shopDomain) return null;
  const merged = mergeAttribution(row.attribution, incoming);
  if (JSON.stringify(merged) !== JSON.stringify(row.attribution ?? null)) {
    await prisma.checkoutSession.update({ where: { id }, data: { attribution: merged } });
  }
  return merged;
}

function slugTag(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/**
 * Order note attributes + tags from a session's ad-click data.
 * @param {unknown} attribution
 */
export function buildOrderAttributionFields(attribution) {
  const result = { customAttributes: [], tags: [] };
  if (!attribution || typeof attribution !== "object") return result;
  const a = /** @type {Record<string, any>} */ (attribution);
  const params = a.params && typeof a.params === "object" ? a.params : {};
  for (const key of ATTRIBUTION_PARAM_KEYS) {
    const value = cleanText(params[key], 255);
    if (value) result.customAttributes.push({ key, value });
  }
  const landing = cleanText(a.landing_page, 500);
  if (landing) result.customAttributes.push({ key: "landing_page", value: landing });
  const referrer = cleanText(a.referrer, 300);
  if (referrer) result.customAttributes.push({ key: "referrer", value: referrer });

  const source = slugTag(params.utm_source);
  if (source) result.tags.push(`utm:${source}`);
  if (params.fbclid) result.tags.push("ad-click:meta");
  if (params.gclid) result.tags.push("ad-click:google");
  return result;
}

/**
 * Never throws. Empty when the setting is off or the session has no ad-click data.
 * @param {string} shop
 * @param {string | undefined | null} checkoutSessionId
 */
export async function getOrderAttributionFields(shop, checkoutSessionId) {
  const empty = { customAttributes: [], tags: [] };
  const id = String(checkoutSessionId || "").trim();
  if (!id) return empty;
  try {
    const shopDomain = normalizeShopDomain(shop);
    const settings = await getTrackingSettings(shopDomain);
    if (!settings.orderAttribution) return empty;
    const row = await prisma.checkoutSession.findUnique({
      where: { id },
      select: { shop: true, attribution: true },
    });
    if (!row || row.shop !== shopDomain) return empty;
    return buildOrderAttributionFields(row.attribution);
  } catch (error) {
    checkoutError("meta-tracking", "order attribution lookup failed", error, { checkoutSessionId: id });
    return empty;
  }
}

/* -------------------------------------------------------------- user data */

function sha256(value) {
  return crypto.createHash("sha256").update(String(value), "utf8").digest("hex");
}

function normalizeEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : "";
}

/** Digits with country code, e.g. 919876543210. */
function normalizePhone(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return digits.length >= 11 && digits.length <= 15 ? digits : "";
}

function normalizeLetters(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}]/gu, "");
}

function splitName(fullName) {
  const parts = String(fullName || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return { first: "", last: "" };
  if (parts.length === 1) return { first: parts[0], last: "" };
  return { first: parts[0], last: parts[parts.length - 1] };
}

function isIpAddress(value) {
  const ip = String(value || "").trim();
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(ip) || (/^[0-9a-f:]+$/i.test(ip) && ip.includes(":"));
}

/**
 * @param {{
 *   session?: Record<string, any> | null;
 *   attribution?: Record<string, any> | null;
 *   contact?: { phone?: string; email?: string; name?: string } | null;
 *   address?: Record<string, any> | null;
 *   clientIp?: string; userAgent?: string;
 * }} params
 */
function buildUserData({ session, attribution, contact, address, clientIp, userAgent }) {
  const userData = {};
  const phone = normalizePhone(contact?.phone || session?.phoneE164 || address?.phone);
  if (phone) userData.ph = [sha256(phone)];
  const email = normalizeEmail(contact?.email || address?.email || session?.customer?.email);
  if (email) userData.em = [sha256(email)];

  const fromAddress = splitName(address?.fullName);
  const fromContact = splitName(contact?.name);
  const first = normalizeLetters(
    session?.customer?.firstName || fromContact.first || fromAddress.first,
  );
  const last = normalizeLetters(session?.customer?.lastName || fromContact.last || fromAddress.last);
  if (first) userData.fn = [sha256(first)];
  if (last) userData.ln = [sha256(last)];

  if (address) {
    const city = normalizeLetters(address.city);
    if (city) userData.ct = [sha256(city)];
    const state = normalizeLetters(address.state);
    if (state) userData.st = [sha256(state)];
    const zip = String(address.pincode || "").replace(/\s|-/g, "").toLowerCase();
    if (zip) userData.zp = [sha256(zip)];
  }
  const country = String(address?.countryCode || "IN").trim().toLowerCase();
  if (/^[a-z]{2}$/.test(country)) userData.country = [sha256(country)];

  const externalId = String(session?.customerId || session?.browserToken || "").trim();
  if (externalId) userData.external_id = [sha256(externalId)];

  const ip = String(clientIp || session?.ipAddress || "").trim();
  if (isIpAddress(ip)) userData.client_ip_address = ip;
  const ua = String(userAgent || session?.userAgent || "").trim();
  if (ua) userData.client_user_agent = ua.slice(0, 500);
  if (attribution?.fbp) userData.fbp = attribution.fbp;
  if (attribution?.fbc) userData.fbc = attribution.fbc;
  return userData;
}

/* ------------------------------------------------------------- custom data */

const VARIANT_PRODUCTS_QUERY = `#graphql
  query AcmeVariantProducts($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on ProductVariant {
        id
        sku
        product {
          id
        }
      }
    }
  }
`;

const variantProductCache = new Map();
const VARIANT_CACHE_TTL_MS = 12 * 60 * 60 * 1000;

function numericId(value) {
  return String(value ?? "").replace(/\D/g, "");
}

/**
 * variantId → { productId, sku } via the Admin API (cached). Missing entries fall back to the
 * variant ID in the caller.
 * @param {string} shop
 * @param {string[]} variantIds
 */
async function lookupVariantProducts(shop, variantIds) {
  const result = new Map();
  const missing = [];
  for (const variantId of new Set(variantIds.map(numericId).filter(Boolean))) {
    const cached = variantProductCache.get(`${shop}:${variantId}`);
    if (cached && Date.now() - cached.at < VARIANT_CACHE_TTL_MS) result.set(variantId, cached);
    else missing.push(variantId);
  }
  if (missing.length === 0) return result;
  try {
    const session = await getOfflineSessionForShop(shop);
    if (!session?.accessToken) return result;
    const data = await adminGraphql({
      shop: session.shop,
      accessToken: session.accessToken,
      query: VARIANT_PRODUCTS_QUERY,
      variables: { ids: missing.slice(0, 100).map((id) => `gid://shopify/ProductVariant/${id}`) },
    });
    for (const node of data?.nodes || []) {
      const variantId = numericId(node?.id);
      const productId = numericId(node?.product?.id);
      if (!variantId || !productId) continue;
      const entry = { productId, sku: String(node.sku || ""), at: Date.now() };
      variantProductCache.set(`${shop}:${variantId}`, entry);
      result.set(variantId, entry);
    }
  } catch (error) {
    checkoutError("meta-tracking", "variant → product lookup failed", error, { shop });
  }
  return result;
}

/**
 * Same content IDs as Shopify's Meta app (numeric product IDs, content_type product_group),
 * so checkout events line up with the catalog and the storefront's AddToCart.
 */
async function buildCustomData({ shop, lineItems, valueMinor, currency }) {
  const lines = (Array.isArray(lineItems) ? lineItems : []).filter(
    (line) => Math.round(Number(line?.quantity) || 0) > 0,
  );
  const products = await lookupVariantProducts(
    shop,
    lines.map((line) => String(line.variantId || "")),
  );
  const contents = [];
  let numItems = 0;
  for (const line of lines) {
    const variantId = numericId(line.variantId);
    const quantity = Math.max(1, Math.round(Number(line.quantity) || 1));
    numItems += quantity;
    const id = products.get(variantId)?.productId || variantId;
    if (!id) continue;
    const content = { id, quantity };
    const unitPriceMinor = Math.round(Number(line.unitPriceMinor) || 0);
    if (unitPriceMinor > 0) content.item_price = Math.round(unitPriceMinor) / 100;
    contents.push(content);
  }
  return {
    currency: String(currency || "INR").toUpperCase(),
    value: Math.round(Math.max(0, Number(valueMinor) || 0)) / 100,
    content_type: "product_group",
    content_ids: [...new Set(contents.map((c) => c.id))],
    contents,
    num_items: numItems,
  };
}

function resolveEventSourceUrl(attribution, shop) {
  return (
    cleanUrl(attribution?.page_url, 1000) ||
    cleanUrl(attribution?.landing_page, 1000) ||
    `https://${shop}`
  );
}

/* --------------------------------------------------------------- sending */

async function claimEventRow(data) {
  try {
    return await prisma.metaEventLog.create({ data });
  } catch (error) {
    if (error?.code === "P2002") return null; // already sent for this event_id
    throw error;
  }
}

async function postEventsToMeta(settings, events) {
  const body = { data: events, access_token: settings.metaAccessToken };
  if (settings.metaTestEventCode) body.test_event_code = settings.metaTestEventCode;
  const url = `https://graph.facebook.com/${META_GRAPH_VERSION}/${settings.metaPixelId}/events`;
  let last = { status: 0, text: "" };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      last = { status: response.status, text: await response.text() };
      if (response.ok) break;
      if (response.status < 500 && response.status !== 429) break; // our mistake: retrying won't help
    } catch (error) {
      last = { status: 0, text: error instanceof Error ? error.message : String(error) };
    } finally {
      clearTimeout(timer);
    }
    await sleep(1500 * (attempt + 1));
  }
  return { ok: last.status >= 200 && last.status < 300, ...last };
}

/** Send one logged event and record Meta's answer. Never throws. */
async function deliverLoggedEvent(settings, logId, event) {
  try {
    const result = await postEventsToMeta(settings, [event]);
    await prisma.metaEventLog
      .update({
        where: { id: logId },
        data: {
          status: result.ok ? "sent" : "failed",
          httpStatus: result.status || null,
          response: cleanText(result.text, 1000),
        },
      })
      .catch(() => null);
    if (result.ok) {
      checkoutLog("meta-tracking", "event sent", { event: event.event_name, eventId: event.event_id });
    } else {
      checkoutError("meta-tracking", "event rejected", cleanText(result.text, 300), {
        event: event.event_name,
        eventId: event.event_id,
        status: result.status,
      });
    }
  } catch (error) {
    checkoutError("meta-tracking", "event delivery crashed", error, { eventId: event?.event_id });
  }
}

function eventSettingFor(name) {
  return META_CHECKOUT_EVENTS.find((event) => event.name === name) || null;
}

/**
 * InitiateCheckout / AddPaymentInfo for a checkout session. Saves the ad-click data the popup
 * passed along, sends the server event once, and returns the browser copy (first call only).
 *
 * @param {{
 *   shop: string; checkoutSessionId: string; eventName: string;
 *   attribution?: unknown; addressId?: string; paymentMethod?: string;
 *   clientIp?: string; userAgent?: string;
 * }} params
 * @returns {Promise<{ browserEvents: Array<Record<string, unknown>> }>}
 */
export async function trackCheckoutSessionEvent(params) {
  const result = { browserEvents: [] };
  try {
    const shopDomain = normalizeShopDomain(params.shop);
    const sessionId = String(params.checkoutSessionId || "").trim();
    if (!shopDomain || !sessionId) return result;
    const settings = await getTrackingSettings(shopDomain);
    const config = publicTrackingConfig(settings);
    if (!config.capture) return result;

    if (params.attribution) {
      await recordSessionAttribution(shopDomain, sessionId, params.attribution).catch((error) =>
        checkoutError("meta-tracking", "attribution save failed", error, { sessionId }),
      );
    }

    const eventName = String(params.eventName || "");
    const definition = eventSettingFor(eventName);
    if (!config.meta || !SESSION_EVENT_NAMES.has(eventName) || !definition) return result;
    if (!settings[definition.setting]) return result;

    const session = await prisma.checkoutSession.findUnique({
      where: { id: sessionId },
      include: { lineItems: true, customer: true },
    });
    if (!session || session.shop !== shopDomain) return result;
    const attribution = session.attribution && typeof session.attribution === "object" ? session.attribution : null;
    if (attribution?.consent === false) return result;

    let address = null;
    if (eventName === "AddPaymentInfo" && params.addressId && session.phoneE164) {
      address = await getAddressRecordForOrder({
        shop: shopDomain,
        phoneE164: session.phoneE164,
        addressId: String(params.addressId),
      }).catch(() => null);
    }

    const eventId = `${session.id}_${eventName}`;
    const customData = await buildCustomData({
      shop: shopDomain,
      lineItems: session.lineItems,
      valueMinor: session.totalMinor,
      currency: session.currency,
    });
    if (params.paymentMethod) customData.payment_method = cleanText(params.paymentMethod, 40);
    const event = {
      event_name: eventName,
      event_time: Math.floor(Date.now() / 1000),
      event_id: eventId,
      action_source: "website",
      event_source_url: resolveEventSourceUrl(attribution, shopDomain),
      user_data: buildUserData({
        session,
        attribution,
        address,
        clientIp: params.clientIp,
        userAgent: params.userAgent,
      }),
      custom_data: customData,
    };
    const browserPayload = settings.metaBrowserEvents
      ? { pixelId: settings.metaPixelId, name: eventName, eventId, data: customData, custom: false }
      : null;

    const row = await claimEventRow({
      shop: shopDomain,
      eventName,
      eventId,
      checkoutSessionId: session.id,
      valueMinor: session.totalMinor,
      test: Boolean(settings.metaTestEventCode),
      browserPayload: browserPayload ?? undefined,
      browserFired: Boolean(browserPayload),
    });
    if (!row) return result; // already sent for this session

    void deliverLoggedEvent(settings, row.id, event);
    if (browserPayload) result.browserEvents.push(browserPayload);
    return result;
  } catch (error) {
    checkoutError("meta-tracking", "session event failed", error, {
      eventName: params?.eventName,
      checkoutSessionId: params?.checkoutSessionId,
    });
    return result;
  }
}

/**
 * Purchase (+ optional PrepaidPurchase / CODPurchase) when a Shopify order is created.
 * Logs the rows before returning (so the popup can fire the browser copy), sends in the background.
 * Never throws.
 *
 * @param {{
 *   shop: string; checkoutSessionId?: string | null; orderId: string; orderName?: string;
 *   amountMinor: number; currency?: string;
 *   lineItems: Array<{ variantId: string | number; quantity: number; unitPriceMinor?: number }>;
 *   contact?: { phone?: string; email?: string; name?: string };
 *   address?: Record<string, any> | null;
 *   paymentKind: "prepaid" | "cod" | "partial_cod";
 * }} params
 */
export async function trackOrderPurchase(params) {
  try {
    const shopDomain = normalizeShopDomain(params.shop);
    if (!shopDomain) return;
    const settings = await getTrackingSettings(shopDomain);
    if (!isMetaActive(settings)) return;

    const sessionId = String(params.checkoutSessionId || "").trim();
    const session = sessionId
      ? await prisma.checkoutSession.findUnique({ where: { id: sessionId }, include: { customer: true } })
      : null;
    if (session && session.shop !== shopDomain) return;
    const attribution = session?.attribution && typeof session.attribution === "object" ? session.attribution : null;
    if (attribution?.consent === false) return;

    const names = [];
    if (settings.eventPurchase) names.push({ name: "Purchase", custom: false });
    if (params.paymentKind === "prepaid" && settings.eventPrepaidPurchase) {
      names.push({ name: "PrepaidPurchase", custom: true });
    }
    if ((params.paymentKind === "cod" || params.paymentKind === "partial_cod") && settings.eventCodPurchase) {
      names.push({ name: "CODPurchase", custom: true });
    }
    if (names.length === 0) return;

    const baseId = session?.id || `order_${numericId(params.orderId)}`;
    const customData = await buildCustomData({
      shop: shopDomain,
      lineItems: params.lineItems,
      valueMinor: params.amountMinor,
      currency: params.currency,
    });
    if (params.orderName) customData.order_id = cleanText(params.orderName, 40);
    customData.payment_type = params.paymentKind;
    const userData = buildUserData({
      session,
      attribution,
      contact: params.contact,
      address: params.address,
    });
    const eventTime = Math.floor(Date.now() / 1000);
    const eventSourceUrl = resolveEventSourceUrl(attribution, shopDomain);

    for (const entry of names) {
      const eventId = `${baseId}_${entry.name}`;
      const event = {
        event_name: entry.name,
        event_time: eventTime,
        event_id: eventId,
        action_source: "website",
        event_source_url: eventSourceUrl,
        user_data: userData,
        custom_data: customData,
      };
      const browserPayload =
        settings.metaBrowserEvents && session
          ? { pixelId: settings.metaPixelId, name: entry.name, eventId, data: customData, custom: entry.custom }
          : null;
      const row = await claimEventRow({
        shop: shopDomain,
        eventName: entry.name,
        eventId,
        checkoutSessionId: session?.id || null,
        orderName: params.orderName ? cleanText(params.orderName, 40) : null,
        valueMinor: Math.round(Number(params.amountMinor) || 0),
        test: Boolean(settings.metaTestEventCode),
        browserPayload: browserPayload ?? undefined,
        browserFired: false,
      });
      if (row) void deliverLoggedEvent(settings, row.id, event);
    }
  } catch (error) {
    checkoutError("meta-tracking", "purchase tracking failed", error, {
      orderName: params?.orderName,
      checkoutSessionId: params?.checkoutSessionId,
    });
  }
}

/**
 * Browser copies of this session's purchase events that the store page hasn't fired yet.
 * @param {string} shop
 * @param {string} checkoutSessionId
 */
export async function takeBrowserPurchaseEvents(shop, checkoutSessionId) {
  try {
    const shopDomain = normalizeShopDomain(shop);
    const sessionId = String(checkoutSessionId || "").trim();
    if (!shopDomain || !sessionId) return [];
    const rows = await prisma.metaEventLog.findMany({
      where: {
        shop: shopDomain,
        checkoutSessionId: sessionId,
        eventName: { in: PURCHASE_EVENT_NAMES },
        browserFired: false,
      },
    });
    const events = [];
    for (const row of rows) {
      if (!row.browserPayload) continue;
      const claimed = await prisma.metaEventLog.updateMany({
        where: { id: row.id, browserFired: false },
        data: { browserFired: true },
      });
      if (claimed.count === 1) events.push(row.browserPayload);
    }
    return events;
  } catch (error) {
    checkoutError("meta-tracking", "browser purchase lookup failed", error, { checkoutSessionId });
    return [];
  }
}

/* ------------------------------------------------------------- admin page */

/**
 * "Send test event" on the Tracking page. Uses the admin's own IP / browser as the match data.
 * @param {string} shop
 * @param {{ clientIp?: string; userAgent?: string }} requestInfo
 */
export async function sendMetaTestEvent(shop, requestInfo = {}) {
  const shopDomain = normalizeShopDomain(shop);
  const settings = await getTrackingSettings(shopDomain);
  if (!isValidMetaPixelId(settings.metaPixelId) || !settings.metaAccessToken) {
    return { ok: false, message: "Save a Pixel ID and an access token first." };
  }
  const eventId = `test_${Date.now()}`;
  const userData = {};
  if (isIpAddress(requestInfo.clientIp)) userData.client_ip_address = String(requestInfo.clientIp);
  if (requestInfo.userAgent) userData.client_user_agent = String(requestInfo.userAgent).slice(0, 500);
  userData.external_id = [sha256(`acme-test-${shopDomain}`)];
  const event = {
    event_name: "AcmeTest",
    event_time: Math.floor(Date.now() / 1000),
    event_id: eventId,
    action_source: "website",
    event_source_url: `https://${shopDomain}`,
    user_data: userData,
    custom_data: { source: "acme-tracking-page" },
  };
  const result = await postEventsToMeta(settings, [event]);
  await prisma.metaEventLog
    .create({
      data: {
        shop: shopDomain,
        eventName: "AcmeTest",
        eventId,
        status: result.ok ? "sent" : "failed",
        test: Boolean(settings.metaTestEventCode),
        httpStatus: result.status || null,
        response: cleanText(result.text, 1000),
      },
    })
    .catch(() => null);
  let message = cleanText(result.text, 300);
  try {
    const parsed = JSON.parse(result.text);
    if (result.ok) {
      message = `Meta received ${parsed.events_received ?? "?"} event(s).`;
    } else if (parsed?.error?.message) {
      message = cleanText(parsed.error.error_user_msg || parsed.error.message, 300);
    }
  } catch {
    // keep raw text
  }
  return { ok: result.ok, message, status: result.status };
}

/** @param {string} shop */
export async function listRecentMetaEvents(shop, limit = 30) {
  try {
    return await prisma.metaEventLog.findMany({
      where: { shop: normalizeShopDomain(shop) },
      orderBy: { createdAt: "desc" },
      take: Math.min(100, Math.max(1, limit)),
      select: {
        createdAt: true,
        eventName: true,
        eventId: true,
        checkoutSessionId: true,
        orderName: true,
        valueMinor: true,
        status: true,
        test: true,
        httpStatus: true,
        response: true,
        browserFired: true,
      },
    });
  } catch (error) {
    checkoutError("meta-tracking", "event list failed", error, { shop });
    return [];
  }
}
