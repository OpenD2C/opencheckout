import { resolveCheckoutRecoveryLink } from "../services/checkout-recovery-link.server";

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    "Access-Control-Allow-Credentials": "true",
    Vary: "Origin",
  };
}

export const loader = async ({ request, params }) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }

  const resolved = await resolveCheckoutRecoveryLink(String(params.token || ""));
  if (!resolved.ok) {
    return Response.json(
      { ok: false, error: resolved.error },
      { status: resolved.status || 404, headers: corsHeaders(request) },
    );
  }

  return Response.json(
    {
      ok: true,
      shop: resolved.shop,
      checkoutSessionId: resolved.checkoutSessionId,
      discountCode: resolved.discountCode,
      whatsappSentAt: resolved.whatsappSentAt
        ? new Date(resolved.whatsappSentAt).getTime()
        : null,
      phoneDigits: resolved.phoneDigits,
      phoneE164: resolved.phoneE164,
      cart: resolved.cart,
      cartFingerprint: resolved.cartFingerprint,
    },
    { headers: corsHeaders(request) },
  );
};
