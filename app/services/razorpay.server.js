import { createHmac } from "node:crypto";
import { checkoutLog, checkoutError } from "../utils/acme-checkout-log";
import { normalizeShopDomain } from "./shopify-admin.server";

const RAZORPAY_API = "https://api.razorpay.com";

const RAZORPAY_CHECKOUT_METHOD_MAP = {
  upi: "upi",
  gpay: "upi",
  cards: "card",
  card: "card",
  cc: "card",
  dc: "card",
  wallet: "wallet",
  wallets: "wallet",
  netbanking: "netbanking",
  nb: "netbanking",
  emi: "emi",
  // International payments = foreign cards on Razorpay (needs International enabled on the account).
  international: "card",
  paylater: "paylater",
  bnpl: "paylater",
  cardless_emi: "cardless_emi",
  bank_transfer: "bank_transfer",
  all: null,
  any: null,
};

function normalizeEnvironment(environment) {
  return environment === "production" ? "production" : "test";
}

function keyEnvironment(keyId) {
  if (keyId.startsWith("rzp_live_")) return "production";
  if (keyId.startsWith("rzp_test_")) return "test";
  return null;
}

function payModeLabel(environment) {
  return environment === "production" ? "Production" : "Test";
}

async function probeRazorpayCredentials(keyId, keySecret) {
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");

  try {
    const response = await fetch(`${RAZORPAY_API}/v1/payments?count=1`, {
      headers: {
        Authorization: `Basic ${auth}`,
        Accept: "application/json",
      },
    });

    if (response.status === 401 || response.status === 403) {
      return {
        valid: false,
        accountName: null,
        message: "Invalid Key ID or Key Secret.",
      };
    }

    if (!response.ok) {
      return {
        valid: false,
        accountName: null,
        message: `Razorpay returned ${response.status}. Check your API keys.`,
      };
    }

    const detectedEnv = keyEnvironment(keyId);
    const mode = detectedEnv ?? "production";
    const label = payModeLabel(mode);

    return {
      valid: true,
      merchantKey: keyId,
      payModeLabel: label,
      accountName: `${label} · ${keyId}`,
      message: `Verified for ${label} mode.`,
    };
  } catch {
    return {
      valid: false,
      accountName: null,
      message: "Could not reach Razorpay. Check your network and try again.",
    };
  }
}

/**
 * Validates Razorpay Key ID + Key Secret via a lightweight API call.
 * Warns when the key prefix does not match the selected mode.
 */
export async function validateRazorpayCredentials({ key, secret, environment }) {
  const keyId = String(key ?? "").trim();
  const keySecret = String(secret ?? "").trim();
  const preferredEnv = normalizeEnvironment(environment);

  if (!keyId || !keySecret) {
    return {
      valid: false,
      accountName: null,
      message: "Key ID and Key Secret are required.",
    };
  }

  const result = await probeRazorpayCredentials(keyId, keySecret);
  if (!result.valid) {
    return result;
  }

  const detectedEnv = keyEnvironment(keyId);
  if (detectedEnv && detectedEnv !== preferredEnv) {
    const detectedLabel = payModeLabel(detectedEnv);
    const preferredLabel = payModeLabel(preferredEnv);
    return {
      valid: false,
      accountName: result.accountName,
      merchantKey: result.merchantKey,
      payModeLabel: result.payModeLabel,
      suggestedEnvironment: detectedEnv,
      message: `These keys are valid for ${detectedLabel} mode, not ${preferredLabel}. Switch mode to save.`,
    };
  }

  return result;
}

export function razorpayKeyEnvironment(keyId) {
  return keyEnvironment(String(keyId ?? "").trim());
}

