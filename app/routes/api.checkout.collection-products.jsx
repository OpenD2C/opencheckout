import { getCheckoutCollectionProductsForShop } from "../services/checkout-collection-products.server.js";
import { normalizeShopDomain } from "../services/shopify-admin.server.js";

/**
 * GET /api/checkout/collection-products?shop=…
 * Returns cached (or freshly synced) collection products for checkout.
 */
export async function loader({ request }) {
  const url = new URL(request.url);
  const shop = normalizeShopDomain(String(url.searchParams.get("shop") || "").trim());
  if (!shop) {
    return Response.json({ products: [], collectionId: "" }, { status: 400 });
  }

  try {
    const result = await getCheckoutCollectionProductsForShop(shop);
    return Response.json(result);
  } catch (error) {
    console.error("Failed to load checkout collection products:", error);
    return Response.json(
      { products: [], collectionId: "", error: "Failed to load collection products" },
      { status: 500 },
    );
  }
}
