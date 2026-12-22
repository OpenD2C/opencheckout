import { createHash } from "node:crypto";
import {
  isEasebuzzSdkPaymentFailure,
  isEasebuzzSdkPaymentSuccess,
} from "../utils/easebuzz-payment-response";
import { checkoutLog, checkoutError } from "../utils/acme-checkout-log";

const PAYMENT_BASE = {
  test: "https://testpay.easebuzz.in/",
  production: "https://pay.easebuzz.in/",
};

/**
 * The Transaction Retrieve ("source of truth" status check) API lives on a different
 * host than payment initiation — hitting pay.easebuzz.in for it silently returns a
 * generic {status:false, msg:"Something went wrong."} instead of a 404, which made every
 * retrieve-based verification look like a failure even for genuinely successful payments.
 */
const DASHBOARD_BASE = {
  test: "https://testdashboard.easebuzz.in/",
  production: "https://dashboard.easebuzz.in/",
};

function normalizeEnvironment(environment) {
  return environment === "production" ? "production" : "test";
}

function buildInitiateHash(params, salt) {
  const fields = [
    "key",
    "txnid",
    "amount",
    "productinfo",
    "firstname",
    "email",
    "udf1",
    "udf2",
    "udf3",
    "udf4",
    "udf5",
    "udf6",
    "udf7",
    "udf8",
    "udf9",
    "udf10",
  ];
  const sequence = fields.map((field) => params[field] ?? "").join("|");
  return createHash("sha512").update(`${sequence}|${salt}`).digest("hex").toLowerCase();
}

async function postForm(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams(body).toString(),
  });

  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return { status: 0, data: text };
  }
}

function isEasebuzzSuccess(status) {
  return status === 1 || status === true || status === "1";
}

function responseMessage(payload) {
  if (!payload || typeof payload !== "object") return "";
  return String(
    payload.msg ??
      payload.error_desc ??
      payload.error ??
      (typeof payload.data === "string" ? payload.data : "") ??
      "",
  ).trim();
}

function extractMerchantAccountName(payload, merchantKey) {
  if (!payload || typeof payload !== "object") return null;

  const directCandidates = [
    payload.merchant_name,
    payload.business_name,
    payload.account_name,
    payload.merchantName,
    payload.data?.merchant_name,
    payload.data?.business_name,
    payload.data?.account_name,
    payload.data?.merchantName,
    payload.data?.name,
  ].filter((value) => typeof value === "string" && value.trim());

  if (directCandidates.length > 0) {
    return directCandidates[0].trim();
  }

  const message = String(
    payload.error_desc ?? payload.error ?? payload.msg ?? payload.data ?? "",
  );
  const namedMatch = message.match(
    /(?:merchant|account|business)\s*(?:name)?\s*[:=-]\s*([^.,\n]+)/i,
  );
  if (namedMatch?.[1]) {
    return namedMatch[1].trim();
  }

  return null;
}

function isCredentialFailure(message) {
  const normalized = message.toLowerCase();
  return (
    normalized.includes("hash") ||
    normalized.includes("salt") ||
    normalized.includes("invalid key") ||
    normalized.includes("invalid merchant") ||
    normalized.includes("authentication") ||
    normalized.includes("unauthorized")
  );
}

