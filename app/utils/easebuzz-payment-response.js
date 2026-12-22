/** Easebuzz sometimes sends these string values in `error` even when payment succeeded. */
const EASEBUZZ_NON_ERROR_STRINGS = new Set([
  "",
  "false",
  "0",
  "no",
  "na",
  "n/a",
  "null",
  "undefined",
  "none",
]);

const FAILURE_STATUS_VALUES = new Set([
  "failure",
  "failed",
  "cancelled",
  "canceled",
  "usercancelled",
  "user_cancelled",
  "dropped",
  "bounced",
  "timeout",
  "aborted",
  "pending",
]);

function isEasebuzzErrorString(value) {
  if (typeof value !== "string") return false;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return false;
  if (normalized.includes("successful")) return false;
  return !EASEBUZZ_NON_ERROR_STRINGS.has(normalized);
}

function isPaidStatusValue(value) {
  const statusStr = String(value ?? "").trim().toLowerCase();
  return (
    statusStr === "success" ||
    statusStr === "successful" ||
    statusStr === "paid" ||
    statusStr === "captured" ||
    statusStr === "completed" ||
    value === 1 ||
    value === "1" ||
    value === true
  );
}

/**
 * @param {unknown} paymentResult
 */
export function isEasebuzzSdkPaymentFailure(paymentResult) {
  if (!paymentResult || typeof paymentResult !== "object") return true;

  const payload = /** @type {Record<string, unknown>} */ (paymentResult);
  const statusStr = String(payload.status ?? "")
    .trim()
    .toLowerCase()
    .replace(/_/g, "");

  if (FAILURE_STATUS_VALUES.has(statusStr)) {
    return true;
  }

  if (payload.error === true) {
    return true;
  }

  if (isEasebuzzErrorString(payload.error)) {
    return true;
  }

  return false;
}

/**
 * Only true when Easebuzz explicitly reports payment captured (status === success).
 * @param {unknown} paymentResult
 * @param {string} [expectedTxnid]
 */
export function isEasebuzzSdkPaymentSuccess(paymentResult, expectedTxnid) {
  if (!paymentResult || typeof paymentResult !== "object") return false;
  if (isEasebuzzSdkPaymentFailure(paymentResult)) return false;

  const payload = /** @type {Record<string, unknown>} */ (paymentResult);
  const txnid = String(payload.txnid ?? "").trim();

  if (expectedTxnid && txnid !== String(expectedTxnid).trim()) {
    return false;
  }

  return isPaidStatusValue(payload.status);
}

/**
 * Parse Easebuzz Checkout v2 `onResponse` payload (inner iframe `data` field).
 * @param {unknown} response
 * @returns {{ status: "success" | "failure" | "unknown"; data: Record<string, unknown> | null }}
 */
export function parseEasebuzzPaymentResponse(response) {
  if (response == null || typeof response !== "object") {
    return { status: "unknown", data: null };
  }

  const root = /** @type {Record<string, unknown>} */ (response);

  if (isEasebuzzSdkPaymentFailure(root)) {
    return { status: "failure", data: root };
  }

  const nested =
    root.data && typeof root.data === "object" && !Array.isArray(root.data)
      ? /** @type {Record<string, unknown>} */ (root.data)
      : null;

  const payload = nested ? { ...root, ...nested } : root;

  if (isEasebuzzSdkPaymentSuccess(payload)) {
    return { status: "success", data: payload };
  }

  const statusRaw =
    payload.status ??
    payload.payment_status ??
    payload.paymentStatus ??
    payload.result;

  if (statusRaw != null) {
    return classifyByStatusValue(statusRaw, payload);
  }

  return { status: "unknown", data: payload };
}

/**
 * @param {unknown} statusRaw
 * @param {Record<string, unknown>} payload
 */
function classifyByStatusValue(statusRaw, payload) {
  const statusStr = String(statusRaw).trim().toLowerCase();

  if (isPaidStatusValue(statusRaw)) {
    return { status: "success", data: payload };
  }

  if (
    statusStr === "failure" ||
    statusStr === "failed" ||
    statusStr === "cancelled" ||
    statusStr === "canceled" ||
    statusStr === "usercancelled" ||
    statusStr === "user_cancelled" ||
    statusStr === "dropped" ||
    statusStr === "bounced"
  ) {
    return { status: "failure", data: payload };
  }

  return { status: "unknown", data: payload };
}
