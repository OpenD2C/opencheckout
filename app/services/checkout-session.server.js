import prisma from "../db.server";
import { normalizeShopDomain } from "./shopify-admin.server";
import { getClientIpFromRequest, parseDeviceFromUserAgent } from "./device-from-request.server";
import { checkoutLog, checkoutError } from "../utils/acme-checkout-log";
import { fetchLiveVariantPricesMinor, numericVariantId } from "./checkout-live-prices.server";
import {
  computeLastTimeOfferDiscountedMinor,
  parseLastTimeOfferPreference,
} from "../utils/checkout-last-time-offer.js";
import {
  STORE_COUPON_EXPIRY_GRACE_MS,
  computeStoreCouponDiscountMinor,
  findStoreCoupon,
  isStoreCouponExpired,
} from "../utils/checkout-store-coupons.js";

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

async function touchCheckoutSessionExpiry(sessionId) {
  const id = String(sessionId || "").trim();
  if (!id) return;
  await prisma.checkoutSession.update({
    where: { id },
    data: { expiresAt: new Date(Date.now() + SESSION_TTL_MS) },
  });
}

/**
 * @param {string} id
 */
export function normalizeVariantId(id) {
  const raw = String(id ?? "").trim();
  const digits = raw.replace(/\D/g, "");
  return digits || raw;
}

/**
 * @param {import("@prisma/client").CheckoutSession & { lineItems: import("@prisma/client").CheckoutLineItem[]; coupons?: import("@prisma/client").CheckoutSessionCoupon[] }} session
 */
export function formatCheckoutSessionForApi(session) {
  const coupons = session.coupons || [];
  return {
    id: session.id,
    shop: session.shop,
    status: session.status,
    currency: session.currency,
    subtotalMinor: session.subtotalMinor,
    discountMinor: session.discountMinor,
    totalMinor: session.totalMinor,
    itemCount: session.itemCount,
    phoneE164: session.phoneE164,
    customerId: session.customerId,
    shopifyCartFingerprint: session.shopifyCartFingerprint || null,
    lineItems: (session.lineItems || [])
      .filter((line) => line.quantity > 0)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((line) => ({
        variantId: line.variantId,
        shopifyVariantGid: line.shopifyVariantGid,
        quantity: line.quantity,
        unitPriceMinor: line.unitPriceMinor,
        lineTotalMinor: line.lineTotalMinor,
        title: line.title,
        variantTitle: line.variantTitle,
        sku: line.sku,
        imageUrl: line.imageUrl,
      })),
    coupons: coupons.map((c) => ({
      code: c.code,
      title: c.title,
      discountType: c.discountType,
      discountMinor: c.discountMinor,
      discountPercent: c.discountPercent,
    })),
  };
}

/**
 * @param {string} sessionId
 */
export async function getCheckoutSessionById(sessionId) {
  const id = String(sessionId || "").trim();
  if (!id) return null;

  return prisma.checkoutSession.findUnique({
    where: { id },
    include: {
      lineItems: { orderBy: { sortOrder: "asc" } },
      coupons: true,
    },
  });
}

/**
 * @param {string} sessionId
 */
export async function recalculateCheckoutSessionTotals(sessionId) {
  const lines = await prisma.checkoutLineItem.findMany({
    where: { checkoutSessionId: sessionId },
  });

  const activeLines = lines.filter((line) => line.quantity > 0);
  const subtotalMinor = activeLines.reduce((sum, line) => sum + line.lineTotalMinor, 0);
  const itemCount = activeLines.reduce((sum, line) => sum + line.quantity, 0);

  const storedCoupons = await prisma.checkoutSessionCoupon.findMany({
    where: { checkoutSessionId: sessionId },
  });

  // Percentage coupons follow the cart; store coupons drop off below their minimum or once expired.
  const coupons = [];
  if (storedCoupons.length > 0) {
    const owner = await prisma.checkoutSession.findUnique({
      where: { id: sessionId },
      select: { shop: true },
    });
    for (const coupon of storedCoupons) {
      const storeCoupon = findStoreCoupon(owner?.shop, coupon.code, { includeExpired: true });
      if (
        storeCoupon &&
        (subtotalMinor < storeCoupon.minSubtotalMinor ||
          isStoreCouponExpired(storeCoupon, Date.now(), STORE_COUPON_EXPIRY_GRACE_MS))
      ) {
        await prisma.checkoutSessionCoupon.delete({ where: { id: coupon.id } });
        continue;
      }
      if (coupon.discountType === "percentage" && Number(coupon.discountPercent) > 0) {
        const nextMinor = storeCoupon
          ? computeStoreCouponDiscountMinor(storeCoupon, subtotalMinor)
          : Math.min(subtotalMinor, Math.round((subtotalMinor * Number(coupon.discountPercent)) / 100));
        if (nextMinor !== coupon.discountMinor) {
          await prisma.checkoutSessionCoupon.update({
            where: { id: coupon.id },
            data: { discountMinor: nextMinor },
          });
          coupon.discountMinor = nextMinor;
        }
      }
      coupons.push(coupon);
    }
  }
  const discountMinor = coupons.reduce((sum, c) => sum + Math.max(0, c.discountMinor), 0);
  const totalMinor = Math.max(0, subtotalMinor - discountMinor);

  await prisma.checkoutSession.update({
    where: { id: sessionId },
    data: { subtotalMinor, itemCount, discountMinor, totalMinor },
  });

  return { subtotalMinor, itemCount, discountMinor, totalMinor };
}

