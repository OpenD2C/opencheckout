/**
 * True when email is the generated checkout fallback (not a real customer inbox).
 * @param {string | null | undefined} email
 */
export function isAcmeCheckoutFallbackEmail(email) {
  const value = String(email || "").trim().toLowerCase();
  return Boolean(value) && /^checkout\+\d+@acme\.app$/.test(value);
}

/**
 * Prefer a real customer email from the saved address over the checkout fallback.
 *
 * @param {{
 *   payloadEmail?: string | null;
 *   addressEmail?: string | null;
 *   customerEmail?: string | null;
 * }} params
 */
export function resolveCheckoutCustomerEmail({ payloadEmail, addressEmail, customerEmail }) {
  const fromPayload = String(payloadEmail || "").trim();
  if (fromPayload && !isAcmeCheckoutFallbackEmail(fromPayload)) {
    return fromPayload;
  }

  const fromAddress = String(addressEmail || "").trim();
  if (fromAddress) return fromAddress;

  const fromCustomer = String(customerEmail || "").trim();
  if (fromCustomer) return fromCustomer;

  return fromPayload || undefined;
}

/**
 * @param {{
 *   payloadName?: string | null;
 *   addressFullName?: string | null;
 * }} params
 */
export function resolveCheckoutCustomerName({ payloadName, addressFullName }) {
  const fromPayload = String(payloadName || "").trim();
  if (fromPayload && fromPayload !== "Customer") return fromPayload;

  const fromAddress = String(addressFullName || "").trim();
  if (fromAddress) return fromAddress;

  return fromPayload || "Customer";
}