async function probeEasebuzzCredentials(merchantKey, merchantSalt, env) {
  const txnid = `SCAVERIFY${Date.now()}${Math.floor(Math.random() * 1000)}`;

  const initiateParams = {
    key: merchantKey,
    txnid,
    amount: "1.0",
    productinfo: "Credential verification",
    firstname: "Acme",
    email: "verify@example.com",
    phone: "9999999999",
    surl: "https://example.com/easebuzz/success",
    furl: "https://example.com/easebuzz/failure",
    udf1: "",
    udf2: "",
    udf3: "",
    udf4: "",
    udf5: "",
    udf6: "",
    udf7: "",
    udf8: "",
    udf9: "",
    udf10: "",
  };
  initiateParams.hash = buildInitiateHash(initiateParams, merchantSalt);

  const initiateUrl = `${PAYMENT_BASE[env]}payment/initiateLink`;
  let initiateResponse;
  try {
    initiateResponse = await postForm(initiateUrl, initiateParams);
  } catch (error) {
    return {
      valid: false,
      accountName: null,
      message: `Could not reach Easebuzz (${env === "production" ? "Production" : "Test"}). Check your network and try again.`,
    };
  }
  const initiateMessage = responseMessage(initiateResponse);

  const payModeLabel = env === "production" ? "Production" : "Test";

  if (isEasebuzzSuccess(initiateResponse?.status)) {
    const businessName = extractMerchantAccountName(initiateResponse, merchantKey);
    return {
      valid: true,
      merchantKey,
      payModeLabel,
      businessName,
      accountName: businessName || `${payModeLabel} · ${merchantKey}`,
      message: `Verified for ${payModeLabel} mode.`,
    };
  }

  return {
    valid: false,
    accountName: null,
    merchantKey: null,
    payModeLabel: null,
    businessName: null,
    message:
      initiateMessage ||
      `Invalid for ${payModeLabel} mode.`,
  };
}

/**
 * Validates Easebuzz key + salt. Tries the selected pay mode, then the other
 * mode when the first fails with an invalid-key style response.
 */
export async function validateEasebuzzCredentials({ key, salt, environment }) {
  const merchantKey = String(key ?? "").trim();
  const merchantSalt = String(salt ?? "").trim();
  const preferredEnv = normalizeEnvironment(environment);

  if (!merchantKey || !merchantSalt) {
    return {
      valid: false,
      accountName: null,
      message: "Merchant key and salt are required.",
    };
  }

  const primary = await probeEasebuzzCredentials(merchantKey, merchantSalt, preferredEnv);
  if (primary.valid) {
    return primary;
  }

  const alternateEnv = preferredEnv === "production" ? "test" : "production";
  const alternate = await probeEasebuzzCredentials(merchantKey, merchantSalt, alternateEnv);
  const alternateLabel = alternateEnv === "production" ? "Production" : "Test";
  const preferredLabel = preferredEnv === "production" ? "Production" : "Test";

  if (alternate.valid) {
    return {
      valid: false,
      accountName: alternate.accountName,
      merchantKey: alternate.merchantKey,
      payModeLabel: alternate.payModeLabel,
      businessName: alternate.businessName,
      suggestedEnvironment: alternateEnv,
      message: `These keys are valid for ${alternateLabel} mode, not ${preferredLabel}. Switch pay mode to save.`,
    };
  }

  return {
    valid: false,
    accountName: null,
    message: primary.message || alternate.message || "Invalid merchant key or salt.",
  };
}

export function easebuzzPayMode(environment) {
  return normalizeEnvironment(environment) === "production" ? "production" : "test";
}

export function getEasebuzzPaymentBase(environment) {
  return PAYMENT_BASE[normalizeEnvironment(environment)];
}

/** Cart amounts are stored in minor units (paise); Easebuzz expects rupees as a decimal string. */
export function formatAmountInrFromMinor(amountMinor) {
  const paise = Math.max(0, Math.round(Number(amountMinor) || 0));
  const rupees = Math.floor(paise / 100);
  const frac = paise % 100;
  return `${rupees}.${String(frac).padStart(2, "0")}`;
}

export function createEasebuzzTxnId(prefix = "SCA") {
  const random = Math.floor(Math.random() * 10000)
    .toString()
    .padStart(4, "0");
  return `${prefix}${Date.now()}${random}`.slice(0, 30);
}