async function getLastTimeOfferForShop(shop) {
  const shopDomain = normalizeShopDomain(shop);
  if (!shopDomain) return null;
  const rows = await prisma.$queryRaw`
    SELECT "checkoutLastTimeOfferJson"
    FROM "Session"
    WHERE "shop" = ${shopDomain} AND "isOnline" = false
    LIMIT 1
  `;
  const row = Array.isArray(rows) ? rows[0] : null;
  return parseLastTimeOfferPreference(row?.checkoutLastTimeOfferJson);
}

function liveUnitPriceForLine(line, prices, lastTimeOffer) {
  const vid = numericVariantId(line.variantId);
  const live = vid ? prices.get(vid) : null;
  if (!live?.unitPriceMinor) return null;

  const offerVid = numericVariantId(lastTimeOffer?.variantNumericId || lastTimeOffer?.variantId);
  if (offerVid && offerVid === vid && Number(lastTimeOffer?.discountPercent) > 0) {
    return computeLastTimeOfferDiscountedMinor(live.unitPriceMinor, lastTimeOffer.discountPercent);
  }
  return live.unitPriceMinor;
}

/** Promise → { ok, value | error } so an early rejection is never unhandled. */
function settle(promise) {
  return promise.then(
    (value) => ({ ok: true, value }),
    (error) => ({ ok: false, error }),
  );
}

async function unwrapSettled(settled) {
  const result = await settled;
  if (!result.ok) throw result.error;
  return result.value;
}

/**
 * Overwrite checkout session line prices with live Shopify catalog prices.
 * Cart.js / old sessions keep a snapshot; this is what we actually charge.
 *
 * @param {string} sessionId
 */
export async function applyLivePricesToCheckoutSession(sessionId, prefetched = null) {
  const session = await getCheckoutSessionById(sessionId);
  if (!session || session.status !== "active") return session;

  const activeLines = (session.lineItems || []).filter((line) => line.quantity > 0);
  if (activeLines.length === 0) return session;

  // `prefetched` lets createCheckoutSession start the Shopify price call alongside its DB inserts.
  const prices = prefetched
    ? await unwrapSettled(prefetched.prices)
    : await fetchLiveVariantPricesMinor(
        session.shop,
        activeLines.map((line) => line.variantId),
      );
  if (!prices.size) return session;

  const lastTimeOffer = prefetched
    ? await unwrapSettled(prefetched.lastTimeOffer)
    : await getLastTimeOfferForShop(session.shop);
  let changed = 0;

  for (const line of activeLines) {
    const nextUnit = liveUnitPriceForLine(line, prices, lastTimeOffer);
    if (nextUnit == null || nextUnit === line.unitPriceMinor) continue;
    const live = prices.get(numericVariantId(line.variantId));
    await prisma.checkoutLineItem.update({
      where: { id: line.id },
      data: {
        unitPriceMinor: nextUnit,
        lineTotalMinor: nextUnit * line.quantity,
        ...(live?.gid && !line.shopifyVariantGid ? { shopifyVariantGid: live.gid } : {}),
      },
    });
    changed += 1;
  }

  if (changed > 0) {
    await recalculateCheckoutSessionTotals(session.id);
    checkoutLog("checkout-session", "live prices applied", {
      sessionId: session.id,
      shop: session.shop,
      changed,
    });
  }

  return getCheckoutSessionById(session.id);
}

