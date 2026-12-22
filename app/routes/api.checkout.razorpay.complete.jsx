import {
  completeCheckoutPaymentAndCreateOrder,
} from "../services/checkout-order.server";
import { checkoutLog, checkoutError } from "../utils/acme-checkout-log";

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
  const txnid = String(body.txnid ?? "").trim();
  const paymentResult = body.paymentResult;

  if (!shop || !txnid) {
    checkoutError("api.razorpay.complete", "missing shop or txnid", null, { shop, txnid });
    return Response.json({ error: "Missing shop or txnid." }, { status: 400 });
  }

  checkoutLog("api.razorpay.complete", "request received", {
    shop,
    txnid,
    paymentResult,
  });

  try {
    const result = await completeCheckoutPaymentAndCreateOrder({
      shop,
      txnid,
      paymentResult,
      processor: "razorpay",
    });

    if (!result.statusPageUrl) {
      return Response.json(
        { error: "Order was created but status page URL is unavailable." },
        { status: 500 },
      );
    }

    checkoutLog("api.razorpay.complete", "success", {
      txnid,
      orderName: result.orderName,
      orderId: result.orderId,
      alreadyCompleted: result.alreadyCompleted,
    });

    return Response.json({
      success: true,
      orderId: result.orderId,
      orderName: result.orderName,
      statusPageUrl: result.statusPageUrl,
      alreadyCompleted: result.alreadyCompleted,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    checkoutError("api.razorpay.complete", "failed", error, { shop, txnid });
    const needsScope =
      message.toLowerCase().includes("access") ||
      message.toLowerCase().includes("scope") ||
      message.toLowerCase().includes("permission");

    return Response.json(
      {
        error: message,
        needsReauth: needsScope,
      },
      { status: needsScope ? 403 : 400 },
    );
  }
};