function extractAccessKey(initiateResponse) {
  if (!isEasebuzzSuccess(initiateResponse?.status)) return null;
  const data = initiateResponse?.data;
  if (typeof data === "string" && data.trim()) return data.trim();
  if (data && typeof data === "object") {
    const key = data.access_key ?? data.accessKey ?? data.token;
    return typeof key === "string" && key.trim() ? key.trim() : null;
  }
  return null;
}

function extractUpiIntentUri(payload) {
  if (!payload || typeof payload !== "object") return null;
  const candidates = [
    payload.intent_uri,
    payload.intentUri,
    payload.upi_uri,
    payload.upiUri,
    payload.deep_link,
    payload.deepLink,
    payload.data?.intent_uri,
    payload.data?.upi_uri,
    payload.data?.intent_url,
    payload.data?.upi_intent,
    typeof payload.data === "string" && payload.data.startsWith("upi://") ? payload.data : null,
  ].filter((value) => typeof value === "string" && value.trim());
  const uri = candidates[0]?.trim();
  return uri?.startsWith("upi://") ? uri : null;
}

/**
 * Easebuzz productinfo / firstname allow: letters, numbers, hyphen, space, pipe.
 * @see https://docs.easebuzz.in — Match pattern ^[a-zA-Z0-9-\s\|-]*$
 */
function sanitizeEasebuzzText(value, fallback, maxLen) {
  const cleaned = String(value ?? "")
    .normalize("NFKD")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/[^a-zA-Z0-9| -]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}

export function sanitizeEasebuzzEmail(value) {
  const email = String(value ?? "").trim().toLowerCase().slice(0, 80);
  if (/^[\w.+-]+@[\w-]+(\.[\w-]{2,})+$/.test(email)) return email;
  return "customer@checkout.local";
}

function sanitizeEasebuzzPhone(value) {
  const digits = String(value ?? "").replace(/\D/g, "").slice(-10);
  return digits.length === 10 ? digits : "9999999999";
}

/**
 * Calls Easebuzz Initiate Payment API and returns an access key for hosted checkout.
 */
export async function initiateEasebuzzPayment({
  merchantKey,
  salt,
  environment,
  amountMinor,
  txnid,
  productinfo,
  firstname,
  email,
  phone,
  surl,
  furl,
  showPaymentMode,
  requestFlow,
}) {
  const env = normalizeEnvironment(environment);
  const base = PAYMENT_BASE[env];

  const params = {
    key: merchantKey,
    txnid: String(txnid || "").trim().slice(0, 40),
    amount: formatAmountInrFromMinor(amountMinor),
    productinfo: sanitizeEasebuzzText(productinfo, "Order", 100),
    firstname: sanitizeEasebuzzText(firstname, "Customer", 50),
    email: sanitizeEasebuzzEmail(email),
    phone: sanitizeEasebuzzPhone(phone),
    surl,
    furl,
    udf1: "",
    udf2: "",
    udf3: "",
    udf4: "",
    udf5: "",
    udf6: "",
    udf7: "",
    udf8: "",
    udf9: "",
    udf10: "",
  };

  if (showPaymentMode) params.show_payment_mode = showPaymentMode;
  if (requestFlow) params.request_flow = requestFlow;

  params.hash = buildInitiateHash(params, salt);

  let initiateResponse;
  try {
    initiateResponse = await postForm(`${base}payment/initiateLink`, params);
  } catch {
    return { ok: false, message: "Could not reach Easebuzz. Try again." };
  }

  const accessKey = extractAccessKey(initiateResponse);
  if (!accessKey) {
    return {
      ok: false,
      message: responseMessage(initiateResponse) || "Failed to start Easebuzz payment.",
    };
  }

  return {
    ok: true,
    accessKey,
    txnid,
    environment: env,
    paymentBase: base,
    hostedPayUrl: `${base}pay/${accessKey}`,
    iframePayUrl: `${base}v2/pay/${accessKey}?iframe=true`,
  };
}

export function buildEasebuzzIframePayUrl(paymentBase, accessKey) {
  const base = paymentBase.endsWith("/") ? paymentBase : `${paymentBase}/`;
  return `${base}v2/pay/${encodeURIComponent(accessKey)}?iframe=true`;
}

