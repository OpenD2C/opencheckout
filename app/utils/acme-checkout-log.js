const PREFIX = "[Acme/Checkout]";

const REDACT_KEYS = new Set([
  "salt",
  "accessToken",
  "access_token",
  "accessKey",
  "access_key",
  "hash",
  "merchantKey",
  "merchant_key",
]);

function safeSerialize(value, depth = 0) {
  if (depth > 4) return "[max depth]";
  if (value == null) return value;
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => safeSerialize(item, depth + 1));
  }

  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (REDACT_KEYS.has(key)) {
      out[key] = "[redacted]";
    } else {
      out[key] = safeSerialize(val, depth + 1);
    }
  }
  return out;
}

/**
 * @param {string} scope
 * @param {string} message
 * @param {unknown} [data]
 */
export function checkoutLog(scope, message, data) {
  if (data !== undefined) {
    console.log(`${PREFIX} [${scope}] ${message}`, safeSerialize(data));
  } else {
    console.log(`${PREFIX} [${scope}] ${message}`);
  }
}

/**
 * @param {string} scope
 * @param {string} message
 * @param {unknown} [error]
 * @param {unknown} [data]
 */
export function checkoutError(scope, message, error, data) {
  const errPayload =
    error instanceof Error
      ? { name: error.name, message: error.message, stack: error.stack }
      : error;

  if (data !== undefined) {
    console.error(`${PREFIX} [${scope}] ${message}`, {
      error: errPayload,
      context: safeSerialize(data),
    });
  } else {
    console.error(`${PREFIX} [${scope}] ${message}`, errPayload);
  }
}
