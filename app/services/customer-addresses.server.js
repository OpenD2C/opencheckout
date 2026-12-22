import prisma from "../db.server.js";
import { normalizeShopDomain } from "./shopify-admin.server.js";
import { splitFullNameForShopify } from "../utils/customer-full-name.js";
import { importSharedAddressesIfMissing } from "./shared-addresses.server.js";

function titleCaseLabel(label) {
  const s = String(label || "").trim();
  if (!s) return "Address";
  const lower = s.toLowerCase();
  if (lower === "home" || lower === "work" || lower === "office" || lower === "other" || lower === "others") {
    if (lower === "others") return "Others";
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  }
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function buildFullAddress(a) {
  const line1 = [a.houseFlatNo, a.landmark, a.locality].filter(Boolean).join(", ");
  const country = a.countryCode && a.countryCode !== "IN" ? a.countryCode : "";
  const line2 = [a.city, a.state, a.pincode, country].filter(Boolean).join(", ");
  return [a.fullName, line1, line2].filter(Boolean).join(", ");
}

function formatPhoneDisplay(e164) {
  const d = String(e164 || "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) return d.slice(2);
  if (d.length === 10) return d;
  return e164 || "";
}

/**
 * @param {import("@prisma/client").Address} a
 * @param {{ phoneE164?: string | null; email?: string | null }} customer
 */
export function formatCheckoutAddressRow(a, customer) {
  let badge = null;
  if (a.isDefault) badge = "default";
  else if (a.isFrequentlyUsed) badge = "frequent";
  else if (a.isLastUsed) badge = "last";
  return {
    id: a.id,
    title: titleCaseLabel(a.label),
    distanceKm: "—",
    fullAddress: buildFullAddress(a),
    fullName: a.fullName,
    pincode: a.pincode,
    houseFlatNo: a.houseFlatNo,
    landmark: a.landmark,
    locality: a.locality,
    city: a.city,
    state: a.state,
    phone: formatPhoneDisplay(a.phone || customer.phoneE164 || ""),
    email: a.email || customer.email || "",
    latitude: a.latitude,
    longitude: a.longitude,
    countryCode: a.countryCode || "IN",
    badge,
  };
}

function splitFullName(fullName) {
  // Keep emptyFirstName blank for Customer record fields (nullable).
  return splitFullNameForShopify(fullName, { emptyFirstName: "" });
}

function normalizeIndiaE164FromDigits(digits) {
  const d = String(digits || "").replace(/\D/g, "");
  if (d.length === 10) return `+91${d}`;
  if (d.length === 12 && d.startsWith("91")) return `+${d}`;
  return "";
}

/** Non-Indian contact number sent as E.164 (+1…, +971…); Indian numbers keep using contactPhoneDigits. */
function normalizeInternationalContactE164(value) {
  const raw = String(value || "").trim();
  const digits = raw.replace(/\D/g, "");
  if (!raw.startsWith("+") || digits.startsWith("91") || digits.length < 8 || digits.length > 15) return "";
  return `+${digits}`;
}

/** ISO country of the delivery address; anything unexpected stays India. */
function normalizeAddressCountryCode(value) {
  const code = String(value || "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : "IN";
}

function mapSaveAsToLabel(saveAs) {
  const k = String(saveAs || "home").toLowerCase();
  if (k === "work") return "WORK";
  if (k === "other" || k === "others") return "OTHER";
  return "HOME";
}

export function normalizeCheckoutCustomerScope({ shop, phoneE164 }) {
  const digits = String(phoneE164 || "").replace(/\D/g, "");
  let normalizedPhone = String(phoneE164 || "").trim();
  if (normalizedPhone.startsWith("+") && digits) {
    // Already has a country code (+91…, +1…, +65…): never re-prefix +91.
    normalizedPhone = `+${digits}`;
  } else if (digits.length === 10) {
    normalizedPhone = `+91${digits}`;
  } else if (digits.length === 12 && digits.startsWith("91")) {
    normalizedPhone = `+${digits}`;
  }

  return {
    shop: normalizeShopDomain(shop),
    phoneE164: normalizedPhone,
  };
}

/**
 * @param {{ shop: string; phoneE164: string }} params
 * @returns {Promise<Array<{ id: string; title: string; distanceKm: string; fullAddress: string; phone: string; email: string; badge: string | null }>>}
 */
export async function getCustomerAddressesForCheckout({ shop, phoneE164 }) {
  const { shop: shopDomain, phoneE164: normalizedPhone } = normalizeCheckoutCustomerScope({
    shop,
    phoneE164,
  });
  if (!shopDomain || !normalizedPhone) {
    return [];
  }

  // No address here yet: bring over what this phone saved on another Acme checkout (if configured).
  await importSharedAddressesIfMissing({ shop: shopDomain, phoneE164: normalizedPhone }).catch(() => 0);

  const customer = await prisma.customer.findFirst({
    where: { shop: shopDomain, phoneE164: normalizedPhone },
    include: {
      addresses: {
        orderBy: [{ createdAt: "desc" }],
      },
    },
  });

  if (!customer) {
    return [];
  }

  return customer.addresses.map((a) => formatCheckoutAddressRow(a, customer));
}

/**
 * Upsert `Customer` by shop + verified phone and append an `Address`.
 *
 * @param {{
 *   shop: string;
 *   phoneE164: string;
 *   saveAs?: string;
 *   fullName: string;
 *   email: string;
 *   contactPhoneDigits?: string;
 *   pincode: string;
 *   city: string;
 *   state: string;
 *   houseFlatNo: string;
 *   landmark: string;
 *   locality: string;
 *   latitude?: number | null;
 *   longitude?: number | null;
 * }} input
 */
export async function saveCustomerAddressForCheckout(input) {
  const { shop: shopDomain, phoneE164 } = normalizeCheckoutCustomerScope({
    shop: input.shop,
    phoneE164: input.phoneE164,
  });
  if (!shopDomain || !phoneE164) {
    throw new Error("Missing shop or phone.");
  }

  const {
    saveAs,
    fullName,
    email,
    contactPhoneDigits,
    pincode,
    city,
    state,
    houseFlatNo,
    landmark,
    locality,
    latitude,
    longitude,
  } = input;

  const contactE164 =
    normalizeInternationalContactE164(input.contactPhoneE164) ||
    normalizeIndiaE164FromDigits(contactPhoneDigits) ||
    phoneE164;
  const { firstName, lastName } = splitFullName(fullName);
  const now = new Date();
  const label = mapSaveAsToLabel(saveAs);

  const result = await prisma.$transaction(async (tx) => {
    let customer = await tx.customer.findFirst({
      where: { shop: shopDomain, phoneE164 },
    });

    if (!customer) {
      customer = await tx.customer.create({
        data: {
          shop: shopDomain,
          phoneE164,
          phoneVerifiedAt: now,
          email: email || null,
          firstName: firstName || null,
          lastName: lastName || null,
          displayName: fullName.trim() || null,
        },
      });
    } else {
      customer = await tx.customer.update({
        where: { id: customer.id },
        data: {
          email: email || customer.email,
          firstName: firstName || customer.firstName,
          lastName: lastName || customer.lastName,
          displayName: fullName.trim() || customer.displayName,
          phoneVerifiedAt: customer.phoneVerifiedAt || now,
        },
      });
    }

    const existingCount = await tx.address.count({
      where: { customerId: customer.id },
    });
    const isDefault = existingCount === 0;

    if (isDefault) {
      await tx.address.updateMany({
        where: { customerId: customer.id },
        data: { isDefault: false },
      });
    }

    const created = await tx.address.create({
      data: {
        customerId: customer.id,
        label,
        isDefault,
        fullName: fullName.trim(),
        phone: contactE164,
        email: email.trim() || null,
        pincode: String(pincode).trim(),
        state: String(state).trim(),
        city: String(city).trim(),
        houseFlatNo: String(houseFlatNo || "").trim() || null,
        landmark: String(landmark || "").trim() || null,
        locality: String(locality || "").trim() || null,
        latitude: latitude != null && Number.isFinite(Number(latitude)) ? Number(latitude) : null,
        longitude: longitude != null && Number.isFinite(Number(longitude)) ? Number(longitude) : null,
        countryCode: normalizeAddressCountryCode(input.countryCode),
      },
    });

    return { created, customer };
  });

  return formatCheckoutAddressRow(result.created, result.customer);
}

/**
 * Update an existing saved address for checkout (scoped to shop + verified phone).
 *
 * @param {{
 *   addressId: string;
 *   shop: string;
 *   phoneE164: string;
 *   saveAs?: string;
 *   fullName: string;
 *   email: string;
 *   contactPhoneDigits?: string;
 *   pincode: string;
 *   city: string;
 *   state: string;
 *   houseFlatNo: string;
 *   landmark: string;
 *   locality: string;
 *   latitude?: number | null;
 *   longitude?: number | null;
 * }} input
 */
export async function updateCustomerAddressForCheckout(input) {
  const { shop: shopDomain, phoneE164 } = normalizeCheckoutCustomerScope({
    shop: input.shop,
    phoneE164: input.phoneE164,
  });
  const addressId = String(input.addressId || "").trim();
  if (!shopDomain || !phoneE164 || !addressId) {
    throw new Error("Missing shop, phone, or address.");
  }

  const {
    saveAs,
    fullName,
    email,
    contactPhoneDigits,
    pincode,
    city,
    state,
    houseFlatNo,
    landmark,
    locality,
    latitude,
    longitude,
  } = input;

  const contactE164 =
    normalizeInternationalContactE164(input.contactPhoneE164) ||
    normalizeIndiaE164FromDigits(contactPhoneDigits) ||
    phoneE164;
  const { firstName, lastName } = splitFullName(fullName);
  const label = mapSaveAsToLabel(saveAs);

  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.address.findFirst({
      where: {
        id: addressId,
        customer: {
          shop: shopDomain,
          phoneE164,
        },
      },
      include: { customer: true },
    });
    if (!existing) {
      throw new Error("Address not found.");
    }

    const customer = await tx.customer.update({
      where: { id: existing.customerId },
      data: {
        email: email || existing.customer.email,
        firstName: firstName || existing.customer.firstName,
        lastName: lastName || existing.customer.lastName,
        displayName: fullName.trim() || existing.customer.displayName,
      },
    });

    const updated = await tx.address.update({
      where: { id: existing.id },
      data: {
        label,
        fullName: fullName.trim(),
        phone: contactE164,
        email: email.trim() || null,
        pincode: String(pincode).trim(),
        state: String(state).trim(),
        city: String(city).trim(),
        houseFlatNo: String(houseFlatNo || "").trim() || null,
        landmark: String(landmark || "").trim() || null,
        locality: String(locality || "").trim() || null,
        latitude: latitude != null && Number.isFinite(Number(latitude)) ? Number(latitude) : null,
        longitude: longitude != null && Number.isFinite(Number(longitude)) ? Number(longitude) : null,
        countryCode: normalizeAddressCountryCode(input.countryCode),
      },
    });

    return { updated, customer };
  });

  return formatCheckoutAddressRow(result.updated, result.customer);
}

/**
 * Mark one saved address as the customer's default (scoped to shop + verified phone).
 *
 * @param {{ shop: string; phoneE164: string; addressId: string }} input
 */
export async function setDefaultCustomerAddressForCheckout({ shop, phoneE164, addressId }) {
  const { shop: shopDomain, phoneE164: normalizedPhone } = normalizeCheckoutCustomerScope({
    shop,
    phoneE164,
  });
  const id = String(addressId || "").trim();
  if (!shopDomain || !normalizedPhone || !id) {
    throw new Error("Missing shop, phone, or address.");
  }

  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.address.findFirst({
      where: {
        id,
        customer: {
          shop: shopDomain,
          phoneE164: normalizedPhone,
        },
      },
      include: { customer: true },
    });
    if (!existing) {
      throw new Error("Address not found.");
    }

    await tx.address.updateMany({
      where: { customerId: existing.customerId },
      data: { isDefault: false },
    });

    const updated = await tx.address.update({
      where: { id: existing.id },
      data: { isDefault: true },
    });

    return { updated, customer: existing.customer };
  });

  return formatCheckoutAddressRow(result.updated, result.customer);
}

/**
 * Load a saved address for order creation (scoped to shop + verified phone).
 *
 * @param {{ shop: string; phoneE164: string; addressId: string }} params
 */
export async function getAddressRecordForOrder({ shop, phoneE164, addressId }) {
  const id = String(addressId || "").trim();
  if (!id || id.startsWith("addr-")) return null;

  const { shop: shopDomain, phoneE164: normalizedPhone } = normalizeCheckoutCustomerScope({
    shop,
    phoneE164,
  });
  if (!shopDomain || !normalizedPhone) return null;

  return prisma.address.findFirst({
    where: {
      id,
      customer: {
        shop: shopDomain,
        phoneE164: normalizedPhone,
      },
    },
    include: { customer: true },
  });
}