async function tryEasebuzzUpiIntent({ paymentBase, accessKey, upiApp }) {
  const payerApp =
    upiApp === "gpay" || upiApp === "googlepay" || upiApp === "tez" ? "googlepay" : upiApp;
  const endpoints = [
    "payment/upi/v1/intent/initiate",
    "payment/v1/upi/intent/initiate",
    "payment/upi/intent/initiate",
    "payment/seamless/upi/intent",
  ];

  for (const path of endpoints) {
    try {
      const result = await postForm(`${paymentBase}${path}`, {
        access_key: accessKey,
        upi_app: payerApp,
        payer_app: payerApp,
        handle: payerApp,
      });
      const upiUri = extractUpiIntentUri(result);
      if (upiUri) return { upiUri, endpoint: path };
    } catch {
      // try next endpoint
    }
  }
  return null;
}

function buildEasebuzzUpiHostedUrl(hostedPayUrl, upiApp) {
  try {
    const url = new URL(hostedPayUrl);
    url.searchParams.set("checkout_type", "upi");
    if (upiApp === "gpay" || upiApp === "googlepay" || upiApp === "tez") {
      url.searchParams.set("upi_app", "googlepay");
    }
    return url.toString();
  } catch {
    return hostedPayUrl;
  }
}

const PAYMENT_MODE_MAP = {
  upi: "UPI",
  gpay: "UPI",
  cards: "CC,DC",
  cc: "CC,DC",
  dc: "CC,DC",
  wallet: "MWALLET",
  wallets: "MWALLET",
  mwallet: "MWALLET",
  paylater: "PAYLATER",
  bnpl: "PAYLATER",
};

function resolveShowPaymentMode(paymentMode) {
  const key = String(paymentMode ?? "upi").trim().toLowerCase();
  if (key === "all" || key === "any") return null;
  return PAYMENT_MODE_MAP[key] ?? null;
}

/**
 * Starts Easebuzz checkout (iframe v2) for a shop using saved credentials.
 */
export async function createEasebuzzCheckout({
  shop,
  amountMinor,
  customer,
  paymentMode = "upi",
  returnUrls,
}) {
  const integration = await getEasebuzzIntegrationForShop(shop);
  if (!integration?.merchantKey || !integration?.salt) {
    return { ok: false, error: "Easebuzz is not configured for this store." };
  }

  if (!integration.enabled) {
    return {
      ok: false,
      error: "Easebuzz is turned off. Enable it under Payment processors in the app admin.",
    };
  }

  const amount = Math.round(Number(amountMinor) || 0);
  if (amount <= 0) {
    return { ok: false, error: "Invalid payment amount." };
  }

  const showPaymentMode = resolveShowPaymentMode(paymentMode);
  const txnid = createEasebuzzTxnId();

  // Stamp txnid onto return URLs so /checkout/easebuzz/return can complete the order
  // server-side even when the SDK onResponse never fires (5 OR 6).
  const withTxnid = (url) => {
    try {
      const u = new URL(String(url || "").trim());
      u.searchParams.set("txnid", txnid);
      return u.toString();
    } catch {
      const base = String(url || "").trim();
      const join = base.includes("?") ? "&" : "?";
      return `${base}${join}txnid=${encodeURIComponent(txnid)}`;
    }
  };

  const initiated = await initiateEasebuzzPayment({
    merchantKey: integration.merchantKey,
    salt: integration.salt,
    environment: integration.environment,
    amountMinor: amount,
    txnid,
    productinfo: customer?.productinfo ?? "Acme checkout",
    firstname: customer?.firstname,
    email: customer?.email,
    phone: customer?.phone,
    surl: withTxnid(returnUrls.success),
    furl: withTxnid(returnUrls.failure),
    showPaymentMode: showPaymentMode || undefined,
  });

  if (!initiated.ok) {
    return { ok: false, error: initiated.message };
  }

  const iframePayUrl =
    initiated.iframePayUrl ??
    buildEasebuzzIframePayUrl(initiated.paymentBase, initiated.accessKey);

  return {
    ok: true,
    txnid,
    accessKey: initiated.accessKey,
    merchantKey: integration.merchantKey,
    iframePayUrl,
    hostedPayUrl: initiated.hostedPayUrl,
    environment: initiated.environment,
    paymentMode: showPaymentMode || "ALL",
  };
}

