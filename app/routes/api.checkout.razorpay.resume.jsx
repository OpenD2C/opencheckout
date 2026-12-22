import { resumePendingRazorpayCheckoutOrders } from "../services/checkout-order.server";
import { checkoutError, checkoutLog } from "../utils/acme-checkout-log";

/**
 * Called when a shopper returns / re-logins to Acme checkout.
 * Re-checks pending Razorpay drafts for their phone/email/session and completes
 * any that Razorpay already marked captured.
 */
export const action = async ({ request }) => {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const shop = String(body.shop ?? "").trim();
  const phoneE164 = String(body.phoneE164 ?? body.phone ?? "").trim();
  const email = String(body.email ?? "").trim();
  const checkoutSessionId = String(body.checkoutSessionId ?? "").trim();

  if (!shop) {
    return Response.json({ error: "Missing shop." }, { status: 400 });
  }
  if (!phoneE164 && !email && !checkoutSessionId) {
    return Response.json(
      { error: "Need phoneE164, email, or checkoutSessionId." },
      { status: 400 },
    );
  }

  checkoutLog("api.razorpay.resume", "checking pending drafts", {
    shop,
    phoneE164: phoneE164 || undefined,
    email: email || undefined,
    checkoutSessionId: checkoutSessionId || undefined,
  });

  try {
    const result = await resumePendingRazorpayCheckoutOrders({
      shop,
      phoneE164,
      email,
      checkoutSessionId,
    });

    checkoutLog("api.razorpay.resume", "done", {
      shop,
      checked: result.checked,
      completed: result.completed.length,
    });

    return Response.json({
      success: true,
      checked: result.checked,
      completed: result.completed,
    });
  } catch (error) {
    checkoutError("api.razorpay.resume", "failed", error, { shop });
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
};