/**
 * @param {{
 *   shop: string;
 *   currency?: string;
 *   items: Array<{
 *     variantId: string;
 *     quantity?: number;
 *     title?: string;
 *     variantTitle?: string;
 *     sku?: string;
 *     imageUrl?: string;
 *     unitPriceMinor?: number;
 *     shopifyVariantGid?: string;
 *   }>;
 *   browserToken?: string;
 *   shopifyCartFingerprint?: string;
 *   request: Request;
 * }} params
 */
export async function createCheckoutSession({
  shop,
  currency = "INR",
  items,
  browserToken,
  shopifyCartFingerprint,
  request,
}) {
  const shopDomain = normalizeShopDomain(shop);
  if (!shopDomain) {
    throw new Error("Missing shop.");
  }

  const seedItems = Array.isArray(items) ? items : [];
  if (seedItems.length === 0) {
    throw new Error("Cart is empty.");
  }

  const ua = request.headers.get("user-agent") || "";
  const device = parseDeviceFromUserAgent(ua);
  const ipAddress = getClientIpFromRequest(request);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  // Start the Shopify live-price call now; it runs while the session rows are inserted.
  const prefetchVariantIds = seedItems
    .filter((item) => Math.max(0, Math.round(Number(item.quantity) || 0)) > 0)
    .map((item) => normalizeVariantId(item.variantId))
    .filter(Boolean);
  const prefetched = {
    prices: settle(fetchLiveVariantPricesMinor(shopDomain, prefetchVariantIds)),
    lastTimeOffer: settle(getLastTimeOfferForShop(shopDomain)),
  };

  const session = await prisma.checkoutSession.create({
    data: {
      shop: shopDomain,
      status: "active",
      currency: String(currency || "INR").trim() || "INR",
      browserToken: String(browserToken || "").trim() || null,
      expiresAt,
      ipAddress: ipAddress || null,
      userAgent: ua || null,
      deviceType: device.deviceType,
      deviceOs: device.deviceOs,
      deviceOsVersion: device.deviceOsVersion,
      deviceBrowser: device.deviceBrowser,
      deviceBrowserVersion: device.deviceBrowserVersion,
      deviceBrand: device.deviceBrand,
      deviceModel: device.deviceModel,
      shopifyCartFingerprint: shopifyCartFingerprint || null,
    },
  });

  let sortOrder = 0;
  for (const item of seedItems) {
    const quantity = Math.max(0, Math.round(Number(item.quantity) || 0));
    if (quantity <= 0) continue;

    const variantId = normalizeVariantId(item.variantId);
    if (!variantId) continue;

    const unitPriceMinor = Math.max(0, Math.round(Number(item.unitPriceMinor) || 0));
    const lineTotalMinor = unitPriceMinor * quantity;

    await prisma.checkoutLineItem.create({
      data: {
        checkoutSessionId: session.id,
        variantId,
        shopifyVariantGid: item.shopifyVariantGid || null,
        quantity,
        unitPriceMinor,
        lineTotalMinor,
        title: String(item.title || "Item").trim() || "Item",
        variantTitle: item.variantTitle ? String(item.variantTitle).trim() : null,
        sku: item.sku ? String(item.sku).trim() : null,
        imageUrl: item.imageUrl ? String(item.imageUrl).trim() : null,
        sortOrder: sortOrder++,
      },
    });
  }

  await recalculateCheckoutSessionTotals(session.id);
  const full = await applyLivePricesToCheckoutSession(session.id, prefetched);

  checkoutLog("checkout-session", "created", {
    sessionId: session.id,
    shop: shopDomain,
    lineCount: full?.lineItems?.length ?? 0,
  });

  return full;
}

/**
 * @param {{
 *   sessionId: string;
 *   variantId: string;
 *   quantity: number;
 *   title?: string;
 *   variantTitle?: string;
 *   sku?: string;
 *   imageUrl?: string;
 *   unitPriceMinor?: number;
 *   shopifyVariantGid?: string;
 * }} params
 */
