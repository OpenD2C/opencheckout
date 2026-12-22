import { formatAmountInrFromMinor } from "./easebuzz.server";
import { adminGraphql } from "./shopify-admin.server";
import { checkoutError, checkoutLog } from "../utils/acme-checkout-log";
import { lookupPincode } from "./checkout-backend.server.js";
import { resolveIndianProvinceFields } from "../utils/indian-provinces.js";
import { applyShopifyOrderPricingExtras } from "../utils/checkout-shopify-order-pricing.js";
import { splitFullNameForShopify } from "../utils/customer-full-name.js";
import { toShopifyIndianPhone } from "../utils/indian-mobile.js";

const ORDER_CREATE_MUTATION = `#graphql
  mutation orderCreate($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
    orderCreate(order: $order, options: $options) {
      userErrors {
        field
        message
      }
      order {
        id
        name
        email
        displayFinancialStatus
        statusPageUrl
        shippingAddress {
          address1
          city
          zip
        }
      }
    }
  }
`;

function toVariantGid(variantId) {
  const numeric = String(variantId || "").replace(/\D/g, "");
  if (!numeric) return null;
  return `gid://shopify/ProductVariant/${numeric}`;
}

/**
 * First valid phone as +91XXXXXXXXXX; else the first non-Indian E.164 number (+1…, +971…);
 * else undefined. An invalid phone makes Shopify reject the whole order ("Phone is invalid"),
 * so it is dropped rather than sent.
 */
function formatShopifyPhone(...candidates) {
  const indian = toShopifyIndianPhone(...candidates);
  if (indian) return indian;
  for (const candidate of candidates) {
    const raw = String(candidate ?? "").trim();
    const digits = raw.replace(/\D/g, "");
    if (raw.startsWith("+") && !digits.startsWith("91") && digits.length >= 8 && digits.length <= 15) {
      return `+${digits}`;
    }
  }
  return undefined;
}

/** Final guard: Shopify drops the whole address when lastName is blank. */
function ensureShopifyMailingLastName(addr) {
  if (!addr || typeof addr !== "object") return addr;
  const last = String(addr.lastName ?? "").trim();
  if (last) return addr;
  return { ...addr, lastName: "-" };
}

/** Shopify MailingAddressInput address1/address2 max length. Overlong address1 → whole shipping dropped. */
const SHOPIFY_ADDRESS_LINE_MAX = 255;

/**
 * Collapse accidental triple-paste of the same address block into house/locality fields.
 * @param {string} value
 */
function collapseRepeatedAddressChunk(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const parts = text
    .split(/\s*,\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 4) return text;
  for (let chunk = Math.floor(parts.length / 2); chunk >= 2; chunk -= 1) {
    if (parts.length % chunk !== 0) continue;
    const first = parts.slice(0, chunk).join(", ");
    let repeated = true;
    for (let i = chunk; i < parts.length; i += chunk) {
      if (parts.slice(i, i + chunk).join(", ") !== first) {
        repeated = false;
        break;
      }
    }
    if (repeated) return first;
  }
  return text;
}

/**
 * Fit a long line into address1 + address2 without exceeding Shopify's 255-char limits.
 * @param {string} line
 * @returns {{ address1: string; address2?: string }}
 */
export function splitShopifyAddressLines(line) {
  const full = String(line || "").replace(/\s+/g, " ").trim() || "Address";
  if (full.length <= SHOPIFY_ADDRESS_LINE_MAX) {
    return { address1: full };
  }
  let splitAt = full.lastIndexOf(", ", SHOPIFY_ADDRESS_LINE_MAX);
  if (splitAt < 80) splitAt = SHOPIFY_ADDRESS_LINE_MAX;
  const address1 = full.slice(0, splitAt).trim().replace(/,\s*$/, "");
  const address2 = full
    .slice(splitAt)
    .replace(/^,\s*/, "")
    .trim()
    .slice(0, SHOPIFY_ADDRESS_LINE_MAX);
  return address2 ? { address1, address2 } : { address1: full.slice(0, SHOPIFY_ADDRESS_LINE_MAX) };
}

