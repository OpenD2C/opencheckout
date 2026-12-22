import prisma from "../db.server";

export function normalizeShopDomain(shop) {
  let domain = String(shop || "").trim().toLowerCase();
  if (!domain) return "";
  if (!domain.includes(".")) {
    domain = `${domain}.myshopify.com`;
  }
  return domain;
}

/**
 * Offline Admin API token for a shop. Goes through the Shopify library so expiring offline
 * tokens (required for apps created on/after 1 Dec 2026) are refreshed and stored first.
 * @param {string} shop
 * @returns {Promise<{ shop: string; accessToken: string } | null>}
 */
export async function getOfflineSessionForShop(shop) {
  const shopDomain = normalizeShopDomain(shop);
  if (!shopDomain) return null;

  try {
    const { default: shopify } = await import("../shopify.server");
    const { session } = await shopify.unauthenticated.admin(shopDomain);
    if (session?.accessToken) {
      return { shop: session.shop, accessToken: session.accessToken };
    }
  } catch (error) {
    console.warn("[acme-checkout] offline session refresh failed; using stored token", {
      shop: shopDomain,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  const sessionRows = await prisma.$queryRaw`
    SELECT "shop", "accessToken"
    FROM "Session"
    WHERE "shop" = ${shopDomain} AND "isOnline" = false
    LIMIT 1
  `;
  const row = Array.isArray(sessionRows) ? sessionRows[0] : null;
  if (!row?.accessToken) return null;

  return {
    shop: row.shop,
    accessToken: row.accessToken,
  };
}

/**
 * @param {{
 *   shop: string;
 *   accessToken: string;
 *   query: string;
 *   variables?: Record<string, unknown>;
 * }} params
 */
export async function adminGraphql({ shop, accessToken, query, variables }) {
  const response = await fetch(`https://${shop}/admin/api/2025-10/graphql.json`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Access-Token": accessToken,
    },
    body: JSON.stringify({ query, variables }),
  });

  const json = await response.json();

  if (!response.ok) {
    const message =
      json?.errors?.[0]?.message || `Shopify Admin API request failed (${response.status})`;
    throw new Error(message);
  }

  if (Array.isArray(json.errors) && json.errors.length > 0) {
    throw new Error(json.errors.map((error) => error.message).join("; "));
  }

  return json.data;
}
