import { getOfflineSessionForShop } from "./shopify-admin.server";
import prisma from "../db.server";
import { parseCheckoutCollectionProducts, serializeCheckoutCollectionProducts } from "../utils/checkout-collection-products.js";
import {
  fetchCollectionProductsForCheckout,
  fetchCollectionProductsWithAccessToken,
} from "./checkout-collection.server.js";
import { normalizeShopDomain } from "./shopify-admin.server.js";

/**
 * @param {string} shop
 */
export async function readCheckoutCollectionPrefs(shop) {
  const shopDomain = normalizeShopDomain(shop);
  if (!shopDomain) return null;

  const rows = await prisma.$queryRaw`
    SELECT "collectionId", "collectionTitle", "checkoutCollectionProductsJson", "accessToken"
    FROM "Session"
    WHERE "shop" = ${shopDomain} AND "isOnline" = false
    LIMIT 1
  `;
  return Array.isArray(rows) ? rows[0] ?? null : null;
}

/**
 * Load collection products for checkout, using cache first then live Admin API.
 * Pass `forceRefresh: true` to re-fetch inventory (availableForSale) from Shopify.
 *
 * @param {string} shop
 * @param {import("@shopify/shopify-app-react-router/server").AdminApiContext["admin"] | null | undefined} admin
 * @param {{ forceRefresh?: boolean }} [options]
 */
export async function getCheckoutCollectionProductsForShop(shop, admin, options = {}) {
  const forceRefresh = Boolean(options?.forceRefresh);
  const row = await readCheckoutCollectionPrefs(shop);
  if (!row?.collectionId) {
    return { products: [], collectionId: "", collectionTitle: "" };
  }

  let products = parseCheckoutCollectionProducts(row.checkoutCollectionProductsJson);
  const cacheMissingStock = products.some((item) => typeof item.availableForSale !== "boolean");
  if (products.length > 0 && !forceRefresh && !cacheMissingStock) {
    return {
      products,
      collectionId: row.collectionId,
      collectionTitle: row.collectionTitle || "",
    };
  }

  try {
    let liveProducts = [];
    if (admin) {
      liveProducts = await fetchCollectionProductsForCheckout(admin, row.collectionId);
    } else if (row.accessToken) {
      const fresh = await getOfflineSessionForShop(shop);
      liveProducts = await fetchCollectionProductsWithAccessToken({
        shop: normalizeShopDomain(shop),
        accessToken: fresh?.accessToken || row.accessToken,
        collectionId: row.collectionId,
      });
    }

    if (liveProducts.length > 0) {
      products = liveProducts;
      await prisma.$executeRaw`
        UPDATE "Session"
        SET "checkoutCollectionProductsJson" = ${serializeCheckoutCollectionProducts(products)}
        WHERE "shop" = ${normalizeShopDomain(shop)} AND "isOnline" = false
      `;
    }
  } catch (error) {
    console.error("Failed to load live checkout collection products:", error);
  }

  return {
    products,
    collectionId: row.collectionId,
    collectionTitle: row.collectionTitle || "",
  };
}

/** Per-shop throttle for background collection refreshes (checkout modal opens). */
const collectionRefreshState = new Map();
const COLLECTION_REFRESH_MIN_INTERVAL_MS = 60 * 1000;

/**
 * Refresh collection stock from Shopify without blocking the caller.
 * At most one refresh per shop per minute; the result lands in the cached JSON.
 *
 * @param {string} shop
 */
export function refreshCheckoutCollectionProductsInBackground(shop) {
  const shopDomain = normalizeShopDomain(shop);
  if (!shopDomain) return;
  const state = collectionRefreshState.get(shopDomain) || { at: 0, running: false };
  if (state.running || Date.now() - state.at < COLLECTION_REFRESH_MIN_INTERVAL_MS) return;
  state.running = true;
  state.at = Date.now();
  collectionRefreshState.set(shopDomain, state);
  getCheckoutCollectionProductsForShop(shopDomain, null, { forceRefresh: true })
    .catch((error) => console.error("Background collection refresh failed:", error))
    .finally(() => {
      state.running = false;
    });
}