/**
 * @param {import("@prisma/client").Address} address
 * @param {{ phone?: string; email?: string }} contact
 */
export function mailingAddressFromPrismaAddress(address, contact = {}) {
  const { firstName, lastName } = splitFullNameForShopify(address.fullName);
  const house = collapseRepeatedAddressChunk(address.houseFlatNo);
  const landmark = collapseRepeatedAddressChunk(address.landmark);
  const locality = collapseRepeatedAddressChunk(address.locality);
  const joined =
    [house, landmark, locality].filter(Boolean).join(", ") || locality || house || "Address";
  const { address1, address2 } = splitShopifyAddressLines(joined);

  const countryCode = String(address.countryCode || "IN").toUpperCase();
  let stateRaw = String(address.state || "").trim();
  if (!stateRaw && address.pincode && countryCode === "IN") {
    const lookup = lookupPincode(String(address.pincode).trim());
    if (lookup.ok) {
      stateRaw = String(lookup.payload.state || "").trim();
    }
  }
  // Outside India the state is free text: a short code (CA, NY, NSW) → provinceCode, else province.
  const { province, provinceCode } =
    countryCode === "IN"
      ? resolveIndianProvinceFields(stateRaw)
      : /^[A-Za-z]{2,3}$/.test(stateRaw)
        ? { province: "", provinceCode: stateRaw.toUpperCase() }
        : { province: stateRaw, provinceCode: "" };

  const mailingAddress = {
    firstName,
    // Never send empty lastName — Shopify drops the whole address.
    lastName: lastName || "-",
    address1,
    city: address.city,
    zip: address.pincode,
    countryCode,
    phone: formatShopifyPhone(contact.phone, address.phone),
  };
  if (address2) mailingAddress.address2 = address2;

  // Shopify drops the whole address when both province + provinceCode are sent together.
  if (provinceCode) {
    mailingAddress.provinceCode = provinceCode;
  } else if (province) {
    mailingAddress.province = province;
  }

  return mailingAddress;
}

function buildShopifyLineItemsInput(lineItems, currency) {
  const lineItemsInput = (lineItems || []).map((item) => {
    const variantId = toVariantGid(item.variantId);
    if (!variantId) {
      throw new Error(`Missing variant id for line item "${item.title || "item"}".`);
    }

    const line = {
      variantId,
      quantity: Math.max(1, Math.round(Number(item.quantity) || 1)),
      requiresShipping: true,
    };

    const unitPriceMinor = Math.round(Number(item.unitPriceMinor) || 0);
    if (unitPriceMinor > 0) {
      line.priceSet = {
        shopMoney: {
          amount: (unitPriceMinor / 100).toFixed(2),
          currencyCode: currency || "INR",
        },
      };
    }

    return line;
  });

  if (lineItemsInput.length === 0) {
    throw new Error("Cart has no line items to create an order.");
  }

  return lineItemsInput;
}

/** Map Acme processor → Shopify transaction gateway + order tag. */
function resolveShopifyPaymentProcessor(payload, txnid) {
  const fromPayload = String(payload?.processor || "").trim().toLowerCase();
  if (fromPayload === "razorpay" || String(txnid || "").startsWith("order_")) {
    return { id: "razorpay", gateway: "Razorpay", tag: "razorpay" };
  }
  return { id: "easebuzz", gateway: "Easebuzz", tag: "easebuzz" };
}

/**
 * Ad-click data from the checkout (Tracking page → "Save UTMs… on orders"): note attributes
 * (utm_source, fbclid, landing_page…) and tags (utm:facebook, ad-click:meta).
 */
