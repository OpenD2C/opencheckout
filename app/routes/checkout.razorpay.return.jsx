import { useEffect } from "react";
import { useLoaderData } from "react-router";
import { completeCheckoutPaymentAndCreateOrder } from "../services/checkout-order.server";
import { checkoutLog, checkoutError } from "../utils/acme-checkout-log";

async function handleRazorpayReturn(request) {
  const url = new URL(request.url);
  const statusParam = url.searchParams.get("status");
  let status = statusParam === "failure" ? "failure" : "success";
  const shop = String(url.searchParams.get("shop") || "").trim();
  let txnid = String(
    url.searchParams.get("txnid") || url.searchParams.get("order_id") || "",
  ).trim();

  /** @type {Record<string, string> | null} */
  let paymentResult = null;

  if (request.method === "POST") {
    try {
      const form = await request.formData();
      if (!txnid) {
        txnid = String(
          form.get("razorpay_order_id") || form.get("order_id") || form.get("txnid") || "",
        ).trim();
      }
      const paymentId = String(form.get("razorpay_payment_id") || "").trim();
      const signature = String(form.get("razorpay_signature") || "").trim();
      const orderId = String(form.get("razorpay_order_id") || txnid || "").trim();
      if (paymentId && signature && orderId) {
        paymentResult = {
          razorpay_payment_id: paymentId,
          razorpay_order_id: orderId,
          razorpay_signature: signature,
        };
        status = "success";
      }
      const formStatus = String(form.get("status") || "").trim().toLowerCase();
      if (["failure", "failed", "cancelled", "canceled"].includes(formStatus)) {
        status = "failure";
      }
    } catch {
      // ignore parse errors
    }
  }

  let orderName = "";
  let statusPageUrl = "";
  let orderError = "";

  // Path 6 without path 5: Razorpay return / callback completes the order server-side.
  // paymentResult may be null — confirmRazorpay falls back to order payments retrieve.
  if (status === "success" && shop && txnid) {
    try {
      checkoutLog("razorpay.return", "completing order from return URL", { shop, txnid });
      const result = await completeCheckoutPaymentAndCreateOrder({
        shop,
        txnid,
        paymentResult,
        processor: "razorpay",
      });
      orderName = result.orderName || "";
      statusPageUrl = result.statusPageUrl || "";
    } catch (error) {
      orderError = error instanceof Error ? error.message : String(error);
      checkoutError("razorpay.return", "return-URL complete failed", error, { shop, txnid });
    }
  }

  return {
    status,
    shop,
    txnid,
    orderName,
    statusPageUrl,
    orderError,
  };
}

export const loader = async ({ request }) => handleRazorpayReturn(request);
export const action = async ({ request }) => handleRazorpayReturn(request);

export default function RazorpayReturnPage() {
  const { status, shop, txnid, orderName, statusPageUrl, orderError } = useLoaderData();

  useEffect(() => {
    const payload = {
      type: "razorpay-payment-complete",
      status,
      shop,
      txnid,
      orderName,
      statusPageUrl,
      orderError,
    };
    window.dispatchEvent(new CustomEvent("razorpay-payment-complete", { detail: payload }));
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(payload, "*");
    }
    if (statusPageUrl) {
      window.setTimeout(() => {
        try {
          window.top.location.href = statusPageUrl;
        } catch {
          window.location.href = statusPageUrl;
        }
      }, 900);
    }
  }, [status, shop, txnid, orderName, statusPageUrl, orderError]);

  const isSuccess = status === "success";
  const orderReady = Boolean(orderName || statusPageUrl);

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "24px",
        fontFamily: "system-ui, sans-serif",
        background: "#f8fafc",
      }}
    >
      <div
        style={{
          maxWidth: "360px",
          width: "100%",
          background: "#fff",
          borderRadius: "16px",
          padding: "28px",
          textAlign: "center",
          boxShadow: "0 8px 30px rgba(15, 23, 42, 0.08)",
        }}
      >
        <p style={{ margin: "0 0 8px", fontSize: "20px", fontWeight: 700, color: "#111827" }}>
          {isSuccess
            ? orderReady
              ? orderName
                ? `Order ${orderName} confirmed`
                : "Order confirmed"
              : "Payment received"
            : "Payment not completed"}
        </p>
        <p style={{ margin: 0, fontSize: "14px", color: "#64748b", lineHeight: 1.5 }}>
          {isSuccess
            ? orderReady
              ? "You can close this window. Redirecting to your order…"
              : "You can close this window and return to checkout."
            : "The payment was cancelled or failed. Try again from checkout."}
        </p>
        {orderError ? (
          <p style={{ margin: "12px 0 0", fontSize: "12px", color: "#b45309", lineHeight: 1.4 }}>
            {orderError}
          </p>
        ) : null}
      </div>
    </div>
  );
}
