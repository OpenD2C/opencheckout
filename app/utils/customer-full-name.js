/**
 * Full-name helpers for checkout customer details + Shopify mailing addresses.
 * Shopify drops shipping when lastName is empty — always provide a non-empty lastName.
 */

export const FULL_NAME_HINT = "Enter full name (first and last name)";

/** True when the string has at least two whitespace-separated parts. */
export function hasFirstAndLastName(fullName) {
  const parts = String(fullName || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return parts.length >= 2;
}

/**
 * Split a display name into Shopify first/last.
 * Missing last name becomes "-" so orderCreate keeps the address.
 *
 * @param {string | null | undefined} fullName
 * @param {{ emptyFirstName?: string }} [opts]
 * @returns {{ firstName: string; lastName: string }}
 */
export function splitFullNameForShopify(fullName, opts = {}) {
  const emptyFirst = opts.emptyFirstName ?? "Customer";
  const trimmed = String(fullName || "").trim();
  if (!trimmed) return { firstName: emptyFirst, lastName: "-" };
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return { firstName: parts[0], lastName: "-" };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}
