import { randomBytes } from "node:crypto";
import prisma from "../db.server";
import { normalizeShopDomain } from "./shopify-admin.server";
import {
  formatCheckoutSessionForApi,
  getCheckoutSessionById,
} from "./checkout-session.server";

const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_STOREFRONT_ORIGIN = String(process.env.STOREFRONT_URL || "").replace(/\/+$/, "");

function mintToken() {
  return randomBytes(18).toString("base64url");
}

/**
 * @param {{
 *   shop: string;
 *   checkoutSessionId: string;
 *   discountCode?: string | null;
 *   storefrontOrigin?: string | null;
 *   ttlMs?: number;
 *   appBaseUrl?: string;
 * }} params
 */
export async function createCheckoutRecoveryLink({
  shop,
  checkoutSessionId,
  discountCode = null,
  storefrontOrigin = DEFAULT_STOREFRONT_ORIGIN,
  ttlMs = DEFAULT_TTL_MS,
  appBaseUrl = "",
  whatsappSentAt = null,
}) {
  const shopDomain = normalizeShopDomain(shop) || String(shop || "").trim();
  const sessionId = String(checkoutSessionId || "").trim();
  if (!shopDomain || !sessionId) {
    throw new Error("shop and checkoutSessionId are required");
  }

  const session = await getCheckoutSessionById(sessionId);
  if (!session || session.shop !== shopDomain) {
    throw new Error("checkout session not found for shop");
  }

  const token = mintToken();
  const expiresAt = new Date(Date.now() + Math.max(60_000, Number(ttlMs) || DEFAULT_TTL_MS));
  const origin = String(storefrontOrigin || DEFAULT_STOREFRONT_ORIGIN).replace(/\/+$/, "");
  const appBase = String(appBaseUrl || process.env.SHOPIFY_APP_URL || "").replace(/\/+$/, "");
  const sentAt =
    whatsappSentAt instanceof Date
      ? whatsappSentAt
      : whatsappSentAt
        ? new Date(whatsappSentAt)
        : new Date();

  const row = await prisma.checkoutRecoveryLink.create({
    data: {
      token,
      shop: shopDomain,
      checkoutSessionId: sessionId,
      discountCode: discountCode ? String(discountCode).trim() || null : null,
      storefrontOrigin: origin,
      expiresAt,
      whatsappSentAt: Number.isNaN(sentAt.getTime()) ? new Date() : sentAt,
    },
  });

  const storefrontUrl = `${origin}/?acme_r=${encodeURIComponent(token)}`;
  const appUrl = appBase ? `${appBase}/r/${encodeURIComponent(token)}` : "";

  return {
    id: row.id,
    token: row.token,
    shop: row.shop,
    checkoutSessionId: row.checkoutSessionId,
    discountCode: row.discountCode,
    whatsappSentAt: row.whatsappSentAt || row.createdAt,
    expiresAt: row.expiresAt,
    storefrontUrl,
    appUrl,
  };
}

/**
 * @param {string} token
 */
export async function resolveCheckoutRecoveryLink(token) {
  const raw = String(token || "").trim();
  if (!raw) return { ok: false, error: "missing_token", status: 400 };

  const row = await prisma.checkoutRecoveryLink.findUnique({ where: { token: raw } });
  if (!row) return { ok: false, error: "not_found", status: 404 };
  if (row.expiresAt.getTime() <= Date.now()) {
    return { ok: false, error: "expired", status: 410 };
  }

  const session = await getCheckoutSessionById(row.checkoutSessionId);
  if (!session || session.shop !== row.shop) {
    return { ok: false, error: "session_missing", status: 404 };
  }
  if (session.status === "completed") {
    return { ok: false, error: "already_completed", status: 409 };
  }

  await prisma.checkoutRecoveryLink.update({
    where: { id: row.id },
    data: {
      useCount: { increment: 1 },
      usedAt: row.usedAt || new Date(),
    },
  });

  const formatted = formatCheckoutSessionForApi(session);
  const cart = {
    currency: formatted.currency || "INR",
    items: (formatted.lineItems || []).map((line) => ({
      id: line.variantId,
      variantId: line.variantId,
      title: line.title,
      variantTitle: line.variantTitle || "",
      sku: line.sku || "",
      quantity: line.quantity,
      linePrice: line.lineTotalMinor,
      image: line.imageUrl || null,
    })),
  };
  const cartFingerprint =
    formatted.shopifyCartFingerprint ||
    cart.items
      .map((item) => `${item.variantId}:${item.quantity}`)
      .sort()
      .join("|");

  const phoneDigits = String(formatted.phoneE164 || "")
    .replace(/\D/g, "")
    .slice(-10);

  return {
    ok: true,
    status: 200,
    shop: row.shop,
    token: row.token,
    checkoutSessionId: row.checkoutSessionId,
    discountCode: row.discountCode || "",
    whatsappSentAt: row.whatsappSentAt || row.createdAt,
    phoneE164: formatted.phoneE164 || "",
    phoneDigits: phoneDigits.length === 10 ? phoneDigits : "",
    cart,
    cartFingerprint,
    session: formatted,
    expiresAt: row.expiresAt,
  };
}

