import { getAbandonedCheckoutSettingsForShop } from "../services/abandoned-checkout-settings.server";
import { normalizeShopDomain } from "../services/shopify-admin.server";

/**
 * Public image endpoint for WhatsApp / Zoko header media.
 * GET /api/abandoned-checkout/header-image?shop=...
 */
export const loader = async ({ request }) => {
  const url = new URL(request.url);
  const shop = normalizeShopDomain(url.searchParams.get("shop") || "") || "";
  if (!shop) {
    return new Response("Missing shop", { status: 400 });
  }

  const settings = await getAbandonedCheckoutSettingsForShop(shop);
  const dataUrl = String(settings.whatsappHeaderImageDataUrl || "").trim();
  const match = /^data:([^;]+);base64,(.+)$/i.exec(dataUrl);
  if (!match) {
    return new Response("No header image", { status: 404 });
  }

  const contentType = match[1] || "image/jpeg";
  const bytes = Buffer.from(match[2], "base64");
  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=300",
      "Access-Control-Allow-Origin": "*",
    },
  });
};
