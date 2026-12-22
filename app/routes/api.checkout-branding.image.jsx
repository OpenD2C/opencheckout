import sharp from "sharp";
import prisma from "../db.server";
import { normalizeShopDomain } from "../services/shopify-admin.server";
import { parseCheckoutReviewCardPreference } from "../utils/checkout-review-card.js";

/** Merchants upload these at whatever resolution their phone/camera produced (we've
 * seen 1254x1254 logos and 400px+ avatars, both several hundred KB). They're only ever
 * displayed as small icons/avatars in the checkout, so resize down once here instead of
 * shipping the full-resolution original on every request. */
const MAX_WIDTH_BY_FIELD = {
  logo: 320,
  reviewProfile: 200,
};

/**
 * Serves merchant-uploaded branding images (checkout logo, review-card avatar) that are
 * stored in the DB as raw base64 data URLs.
 *
 * Those data URLs used to be embedded directly into the checkout modal's HTML/hydration
 * payload — sometimes more than once per page (once per screen that renders the logo) —
 * which could balloon the modal document to multiple megabytes with zero caching. That
 * made the checkout iframe slow to load on real networks, tripping the storefront's
 * load-timeout watchdog and making it look like it was "closing" and reloading.
 *
 * This endpoint decodes the stored data URL once on the server and streams it back as a
 * normal, long-cacheable image response, so the modal document only ever carries a short
 * URL reference instead of the raw bytes.
 */

const DATA_URL_PATTERN = /^data:([^;,]+)(?:;charset=[^;,]+)?;base64,([\s\S]+)$/;

function parseDataUrl(value) {
  const match = DATA_URL_PATTERN.exec(String(value || "").trim());
  if (!match) return null;
  const [, mime, base64Data] = match;
  try {
    return { mime: mime || "image/png", buffer: Buffer.from(base64Data, "base64") };
  } catch {
    return null;
  }
}

export async function loader({ request }) {
  const url = new URL(request.url);
  const shopParam = url.searchParams.get("shop") || "";
  const shop = normalizeShopDomain(shopParam);
  const field = url.searchParams.get("field") || "";

  if (!shop || !["logo", "reviewProfile"].includes(field)) {
    return new Response("Not found", { status: 404 });
  }

  let dataUrlValue = null;
  try {
    if (field === "logo") {
      const rows = await prisma.$queryRaw`
        SELECT "brandLogoDataUrl"
        FROM "Session"
        WHERE "shop" = ${shop} AND "isOnline" = false
        LIMIT 1
      `;
      dataUrlValue = Array.isArray(rows) ? rows[0]?.brandLogoDataUrl : null;
    } else {
      const rows = await prisma.$queryRaw`
        SELECT "checkoutReviewCardJson"
        FROM "Session"
        WHERE "shop" = ${shop} AND "isOnline" = false
        LIMIT 1
      `;
      const reviewCard = parseCheckoutReviewCardPreference(
        Array.isArray(rows) ? rows[0]?.checkoutReviewCardJson : null,
      );
      dataUrlValue = reviewCard.profileImage;
    }
  } catch (error) {
    console.error("[Acme/Checkout] [checkout-branding-image] lookup failed:", error);
    return new Response("Not found", { status: 404 });
  }

  const parsed = parseDataUrl(dataUrlValue);
  if (!parsed) {
    return new Response("Not found", { status: 404 });
  }

  let outputBuffer = parsed.buffer;
  const maxWidth = MAX_WIDTH_BY_FIELD[field];
  if (maxWidth) {
    try {
      outputBuffer = await sharp(parsed.buffer)
        .resize({ width: maxWidth, withoutEnlargement: true, fit: "inside" })
        .toBuffer();
    } catch (error) {
      console.error("[Acme/Checkout] [checkout-branding-image] resize failed, serving original:", error);
      outputBuffer = parsed.buffer;
    }
  }

  return new Response(outputBuffer, {
    status: 200,
    headers: {
      "Content-Type": parsed.mime,
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
