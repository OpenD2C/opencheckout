import {
  takeBrowserPurchaseEvents,
  trackCheckoutSessionEvent,
} from "../services/meta-tracking.server";
import { getClientIpFromRequest } from "../services/device-from-request.server";

/**
 * Called by the checkout popup:
 * - InitiateCheckout (also carries the storefront's ad-click data) and AddPaymentInfo:
 *   send to Meta once, return the browser copy for the store page.
 * - Purchase: the server already sent it when the order was created; return the browser copy.
 * Always answers 200 with `browserEvents` (possibly empty) so tracking never blocks checkout.
 */
export const action = async ({ request }) => {
  if (request.method !== "POST") {
    return Response.json({ ok: false, error: "Method not allowed" }, { status: 405 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, browserEvents: [] }, { status: 400 });
  }

  const shop = String(body?.shop ?? "").trim();
  const checkoutSessionId = String(body?.checkoutSessionId ?? "").trim();
  const event = String(body?.event ?? "").trim();
  if (!shop || !checkoutSessionId || !event) {
    return Response.json({ ok: false, browserEvents: [] }, { status: 400 });
  }

  if (event === "Purchase") {
    const browserEvents = await takeBrowserPurchaseEvents(shop, checkoutSessionId);
    return Response.json({ ok: true, browserEvents });
  }

  const result = await trackCheckoutSessionEvent({
    shop,
    checkoutSessionId,
    eventName: event,
    attribution: body?.attribution,
    addressId: body?.addressId ? String(body.addressId) : undefined,
    paymentMethod: body?.paymentMethod ? String(body.paymentMethod) : undefined,
    clientIp: getClientIpFromRequest(request),
    userAgent: request.headers.get("user-agent") || "",
  });

  return Response.json({ ok: true, browserEvents: result.browserEvents });
};