/** @deprecated Use createEasebuzzCheckout */
export async function createEasebuzzUpiCheckout(args) {
  return createEasebuzzCheckout({ ...args, paymentMode: args.upiApp ?? "upi" });
}

export function resolveAppBaseUrl(request) {
  const fromEnv = process.env.SHOPIFY_APP_URL?.trim();
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  return new URL(request.url).origin;
}

export async function getEasebuzzIntegrationForShop(shop) {
  const prisma = (await import("../db.server.js")).default;
  let domain = String(shop || "").trim().toLowerCase();
  if (domain && !domain.includes(".")) {
    domain = `${domain}.myshopify.com`;
  }

  return prisma.paymentProcessorIntegration.findUnique({
    where: {
      shop_processor: {
        shop: domain,
        processor: "easebuzz",
      },
    },
  });
}

function buildTransactionRetrieveHash({ key, txnid, amount, email, phone, salt }) {
  const normalizedEmail = sanitizeEasebuzzEmail(email);
  const sequence = [key, txnid, amount, normalizedEmail, phone, salt].join("|");
  return createHash("sha512").update(sequence).digest("hex").toLowerCase();
}

/** Reverse hash per Easebuzz docs: salt|status|udf10…udf1|email|firstname|productinfo|amount|txnid|key */
function buildEasebuzzReverseHash(paymentResult, salt) {
  const fields = [
    "udf10",
    "udf9",
    "udf8",
    "udf7",
    "udf6",
    "udf5",
    "udf4",
    "udf3",
    "udf2",
    "udf1",
    "email",
    "firstname",
    "productinfo",
    "amount",
    "txnid",
    "key",
  ];
  const status = String(paymentResult.status ?? "");
  let sequence = `${salt}|${status}`;
  for (const field of fields) {
    sequence += `|${paymentResult[field] ?? ""}`;
  }
  return createHash("sha512").update(sequence).digest("hex").toLowerCase();
}

function verifyEasebuzzResponseHash(paymentResult, salt) {
  const expected = String(paymentResult?.hash ?? "").trim().toLowerCase();
  if (!expected) return false;
  const computed = buildEasebuzzReverseHash(paymentResult, salt);
  return computed === expected;
}

function amountCandidatesForRetrieve(amountMinor, paymentResult) {
  const fromSdk = String(paymentResult?.amount ?? "").trim();
  const fromMinor = formatAmountInrFromMinor(amountMinor);
  const paise = Math.max(0, Math.round(Number(amountMinor) || 0)) % 100;
  // Easebuzz stores 10-paise steps as .x (e.g. 2075.7), not .x0 (2075.70) — try .x first.
  const isTenPaiseStep = paise !== 0 && paise % 10 === 0;

  const ordered = [];
  const seen = new Set();
  const add = (value) => {
    const amount = String(value ?? "").trim();
    if (!amount || seen.has(amount)) return;
    seen.add(amount);
    ordered.push(amount);
  };

  if (fromMinor.includes(".")) {
    const [whole, frac] = fromMinor.split(".");
    const padded = `${whole}.${frac.padEnd(2, "0")}`;
    const stripped = `${whole}.${frac.replace(/0+$/, "") || "0"}`;

    if (isTenPaiseStep) {
      add(stripped);
      add(padded);
      add(fromSdk);
    } else {
      add(fromSdk);
      add(fromMinor);
      add(fromMinor.replace(/\.00$/, ".0"));
      add(padded);
      add(stripped);
    }
  } else {
    add(fromSdk);
    add(fromMinor);
  }

  return ordered;
}