export async function setCheckoutSessionLineQuantity({
  sessionId,
  variantId,
  quantity,
  title,
  variantTitle,
  sku,
  imageUrl,
  unitPriceMinor,
  shopifyVariantGid,
}) {
  const id = String(sessionId || "").trim();
  const vid = normalizeVariantId(variantId);
  const qty = Math.max(0, Math.round(Number(quantity) || 0));

  const session = await prisma.checkoutSession.findUnique({ where: { id } });
  if (!session) {
    throw new Error("Checkout session not found.");
  }
  if (session.status !== "active") {
    throw new Error("Checkout session is no longer active.");
  }

  const existing = await prisma.checkoutLineItem.findUnique({
    where: {
      checkoutSessionId_variantId: {
        checkoutSessionId: id,
        variantId: vid,
      },
    },
  });

  if (qty <= 0) {
    if (existing) {
      await prisma.checkoutLineItem.update({
        where: { id: existing.id },
        data: { quantity: 0, lineTotalMinor: 0 },
      });
    }
  } else if (existing) {
    const unit = existing.unitPriceMinor;
    await prisma.checkoutLineItem.update({
      where: { id: existing.id },
      data: {
        quantity: qty,
        lineTotalMinor: unit * qty,
      },
    });
  } else {
    const unit = Math.max(0, Math.round(Number(unitPriceMinor) || 0));
    const maxSort = await prisma.checkoutLineItem.aggregate({
      where: { checkoutSessionId: id },
      _max: { sortOrder: true },
    });

    await prisma.checkoutLineItem.create({
      data: {
        checkoutSessionId: id,
        variantId: vid,
        shopifyVariantGid: shopifyVariantGid || null,
        quantity: qty,
        unitPriceMinor: unit,
        lineTotalMinor: unit * qty,
        title: String(title || "Item").trim() || "Item",
        variantTitle: variantTitle ? String(variantTitle).trim() : null,
        sku: sku ? String(sku).trim() : null,
        imageUrl: imageUrl ? String(imageUrl).trim() : null,
        sortOrder: (maxSort._max.sortOrder ?? -1) + 1,
      },
    });
  }

  await recalculateCheckoutSessionTotals(id);
  await touchCheckoutSessionExpiry(id);
  return applyLivePricesToCheckoutSession(id);
}

/**
 * @param {{
 *   sessionId: string;
 *   phoneE164: string;
 *   customerId?: string;
 * }} params
 */
export async function linkPhoneToCheckoutSession({ sessionId, phoneE164, customerId }) {
  const id = String(sessionId || "").trim();
  const phone = String(phoneE164 || "").trim();
  if (!id || !phone) return null;

  return prisma.checkoutSession.update({
    where: { id },
    data: {
      phoneE164: phone,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
      ...(customerId ? { customerId: String(customerId) } : {}),
    },
    include: {
      lineItems: { orderBy: { sortOrder: "asc" } },
      coupons: true,
    },
  });
}

/**
 * Build pay/order line items from a loaded session.
 * @param {NonNullable<Awaited<ReturnType<typeof getCheckoutSessionById>>>} session
 */
export function checkoutLineItemsFromSession(session) {
  return (session.lineItems || [])
    .filter((line) => line.quantity > 0)
    .map((line) => ({
      variantId: line.variantId,
      quantity: line.quantity,
      title: line.title,
      unitPriceMinor: line.unitPriceMinor,
    }));
}

/**
 * @param {string} sessionId
 * @param {string} shop
 * @param {{ refreshLivePrices?: boolean }} [options]
 */
export async function assertCheckoutSessionForShop(sessionId, shop, options = {}) {
  let session = await getCheckoutSessionById(sessionId);
  const shopDomain = normalizeShopDomain(shop);

  if (!session) {
    return { ok: false, error: "Checkout session not found.", status: 404 };
  }
  if (session.shop !== shopDomain) {
    checkoutError("checkout-session", "shop mismatch", null, {
      sessionId,
      sessionShop: session.shop,
      requestShop: shopDomain,
    });
    return { ok: false, error: "Store mismatch for checkout session.", status: 403 };
  }
  if (session.status !== "active" && session.status !== "paying") {
    return { ok: false, error: "Checkout session is not active.", status: 400 };
  }
  if (session.expiresAt && session.expiresAt < new Date()) {
    await prisma.checkoutSession.update({
      where: { id: session.id },
      data: { status: "expired" },
    });
    return { ok: false, error: "Checkout session expired. Refresh and try again.", status: 410 };
  }

  if (options.refreshLivePrices && session.status === "active") {
    const refreshed = await applyLivePricesToCheckoutSession(session.id);
    if (refreshed) session = refreshed;
  }

  const lineItems = checkoutLineItemsFromSession(session);
  if (lineItems.length === 0) {
    return { ok: false, error: "Cart is empty.", status: 400 };
  }

  return { ok: true, session, lineItems };
}
