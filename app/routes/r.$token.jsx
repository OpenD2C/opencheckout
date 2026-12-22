import {
  buildRecoveryModalUrl,
  resolveCheckoutRecoveryLink,
} from "../services/checkout-recovery-link.server";

/**
 * Short recovery URL:
 *   /r/:token           → redirect into Acme checkout modal (works now)
 *   /r/:token?branded=1 → 302 to storefront ?acme_r=… (needs interceptor)
 */
export const loader = async ({ request, params }) => {
  const token = String(params.token || "").trim();
  const url = new URL(request.url);
  const branded = url.searchParams.get("branded") === "1";

  const resolved = await resolveCheckoutRecoveryLink(token);
  if (!resolved.ok) {
    return new Response(
      `<!doctype html><html><body style="font-family:system-ui;padding:24px">
        <h1>Link unavailable</h1>
        <p>${resolved.error || "This recovery link is invalid or expired."}</p>
      </body></html>`,
      { status: resolved.status || 404, headers: { "Content-Type": "text/html; charset=utf-8" } },
    );
  }

  if (branded) {
    const origin = String(process.env.STOREFRONT_URL || "").replace(/\/+$/, "");
    return Response.redirect(`${origin}/?acme_r=${encodeURIComponent(token)}`, 302);
  }

  const appBase =
    process.env.SHOPIFY_APP_URL?.replace(/\/+$/, "") || `${url.protocol}//${url.host}`;
  const modalUrl = buildRecoveryModalUrl(appBase, resolved);
  return Response.redirect(modalUrl, 302);
};