function withOrderAttribution(orderInput, payload) {
  const attributes = Array.isArray(payload?.customAttributes)
    ? payload.customAttributes
        .filter((item) => item && String(item.key || "").trim() && String(item.value ?? "").trim())
        .slice(0, 20)
        .map((item) => ({
          key: String(item.key).trim().slice(0, 100),
          value: String(item.value).trim().slice(0, 500),
        }))
    : [];
  const tags = Array.isArray(payload?.attributionTags)
    ? payload.attributionTags.map((tag) => String(tag || "").trim()).filter(Boolean).slice(0, 5)
    : [];
  if (attributes.length === 0 && tags.length === 0) return orderInput;

  const next = { ...orderInput };
  if (attributes.length > 0) {
    next.customAttributes = [
      ...(Array.isArray(orderInput.customAttributes) ? orderInput.customAttributes : []),
      ...attributes,
    ];
  }
  if (tags.length > 0) {
    next.tags = [...new Set([...(Array.isArray(orderInput.tags) ? orderInput.tags : []), ...tags])];
  }
  return next;
}

/**
 * orderCreate with the ad-click extras. If Shopify rejects the input while extras are attached,
 * retry once without them: attribution must never cost an order. Network/HTTP failures are not
 * retried here (the order may have been created).
 */
async function orderCreateWithAttribution({ shop, accessToken, orderInput, payload, options, context }) {
  const withExtras = withOrderAttribution(orderInput, payload);
  const run = (order) =>
    adminGraphql({ shop, accessToken, query: ORDER_CREATE_MUTATION, variables: { order, options } });

  if (withExtras === orderInput) return run(orderInput);

  let data;
  try {
    data = await run(withExtras);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/customAttributes|Variable \$order|invalid value|expected value/i.test(message)) throw error;
    checkoutError("shopify-order", "orderCreate input rejected with attribution — retrying without", error, context);
    return run(orderInput);
  }
  if ((data?.orderCreate?.userErrors || []).length > 0) {
    checkoutError(
      "shopify-order",
      "orderCreate userErrors with attribution — retrying without",
      data.orderCreate.userErrors,
      context,
    );
    return run(orderInput);
  }
  return data;
}

function buildCheckoutOrderTags(payload, processorTag, extraTags = []) {
  if (Array.isArray(payload?.tags) && payload.tags.length > 0) {
    const merged = [...payload.tags, ...extraTags, "acme-checkout", processorTag];
    return [...new Set(merged.map((t) => String(t).trim()).filter(Boolean))];
  }
  return [...new Set([...extraTags, "acme-checkout", processorTag].filter(Boolean))];
}

/**
 * @param {{
 *   shop: string;
 *   accessToken: string;
 *   amountMinor: number;
 *   currency: string;
 *   txnid: string;
 *   payload: {
 *     lineItems: Array<{ variantId: string | number; quantity: number; title?: string; unitPriceMinor?: number }>;
 *     email?: string;
 *     phone?: string;
 *     customerName?: string;
 *     note?: string;
 *     tags?: string[];
 *     shippingAddress: Record<string, unknown>;
 *     billingAddress?: Record<string, unknown>;
 *   };
 * }} params
 */
