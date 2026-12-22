import { completeCheckoutPaymentAndCreateOrder } from "../services/checkout-order.server";
import { getCheckoutPaymentDraftByTxnid } from "../services/checkout-payment-draft.server";
import {
  getRazorpayIntegrationForShop,
  parseRazorpayWebhookPaymentEvent,
  verifyRazorpayWebhookSignature,
} from "../services/razorpay.server";
import { checkoutError, checkoutLog } from "../utils/acme-checkout-log";

/**
 * Razorpay Dashboard → Webhooks → URL:
 *   https://<app-host>/api/checkout/razorpay/webhook
 * Events: payment.captured, order.paid
 *
 * Completes Acme payment drafts even when Checkout.js never postMessages back.
 */
export const action = async ({ request }) => {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const rawBody = await request.text();
  let body;
  try {
    body = JSON.parse(rawBody || "{}");
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = parseRazorpayWebhookPaymentEvent(body);
  checkoutLog("api.razorpay.webhook", "event received", {
    event: parsed.event,
    orderId: parsed.orderId,
    paymentId: parsed.paymentId,
    paymentStatus: parsed.paymentStatus,
  });

  if (!parsed.isCaptureEvent || !parsed.orderId) {
    return Response.json({ ok: true, ignored: true });
  }

  const draft = await getCheckoutPaymentDraftByTxnid(parsed.orderId);
  if (!draft) {
    checkoutLog("api.razorpay.webhook", "no draft for order", { orderId: parsed.orderId });
    return Response.json({ ok: true, ignored: true, reason: "no_draft" });
  }

  const shop = draft.shop;
  const integration = await getRazorpayIntegrationForShop(shop);
  const webhookSecret = String(integration?.webhookSecret || "").trim();
  const signature = String(request.headers.get("x-razorpay-signature") || "").trim();

  if (webhookSecret) {
    if (
      !verifyRazorpayWebhookSignature({
        rawBody,
        signature,
        secret: webhookSecret,
      })
    ) {
      checkoutError("api.razorpay.webhook", "signature mismatch", null, { shop, orderId: parsed.orderId });
      return Response.json({ error: "Invalid signature" }, { status: 401 });
    }
  } else {
    checkoutLog("api.razorpay.webhook", "webhook secret not set — completing via API verify only", {
      shop,
      orderId: parsed.orderId,
    });
  }

  if (draft.status === "completed" && draft.statusPageUrl) {
    return Response.json({
      ok: true,
      alreadyCompleted: true,
      orderName: draft.shopifyOrderName,
    });
  }

  try {
    const paymentResult = parsed.paymentId
      ? {
          razorpay_order_id: parsed.orderId,
          razorpay_payment_id: parsed.paymentId,
        }
      : null;

    const result = await completeCheckoutPaymentAndCreateOrder({
      shop,
      txnid: parsed.orderId,
      paymentResult,
      processor: "razorpay",
    });

    checkoutLog("api.razorpay.webhook", "order completed", {
      shop,
      orderId: parsed.orderId,
      orderName: result.orderName,
      alreadyCompleted: result.alreadyCompleted,
    });

    return Response.json({
      ok: true,
      orderId: result.orderId,
      orderName: result.orderName,
      alreadyCompleted: result.alreadyCompleted,
    });
  } catch (error) {
    checkoutError("api.razorpay.webhook", "complete failed", error, {
      shop,
      orderId: parsed.orderId,
    });
    // 200 so Razorpay does not hammer retries for unpaid / inventory failures —
    // orphan reconcile + resume will retry later.
    return Response.json({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

export const loader = async () =>
  Response.json({
    ok: true,
    message: "Razorpay webhook endpoint. Configure payment.captured + order.paid in Razorpay Dashboard.",
  });