export function resolveRazorpayCheckoutMethod(paymentMode) {
  const key = String(paymentMode ?? "upi").trim().toLowerCase();
  if (key === "all" || key === "any") return null;
  return RAZORPAY_CHECKOUT_METHOD_MAP[key] ?? null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function razorpayRequest(integration, path, { method = "GET", body } = {}) {
  const auth = Buffer.from(`${integration.merchantKey}:${integration.salt}`).toString("base64");
  const response = await fetch(`${RAZORPAY_API}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${auth}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text };
  }

  if (!response.ok) {
    const message =
      payload?.error?.description ||
      payload?.message ||
      `Razorpay request failed (${response.status}).`;
    throw new Error(message);
  }

  return payload;
}

export async function getRazorpayIntegrationForShop(shop) {
  const prisma = (await import("../db.server.js")).default;
  const shopDomain = normalizeShopDomain(shop);

  return prisma.paymentProcessorIntegration.findUnique({
    where: {
      shop_processor: {
        shop: shopDomain,
        processor: "razorpay",
      },
    },
  });
}

export function createRazorpayReceiptId(prefix = "SCA") {
  const random = Math.floor(Math.random() * 10000)
    .toString()
    .padStart(4, "0");
  return `${prefix}${Date.now()}${random}`.slice(0, 40);
}

function normalizePhoneDigits(phone) {
  const raw = String(phone ?? "").trim();
  const digits = raw.replace(/\D/g, "");
  // Non-Indian numbers arrive as E.164 (+1…, +971…): keep the country code for Razorpay prefill.
  if (raw.startsWith("+") && !digits.startsWith("91") && digits.length >= 8) return `+${digits}`;
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

/**
 * Creates a Razorpay order and returns checkout options for Standard Checkout.
 */
export async function createRazorpayCheckout({
  shop,
  amountMinor,
  customer,
  paymentMode = "upi",
  returnUrls,
}) {
  const integration = await getRazorpayIntegrationForShop(shop);
  if (!integration?.merchantKey || !integration?.salt) {
    return { ok: false, error: "Razorpay is not configured for this store." };
  }

  if (!integration.enabled) {
    return {
      ok: false,
      error: "Razorpay is turned off. Enable it under Payment processors in the app admin.",
    };
  }

  const amount = Math.round(Number(amountMinor) || 0);
  if (amount <= 0) {
    return { ok: false, error: "Invalid payment amount." };
  }

  const receipt = createRazorpayReceiptId();
  const shopDomain = normalizeShopDomain(shop);
  const checkoutMethod = resolveRazorpayCheckoutMethod(paymentMode);

  let order;
  try {
    order = await razorpayRequest(integration, "/v1/orders", {
      method: "POST",
      body: {
        amount,
        currency: "INR",
        receipt,
        notes: {
          shop: shopDomain,
          productinfo: String(customer?.productinfo ?? "Acme checkout").slice(0, 255),
        },
      },
    });
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not create Razorpay order.",
    };
  }

  const phone = normalizePhoneDigits(customer?.phone);
  const checkoutOptions = {
    key: integration.merchantKey,
    amount: order.amount,
    currency: order.currency || "INR",
    name: String(customer?.businessName ?? customer?.productinfo ?? "Checkout").slice(0, 120),
    description: String(customer?.productinfo ?? "Acme checkout").slice(0, 255),
    order_id: order.id,
    prefill: {
      name: String(customer?.firstname ?? "Customer").slice(0, 120),
      email: String(customer?.email ?? "").trim() || undefined,
      contact: phone.length === 10 || phone.startsWith("+") ? phone : undefined,
    },
    theme: { color: "#0F4C81" },
  };

  if (checkoutMethod) {
    checkoutOptions.method = checkoutMethod;
  }

  // Path 6: if Checkout redirects (or handler never fires), return URL can complete the order.
  const callbackBase = String(returnUrls?.success ?? "").trim();
  if (callbackBase) {
    try {
      const callbackUrl = new URL(callbackBase);
      callbackUrl.searchParams.set("order_id", order.id);
      callbackUrl.searchParams.set("txnid", order.id);
      checkoutOptions.callback_url = callbackUrl.toString();
    } catch {
      const join = callbackBase.includes("?") ? "&" : "?";
      checkoutOptions.callback_url = `${callbackBase}${join}order_id=${encodeURIComponent(order.id)}&txnid=${encodeURIComponent(order.id)}`;
    }
  }

  return {
    ok: true,
    txnid: order.id,
    orderId: order.id,
    keyId: integration.merchantKey,
    amount: order.amount,
    currency: order.currency || "INR",
    environment: integration.environment,
    paymentMode: checkoutMethod || "ALL",
    checkoutOptions,
  };
}

export function verifyRazorpayPaymentSignature({ orderId, paymentId, signature, secret }) {
  const expected = createHmac("sha256", String(secret ?? ""))
    .update(`${String(orderId ?? "")}|${String(paymentId ?? "")}`)
    .digest("hex");
  return expected === String(signature ?? "").trim();
}

async function fetchRazorpayPayment(integration, paymentId) {
  return razorpayRequest(integration, `/v1/payments/${encodeURIComponent(paymentId)}`);
}

async function fetchRazorpayOrderPayments(integration, orderId) {
  return razorpayRequest(
    integration,
    `/v1/orders/${encodeURIComponent(orderId)}/payments`,
  );
}

function isRazorpayPaymentCaptured(payment) {
  const status = String(payment?.status ?? "").trim().toLowerCase();
  return status === "captured" || status === "authorized";
}

function findCapturedPaymentInOrder(payload) {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  return items.find((payment) => isRazorpayPaymentCaptured(payment)) || null;
}

/**
 * Source of truth when Checkout.js never postMessages payment_id + signature:
 * ask Razorpay which payments exist on this order.
 */
export async function verifyRazorpayOrderByRetrieve({ shop, txnid }) {
  const integration = await getRazorpayIntegrationForShop(shop);
  if (!integration?.merchantKey || !integration?.salt) {
    return { ok: false, message: "Razorpay is not configured for this store." };
  }

  const orderId = String(txnid || "").trim();
  if (!orderId) {
    return { ok: false, message: "Missing Razorpay order id." };
  }

  try {
    const payments = await fetchRazorpayOrderPayments(integration, orderId);
    const payment = findCapturedPaymentInOrder(payments);
    if (!payment) {
      checkoutLog("razorpay.verify", "retrieve: no captured payment yet", {
        orderId,
        count: payments?.count ?? payments?.items?.length ?? 0,
      });
      return {
        ok: false,
        message: "Payment is not marked captured by Razorpay yet.",
      };
    }

    checkoutLog("razorpay.verify", "payment confirmed via order retrieve", {
      orderId,
      paymentId: payment.id,
      status: payment.status,
    });
    return { ok: true, source: "retrieve", payment };
  } catch (error) {
    checkoutError("razorpay.verify", "order payments retrieve failed", error, { orderId });
    return { ok: false, message: "Could not verify payment with Razorpay." };
  }
}

/**
 * Prefer SDK success + HMAC signature; always fall back to order payments retrieve.
 * Missing / malformed Checkout.js payloads must not block order create when money is captured.
 */
export async function confirmRazorpayPayment({ shop, txnid, paymentResult }) {
  const integration = await getRazorpayIntegrationForShop(shop);
  if (!integration?.merchantKey || !integration?.salt) {
    return { ok: false, message: "Razorpay is not configured for this store." };
  }

  const paymentMeta =
    paymentResult && typeof paymentResult === "object"
      ? /** @type {Record<string, unknown>} */ (paymentResult)
      : {};

  const orderId = String(paymentMeta.razorpay_order_id ?? txnid ?? "").trim();
  const paymentId = String(paymentMeta.razorpay_payment_id ?? "").trim();
  const signature = String(paymentMeta.razorpay_signature ?? "").trim();

  if (orderId && paymentId && signature) {
    if (
      !verifyRazorpayPaymentSignature({
        orderId,
        paymentId,
        signature,
        secret: integration.salt,
      })
    ) {
      checkoutError("razorpay.confirm", "signature mismatch — falling back to retrieve", null, {
        orderId,
        paymentId,
      });
    } else {
      try {
        const payment = await fetchRazorpayPayment(integration, paymentId);
        if (isRazorpayPaymentCaptured(payment)) {
          checkoutLog("razorpay.confirm", "SDK signature + payment fetch confirmed", {
            orderId,
            paymentId,
            status: payment.status,
          });
          return { ok: true, source: "signature+fetch", payment };
        }
        checkoutLog("razorpay.confirm", "signature ok but not captured yet — retrieve order", {
          orderId,
          paymentId,
          status: payment?.status,
        });
      } catch (error) {
        checkoutError("razorpay.confirm", "payment fetch failed — retrieve order", error, {
          orderId,
          paymentId,
        });
      }
    }
  } else {
    checkoutLog("razorpay.confirm", "SDK signal missing — confirming via order retrieve", {
      orderId: orderId || txnid,
      hasPayload: Boolean(paymentResult && typeof paymentResult === "object"),
      hasPaymentId: Boolean(paymentId),
      hasSignature: Boolean(signature),
    });
  }

  return verifyRazorpayOrderByRetrieve({
    shop,
    txnid: orderId || txnid,
  });
}

/**
 * UPI / mobile flows often close Checkout before status settles — retry like Easebuzz.
 */
export async function confirmRazorpayPaymentWithRetry(
  params,
  { attempts = 5, delayMs = 1500 } = {},
) {
  let lastResult = { ok: false, message: "Could not verify payment with Razorpay." };

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    checkoutLog("razorpay.confirm", `attempt ${attempt + 1}/${attempts}`, {
      txnid: params.txnid,
    });
    lastResult = await confirmRazorpayPayment(params);
    if (lastResult.ok) return lastResult;

    const message = String(lastResult.message || "").toLowerCase();
    const retriable =
      message.includes("not marked captured") ||
      message.includes("could not verify") ||
      message.includes("missing razorpay");

    if (!retriable || attempt >= attempts - 1) {
      return lastResult;
    }

    await sleep(delayMs);
  }

  return lastResult;
}

/**
 * Razorpay webhook body signature: HMAC-SHA256(rawBody, webhook_secret) hex digest.
 * @see https://razorpay.com/docs/webhooks/validate-test/
 */
export function verifyRazorpayWebhookSignature({ rawBody, signature, secret }) {
  const expected = createHmac("sha256", String(secret ?? ""))
    .update(String(rawBody ?? ""))
    .digest("hex");
  return expected === String(signature ?? "").trim();
}

/**
 * Pull order id + payment id from payment.captured / order.paid webhook payloads.
 * @param {unknown} body
 */
export function parseRazorpayWebhookPaymentEvent(body) {
  const root = body && typeof body === "object" ? /** @type {Record<string, unknown>} */ (body) : {};
  const event = String(root.event || "").trim().toLowerCase();
  const payload = root.payload && typeof root.payload === "object"
    ? /** @type {Record<string, unknown>} */ (root.payload)
    : {};

  const paymentEntity =
    payload.payment && typeof payload.payment === "object"
      ? /** @type {Record<string, unknown>} */ (payload.payment).entity
      : null;
  const payment =
    paymentEntity && typeof paymentEntity === "object"
      ? /** @type {Record<string, unknown>} */ (paymentEntity)
      : null;

  const orderEntity =
    payload.order && typeof payload.order === "object"
      ? /** @type {Record<string, unknown>} */ (payload.order).entity
      : null;
  const order =
    orderEntity && typeof orderEntity === "object"
      ? /** @type {Record<string, unknown>} */ (orderEntity)
      : null;

  const orderId = String(payment?.order_id || order?.id || "").trim();
  const paymentId = String(payment?.id || "").trim();
  const paymentStatus = String(payment?.status || "").trim().toLowerCase();
  const shopNote = String(
    (payment?.notes && typeof payment.notes === "object"
      ? /** @type {Record<string, unknown>} */ (payment.notes).shop
      : null) ||
      (order?.notes && typeof order.notes === "object"
        ? /** @type {Record<string, unknown>} */ (order.notes).shop
        : null) ||
      "",
  ).trim();

  return {
    event,
    orderId,
    paymentId,
    paymentStatus,
    shopNote,
    isCaptureEvent:
      event === "payment.captured" ||
      event === "order.paid" ||
      paymentStatus === "captured" ||
      paymentStatus === "authorized",
  };
}