/**
 * Build modal URL from a resolved recovery payload.
 * @param {string} appBaseUrl
 * @param {Awaited<ReturnType<typeof resolveCheckoutRecoveryLink>>} resolved
 */
export function buildRecoveryModalUrl(appBaseUrl, resolved) {
  if (!resolved?.ok) return "";
  const appBase = String(appBaseUrl || "").replace(/\/+$/, "");
  const params = new URLSearchParams();
  params.set("shop", resolved.shop);
  params.set("checkoutSessionId", resolved.checkoutSessionId);
  params.set("recovery", "1");
  if (resolved.cartFingerprint) params.set("cartFingerprint", resolved.cartFingerprint);
  if (resolved.discountCode) params.set("discount", resolved.discountCode);
  const waMs = resolved.whatsappSentAt
    ? new Date(resolved.whatsappSentAt).getTime()
    : 0;
  if (waMs > 0) params.set("waSentAt", String(waMs));
  params.set("cart", JSON.stringify(resolved.cart));
  return `${appBase}/checkout/modal?${params.toString()}`;
}

/**
 * Reuse a non-expired recovery link for a session, or create a new one.
 */
export async function ensureCheckoutRecoveryLink({
  shop,
  checkoutSessionId,
  discountCode = null,
  storefrontOrigin = DEFAULT_STOREFRONT_ORIGIN,
  appBaseUrl = "",
  whatsappSentAt = null,
}) {
  const shopDomain = normalizeShopDomain(shop) || String(shop || "").trim();
  const sessionId = String(checkoutSessionId || "").trim();
  if (!shopDomain || !sessionId) {
    throw new Error("shop and checkoutSessionId are required");
  }

  const existing = await prisma.checkoutRecoveryLink.findFirst({
    where: {
      shop: shopDomain,
      checkoutSessionId: sessionId,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: "desc" },
  });

  const origin = String(
    existing?.storefrontOrigin || storefrontOrigin || DEFAULT_STOREFRONT_ORIGIN,
  ).replace(/\/+$/, "");
  const appBase = String(appBaseUrl || process.env.SHOPIFY_APP_URL || "").replace(/\/+$/, "");
  const sentAt =
    whatsappSentAt instanceof Date
      ? whatsappSentAt
      : whatsappSentAt
        ? new Date(whatsappSentAt)
        : null;

  if (existing) {
    const patch = {};
    if (discountCode && existing.discountCode !== discountCode) {
      patch.discountCode = String(discountCode).trim() || null;
    }
    if (sentAt && !Number.isNaN(sentAt.getTime()) && !existing.whatsappSentAt) {
      patch.whatsappSentAt = sentAt;
    }
    const row =
      Object.keys(patch).length > 0
        ? await prisma.checkoutRecoveryLink.update({
            where: { id: existing.id },
            data: patch,
          })
        : existing;
    return {
      id: row.id,
      token: row.token,
      shop: row.shop,
      checkoutSessionId: row.checkoutSessionId,
      discountCode: discountCode || row.discountCode,
      whatsappSentAt: row.whatsappSentAt || row.createdAt,
      expiresAt: row.expiresAt,
      storefrontUrl: `${origin}/?acme_r=${encodeURIComponent(row.token)}`,
      appUrl: appBase ? `${appBase}/r/${encodeURIComponent(row.token)}` : "",
      useCount: row.useCount,
    };
  }

  return createCheckoutRecoveryLink({
    shop: shopDomain,
    checkoutSessionId: sessionId,
    discountCode,
    storefrontOrigin: origin,
    appBaseUrl: appBase,
    whatsappSentAt: sentAt || new Date(),
  });
}