function isPaidStatusValue(value) {
  const normalized = String(value ?? "").trim().toLowerCase();
  return (
    normalized === "success" ||
    normalized === "successful" ||
    normalized === "paid" ||
    normalized === "captured" ||
    normalized === "completed" ||
    value === 1 ||
    value === "1" ||
    value === true
  );
}

function isEasebuzzTransactionPaid(payload) {
  if (!payload || typeof payload !== "object") return false;

  const candidates = [
    payload.status,
    payload.payment_status,
    payload.paymentStatus,
  ];

  if (payload.data && typeof payload.data === "object") {
    const data = payload.data;
    candidates.push(data.status, data.payment_status, data.paymentStatus);
    if (data.txnid || data.easepayid) {
      candidates.push("success");
    }
  }

  if (payload.msg && typeof payload.msg === "object" && !Array.isArray(payload.msg)) {
    candidates.push(payload.msg.status, payload.msg.payment_status);
  }

  if (Array.isArray(payload.msg)) {
    for (const entry of payload.msg) {
      if (entry && typeof entry === "object") {
        candidates.push(entry.status, entry.payment_status);
      }
    }
  }

  for (const value of candidates) {
    if (isPaidStatusValue(value)) return true;
  }

  return false;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Confirms payment with Easebuzz Transaction Retrieve API (source of truth).
 */
async function tryEasebuzzTransactionRetrieve({
  integration,
  txnid,
  amount,
  email,
  phone,
}) {
  const base = DASHBOARD_BASE[normalizeEnvironment(integration.environment)];
  const phoneDigits = String(phone ?? "").replace(/\D/g, "").slice(-10);

  const params = {
    key: integration.merchantKey,
    txnid: String(txnid || "").trim(),
    amount,
    email: sanitizeEasebuzzEmail(email),
    phone: phoneDigits.length === 10 ? phoneDigits : "9999999999",
  };

  params.hash = buildTransactionRetrieveHash({
    ...params,
    salt: integration.salt,
  });

  const response = await postForm(`${base}transaction/v1/retrieve`, params);

  checkoutLog("easebuzz.verify", "retrieve attempt", {
    txnid,
    amount,
    apiStatus: response?.status,
    dataStatus:
      response?.data?.status ??
      (Array.isArray(response?.msg) ? response?.msg?.[0]?.status : response?.msg?.status),
  });

  if (!isEasebuzzSuccess(response?.status)) {
    return {
      ok: false,
      message: responseMessage(response) || "Payment verification failed.",
      response,
    };
  }

  const data = response?.data ?? response?.msg ?? response;
  if (!isEasebuzzTransactionPaid(data)) {
    return {
      ok: false,
      message: "Payment is not marked successful by Easebuzz yet.",
      response,
    };
  }

  return { ok: true, data, source: "retrieve" };
}

export async function verifyEasebuzzTransaction({
  shop,
  txnid,
  amountMinor,
  email,
  phone,
  paymentResult,
}) {
  const integration = await getEasebuzzIntegrationForShop(shop);
  if (!integration?.merchantKey || !integration?.salt) {
    return { ok: false, message: "Easebuzz is not configured for this store." };
  }

  const sdkEmail =
    paymentResult && typeof paymentResult === "object"
      ? sanitizeEasebuzzEmail(paymentResult.email)
      : "";
  const sdkPhone =
    paymentResult && typeof paymentResult === "object"
      ? String(paymentResult.phone ?? "").trim()
      : "";

  const resolveEmail = sdkEmail || sanitizeEasebuzzEmail(email);
  const resolvePhone = sdkPhone || String(phone ?? "").trim();

  const amounts = amountCandidatesForRetrieve(
    amountMinor,
    paymentResult && typeof paymentResult === "object" ? paymentResult : null,
  );

  let lastMessage = "Payment verification failed.";

  for (const amount of amounts) {
    try {
      const result = await tryEasebuzzTransactionRetrieve({
        integration,
        txnid,
        amount,
        email: resolveEmail,
        phone: resolvePhone,
      });
      if (result.ok) {
        checkoutLog("easebuzz.verify", "payment confirmed via retrieve", { txnid, amount });
        return result;
      }
      lastMessage = result.message || lastMessage;
    } catch (error) {
      checkoutError("easebuzz.verify", "retrieve request failed", error, { txnid, amount });
      lastMessage = "Could not verify payment with Easebuzz.";
    }
  }

  return { ok: false, message: lastMessage };
}

/**
 * Prefer SDK success + response hash; fall back to Transaction Retrieve API.
 */
export async function confirmEasebuzzPayment({
  shop,
  txnid,
  amountMinor,
  email,
  phone,
  paymentResult,
}) {
  const integration = await getEasebuzzIntegrationForShop(shop);
  if (!integration?.merchantKey || !integration?.salt) {
    return { ok: false, message: "Easebuzz is not configured for this store." };
  }

  // The SDK's postMessage payload is only ever a *hint* — it can be missing, malformed, or
  // wrong (e.g. the iframe closes before the callback fires) even when Easebuzz actually
  // captured the money. Never treat a missing/negative SDK signal as the final answer: the
  // only fast-path exit is a hash-verified explicit success. Everything else — missing
  // payload, ambiguous status, or an explicit failure/cancel signal — falls through to
  // Easebuzz's own Transaction Retrieve API, which is the sole source of truth.
  if (isEasebuzzSdkPaymentSuccess(paymentResult, txnid)) {
    const hasHash =
      paymentResult &&
      typeof paymentResult === "object" &&
      String(paymentResult.hash ?? "").trim();

    if (hasHash && verifyEasebuzzResponseHash(paymentResult, integration.salt)) {
      checkoutLog("easebuzz.confirm", "SDK success + response hash verified", {
        txnid,
        easepayid: paymentResult.easepayid,
        status: paymentResult.status,
      });
      return { ok: true, source: "sdk-hash", data: paymentResult };
    }

    checkoutLog("easebuzz.confirm", "SDK status success — confirming via retrieve API", {
      txnid,
    });
  } else {
    checkoutLog("easebuzz.confirm", "SDK signal missing/ambiguous/failure — confirming via retrieve API", {
      txnid,
      hasPayload: Boolean(paymentResult && typeof paymentResult === "object"),
      sdkStatus:
        paymentResult && typeof paymentResult === "object" ? paymentResult.status : undefined,
      sdkLooksLikeFailure: isEasebuzzSdkPaymentFailure(paymentResult),
    });
  }

  return verifyEasebuzzTransaction({
    shop,
    txnid,
    amountMinor,
    email,
    phone,
    paymentResult,
  });
}

/**
 * UPI / mobile flows often close the iframe before retrieve API shows success — retry briefly.
 */
export async function confirmEasebuzzPaymentWithRetry(
  params,
  { attempts = 5, delayMs = 1500 } = {},
) {
  let lastResult = { ok: false, message: "Could not verify payment with Easebuzz." };

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    checkoutLog("easebuzz.confirm", `attempt ${attempt + 1}/${attempts}`, { txnid: params.txnid });
    lastResult = await confirmEasebuzzPayment(params);
    if (lastResult.ok) return lastResult;

    const message = String(lastResult.message || "").toLowerCase();
    const retriable =
      message.includes("not marked successful") ||
      message.includes("verification failed") ||
      message.includes("something went wrong") ||
      message.includes("could not verify");

    if (!retriable || attempt >= attempts - 1) {
      return lastResult;
    }

    await sleep(delayMs);
  }

  return lastResult;
}