export async function createShopifyOrderFromCheckout({
  shop,
  accessToken,
  amountMinor,
  currency,
  txnid,
  payload,
}) {
  const lineItemsInput = buildShopifyLineItemsInput(payload.lineItems, currency);

  const amount = formatAmountInrFromMinor(amountMinor);
  const shippingAddress = ensureShopifyMailingLastName(payload.shippingAddress);
  const billingAddress = ensureShopifyMailingLastName(
    payload.billingAddress || payload.shippingAddress,
  );
  const paymentProcessor = resolveShopifyPaymentProcessor(payload, txnid);

  const orderInput = applyShopifyOrderPricingExtras(
    {
      lineItems: lineItemsInput,
      email: String(payload.email || "").trim() || undefined,
      phone: formatShopifyPhone(payload.phone, payload.shippingAddress?.phone),
      shippingAddress,
      billingAddress,
      financialStatus: "PAID",
      tags: buildCheckoutOrderTags(payload, paymentProcessor.tag),
      note: String(
        payload.note ||
          `Acme checkout · ${paymentProcessor.gateway} txn ${txnid} · Paid ${amount} ${currency || "INR"}`,
      ).slice(0, 5000),
      sourceName: "acme-checkout",
      transactions: [
        {
          kind: "SALE",
          status: "SUCCESS",
          gateway: paymentProcessor.gateway,
          amountSet: {
            shopMoney: {
              amount,
              currencyCode: currency || "INR",
            },
          },
        },
      ],
    },
    payload,
    currency || "INR",
  );

  const data = await orderCreateWithAttribution({
    shop,
    accessToken,
    orderInput,
    payload,
    options: {
      sendReceipt: true,
    },
    context: { txnid },
  });

  const result = data?.orderCreate;
  const userErrors = result?.userErrors || [];
  if (userErrors.length > 0) {
    checkoutError("shopify-order", "orderCreate userErrors", userErrors, { txnid });
    throw new Error(userErrors.map((error) => error.message).join("; "));
  }

  const order = result?.order;
  if (!order?.id) {
    throw new Error("Shopify did not return an order.");
  }

  if (payload.shippingAddress && !order.shippingAddress?.address1) {
    checkoutError(
      "shopify-order",
      "orderCreate returned without shippingAddress — Shopify dropped the address",
      {
        txnid,
        sentAddress1Len: String(payload.shippingAddress?.address1 || "").length,
        sentAddress2Len: String(payload.shippingAddress?.address2 || "").length,
      },
      { txnid },
    );
  }

  return {
    orderId: order.id,
    orderName: order.name,
    statusPageUrl: order.statusPageUrl,
    email: order.email,
    displayFinancialStatus: order.displayFinancialStatus,
  };
}

/**
 * Create a Cash on Delivery order (payment pending).
 * @param {{
 *   shop: string;
 *   accessToken: string;
 *   amountMinor: number;
 *   currency: string;
 *   referenceId: string;
 *   codFeeMinor?: number;
 *   payload: {
 *     lineItems: Array<{ variantId: string | number; quantity: number; title?: string; unitPriceMinor?: number }>;
 *     email?: string;
 *     phone?: string;
 *     customerName?: string;
 *     note?: string;
 *     tags?: string[];
 *     shippingAddress: Record<string, unknown>;
 *     billingAddress?: Record<string, unknown>;
 *   };
 * }} params
 */
export async function createShopifyCodOrderFromCheckout({
  shop,
  accessToken,
  amountMinor,
  currency,
  referenceId,
  codFeeMinor = 0,
  payload,
}) {
  const lineItemsInput = buildShopifyLineItemsInput(payload.lineItems, currency);

  const feeMinor = Math.max(0, Math.round(Number(codFeeMinor) || 0));
  const amount = formatAmountInrFromMinor(amountMinor);
  const shippingAddress = ensureShopifyMailingLastName(payload.shippingAddress);
  const billingAddress = ensureShopifyMailingLastName(
    payload.billingAddress || payload.shippingAddress,
  );

  const orderInput = applyShopifyOrderPricingExtras(
    {
      lineItems: lineItemsInput,
      email: String(payload.email || "").trim() || undefined,
      phone: formatShopifyPhone(payload.phone, payload.shippingAddress?.phone),
      shippingAddress,
      billingAddress,
      financialStatus: "PENDING",
      tags: Array.isArray(payload.tags)
        ? [...payload.tags, "cod", "acme-checkout"]
        : ["cod", "acme-checkout"],
      note: String(
        payload.note ||
          `Acme checkout · COD · Pay on delivery · Total ${amount} ${currency || "INR"} · Ref ${referenceId}`,
      ).slice(0, 5000),
      sourceName: "acme-checkout",
    },
    payload,
    currency || "INR",
    { codFeeMinor: feeMinor },
  );

  const data = await orderCreateWithAttribution({
    shop,
    accessToken,
    orderInput,
    payload,
    options: {
      sendReceipt: true,
      inventoryBehaviour: "DECREMENT_OBEYING_POLICY",
    },
    context: { referenceId },
  });

  const result = data?.orderCreate;
  const userErrors = result?.userErrors || [];
  if (userErrors.length > 0) {
    checkoutError("shopify-order", "COD orderCreate userErrors", userErrors, { referenceId });
    throw new Error(userErrors.map((error) => error.message).join("; "));
  }

  const order = result?.order;
  if (!order?.id) {
    throw new Error("Shopify did not return an order.");
  }

  checkoutLog("shopify-order", "COD order created", {
    referenceId,
    orderName: order.name,
    displayFinancialStatus: order.displayFinancialStatus,
  });

  return {
    orderId: order.id,
    orderName: order.name,
    statusPageUrl: order.statusPageUrl,
    email: order.email,
    displayFinancialStatus: order.displayFinancialStatus,
  };
}

/**
 * Create a partial COD order (part paid online, balance due on delivery).
 */
export async function createShopifyPartialCodOrderFromCheckout({
  shop,
  accessToken,
  prepaidMinor,
  orderTotalMinor,
  currency,
  txnid,
  payload,
}) {
  const lineItemsInput = buildShopifyLineItemsInput(payload.lineItems, currency);

  const prepaid = Math.max(1, Math.round(Number(prepaidMinor) || 0));
  const orderTotal = Math.max(prepaid, Math.round(Number(orderTotalMinor) || 0));
  const balanceMinor = Math.max(0, orderTotal - prepaid);
  const prepaidAmount = formatAmountInrFromMinor(prepaid);
  const orderTotalAmount = formatAmountInrFromMinor(orderTotal);
  const balanceAmount = formatAmountInrFromMinor(balanceMinor);

  const shippingAddress = ensureShopifyMailingLastName(payload.shippingAddress);
  const billingAddress = ensureShopifyMailingLastName(
    payload.billingAddress || payload.shippingAddress,
  );
  const paymentProcessor = resolveShopifyPaymentProcessor(payload, txnid);

  const orderInput = applyShopifyOrderPricingExtras(
    {
      lineItems: lineItemsInput,
      email: String(payload.email || "").trim() || undefined,
      phone: formatShopifyPhone(payload.phone, payload.shippingAddress?.phone),
      shippingAddress,
      billingAddress,
      financialStatus: "PARTIALLY_PAID",
      tags: buildCheckoutOrderTags(payload, paymentProcessor.tag, ["partial-cod"]),
      note: String(
        payload.note ||
          `Acme partial COD · Paid online ${prepaidAmount} ${currency || "INR"} · Balance ${balanceAmount} on delivery · Order total ${orderTotalAmount} · ${paymentProcessor.gateway} ${txnid}`,
      ).slice(0, 5000),
      sourceName: "acme-checkout",
      transactions: [
        {
          kind: "SALE",
          status: "SUCCESS",
          gateway: paymentProcessor.gateway,
          amountSet: {
            shopMoney: {
              amount: prepaidAmount,
              currencyCode: currency || "INR",
            },
          },
        },
      ],
    },
    payload,
    currency || "INR",
  );

  const data = await orderCreateWithAttribution({
    shop,
    accessToken,
    orderInput,
    payload,
    options: {
      sendReceipt: true,
      inventoryBehaviour: "DECREMENT_OBEYING_POLICY",
    },
    context: { txnid },
  });

  const result = data?.orderCreate;
  const userErrors = result?.userErrors || [];
  if (userErrors.length > 0) {
    checkoutError("shopify-order", "partial COD orderCreate userErrors", userErrors, { txnid });
    throw new Error(userErrors.map((error) => error.message).join("; "));
  }

  const order = result?.order;
  if (!order?.id) {
    throw new Error("Shopify did not return an order.");
  }

  checkoutLog("shopify-order", "partial COD order created", {
    txnid,
    orderName: order.name,
    displayFinancialStatus: order.displayFinancialStatus,
    prepaidMinor: prepaid,
    orderTotalMinor: orderTotal,
  });

  return {
    orderId: order.id,
    orderName: order.name,
    statusPageUrl: order.statusPageUrl,
    email: order.email,
    displayFinancialStatus: order.displayFinancialStatus,
  };
}
