import prisma from "../db.server";
import { getAddressRecordForOrder } from "./customer-addresses.server";
import { assertCheckoutSessionForShop, getCheckoutSessionById } from "./checkout-session.server";
import {
  claimCheckoutPaymentDraftForComplete,
  createCheckoutPaymentDraft,
  findPendingEasebuzzDraftsForReconcile,
  findPendingRazorpayDraftsForShopper,
  getCheckoutPaymentDraftByTxnid,
  markCheckoutPaymentDraftCompleted,
  releaseCheckoutPaymentDraftCompleteClaim,
  waitForCheckoutPaymentDraftCompleted,
} from "./checkout-payment-draft.server";
import { normalizeShopDomain, getOfflineSessionForShop } from "./shopify-admin.server";
import {
  createShopifyOrderFromCheckout,
  createShopifyPartialCodOrderFromCheckout,
  mailingAddressFromPrismaAddress,
} from "./shopify-order.server";

import { confirmEasebuzzPaymentWithRetry } from "./easebuzz.server";
import { confirmRazorpayPaymentWithRetry } from "./razorpay.server";
import { isStaticDemoAddressId } from "../utils/checkout-address";
import {
  resolveCheckoutCustomerEmail,
  resolveCheckoutCustomerName,
} from "../utils/checkout-order-contact.js";
import { checkoutLog, checkoutError } from "../utils/acme-checkout-log";
import {
  formatDeliveryOptionOrderNote,
  formatDeliveryPreferencesOrderNote,
  mergeCheckoutOrderNotes,
} from "../utils/customer-delivery-preferences.js";
import { resolveCheckoutDiscountFromCoupons } from "../utils/checkout-shopify-order-pricing.js";
import { getOrderAttributionFields, trackOrderPurchase } from "./meta-tracking.server";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Once Easebuzz/Razorpay has confirmed the money was captured, the order MUST be created —
 * a transient Shopify API hiccup here must not leave a paid customer with no order. Retry a
 * few times with backoff before giving up.
 */
async function createShopifyOrderNoMatterWhat(createOrderFn, { txnid, attempts = 4, delayMs = 1000 } = {}) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await createOrderFn();
    } catch (error) {
      lastError = error;
      checkoutError("checkout-order", `order creation attempt ${attempt + 1}/${attempts} failed`, error, {
        txnid,
      });
      if (attempt < attempts - 1) {
        await sleep(delayMs * (attempt + 1));
      }
    }
  }
  throw lastError;
}

/**
 * @param {{
 *   shop: string;
 *   txnid: string;
 *   amountMinor: number;
 *   currency?: string;
 *   checkout: Record<string, unknown>;
 *   checkoutSessionId?: string;
 * }} params
 */
export async function persistCheckoutPaymentDraft({
  shop,
  txnid,
  amountMinor,
  currency,
  checkout,
  checkoutSessionId,
}) {
  return createCheckoutPaymentDraft({
    shop,
    txnid,
    amountMinor,
    currency,
    payload: checkout,
    checkoutSessionId,
  });
}

/**
 * @param {{
 *   shop: string;
 *   txnid: string;
 *   paymentSucceeded?: boolean;
 * }} params
 */
export async function completeCheckoutPaymentAndCreateOrder({
  shop,
  txnid,
  paymentResult,
  processor: processorOverride,
}) {
  const shopDomain = normalizeShopDomain(shop);
  checkoutLog("checkout-order", "complete started", { shop: shopDomain, txnid });

  const draft = await getCheckoutPaymentDraftByTxnid(txnid);

  if (!draft) {
    checkoutError("checkout-order", "draft not found", null, { txnid, shop: shopDomain });
    throw new Error("Checkout session not found. Start payment again.");
  }

  if (draft.shop !== shopDomain) {
    checkoutError("checkout-order", "shop mismatch", null, {
      txnid,
      draftShop: draft.shop,
      requestShop: shopDomain,
    });
    throw new Error("Store mismatch for this payment.");
  }

  if (draft.status === "completed" && draft.statusPageUrl) {
    checkoutLog("checkout-order", "already completed", { txnid, orderName: draft.shopifyOrderName });
    return {
      orderId: draft.shopifyOrderId,
      orderName: draft.shopifyOrderName,
      statusPageUrl: draft.statusPageUrl,
      alreadyCompleted: true,
    };
  }

  const draftPayload = /** @type {Record<string, unknown>} */ (draft.payload || {});
  const processor = String(
    processorOverride ?? draftPayload.processor ?? (String(txnid).startsWith("order_") ? "razorpay" : "easebuzz"),
  ).trim().toLowerCase();

  checkoutLog("checkout-order", `verifying payment with ${processor}`, {
    txnid: draft.txnid,
    amountMinor: draft.amountMinor,
    processor,
  });

  const verification =
    processor === "razorpay"
      ? await confirmRazorpayPaymentWithRetry({
          shop: shopDomain,
          txnid: draft.txnid,
          paymentResult,
        })
      : await confirmEasebuzzPaymentWithRetry({
          shop: shopDomain,
          txnid: draft.txnid,
          amountMinor: draft.amountMinor,
          email: String(draftPayload.email ?? ""),
          phone: String(draftPayload.phone ?? ""),
          paymentResult,
        });

  if (!verification.ok) {
    checkoutError("checkout-order", `${processor} verify failed`, verification.message, {
      txnid: draft.txnid,
      processor,
    });
    throw new Error(verification.message || `Could not verify payment with ${processor}.`);
  }

  checkoutLog("checkout-order", `${processor} payment confirmed`, {
    txnid: draft.txnid,
    source: verification.source,
    processor,
  });

  // 5 OR 6: many paths may verify; only one may create the Shopify order.
  // Atomically claim pending → completing; losers wait for completed (or retry if claim released).
  let orderCreateClaimed = false;
  for (let claimAttempt = 0; claimAttempt < 8; claimAttempt += 1) {
    const latest = await getCheckoutPaymentDraftByTxnid(draft.txnid);
    if (latest?.status === "completed" && latest.statusPageUrl) {
      checkoutLog("checkout-order", "already completed after verify", {
        txnid: draft.txnid,
        orderName: latest.shopifyOrderName,
      });
      return {
        orderId: latest.shopifyOrderId,
        orderName: latest.shopifyOrderName,
        statusPageUrl: latest.statusPageUrl,
        alreadyCompleted: true,
      };
    }

    orderCreateClaimed = await claimCheckoutPaymentDraftForComplete(draft.txnid);
    if (orderCreateClaimed) {
      checkoutLog("checkout-order", "complete claim acquired", {
        txnid: draft.txnid,
        claimAttempt: claimAttempt + 1,
      });
      break;
    }

    checkoutLog("checkout-order", "complete claim busy — waiting", {
      txnid: draft.txnid,
      claimAttempt: claimAttempt + 1,
      status: latest?.status,
    });
    const waited = await waitForCheckoutPaymentDraftCompleted(draft.txnid, {
      timeoutMs: 8_000,
      pollMs: 350,
    });
    if (waited?.status === "completed" && waited.statusPageUrl) {
      return {
        orderId: waited.shopifyOrderId,
        orderName: waited.shopifyOrderName,
        statusPageUrl: waited.statusPageUrl,
        alreadyCompleted: true,
      };
    }
  }

  if (!orderCreateClaimed) {
    const finalDraft = await getCheckoutPaymentDraftByTxnid(draft.txnid);
    if (finalDraft?.status === "completed" && finalDraft.statusPageUrl) {
      return {
        orderId: finalDraft.shopifyOrderId,
        orderName: finalDraft.shopifyOrderName,
        statusPageUrl: finalDraft.statusPageUrl,
        alreadyCompleted: true,
      };
    }
    throw new Error("Payment is still being confirmed. Please wait a moment and try again.");
  }

  const session = await getOfflineSessionForShop(shopDomain);
  if (!session?.accessToken) {
    await releaseCheckoutPaymentDraftCompleteClaim(draft.txnid);
    throw new Error(
      "App is not connected to this store. Re-open the app in Shopify admin and approve order permissions.",
    );
  }

  const payload = /** @type {Record<string, unknown>} */ (draft.payload || {});
  let shippingAddress = payload.shippingAddress;
  let addressRecord = null;

  try {
    if (payload.addressId && payload.phoneE164) {
      addressRecord = await getAddressRecordForOrder({
        shop: shopDomain,
        phoneE164: String(payload.phoneE164),
        addressId: String(payload.addressId),
      });

      if (!addressRecord) {
        throw new Error("Delivery address not found. Select an address and try again.");
      }

      shippingAddress = mailingAddressFromPrismaAddress(addressRecord, {
        phone: payload.phone,
        email: payload.email,
      });
    }

    if (!shippingAddress) {
      throw new Error("Delivery address is required before creating an order.");
    }

    const customerEmail = resolveCheckoutCustomerEmail({
      payloadEmail: payload.email,
      addressEmail: addressRecord?.email,
      customerEmail: addressRecord?.customer?.email,
    });
    const customerName = resolveCheckoutCustomerName({
      payloadName: payload.customerName,
      addressFullName: addressRecord?.fullName,
    });

    const sessionId = draft.checkoutSessionId ? String(draft.checkoutSessionId).trim() : "";
    let pricingDiscountMinor = Math.max(0, Math.round(Number(payload.discountMinor) || 0));
    let pricingDiscountCode =
      String(payload.discountCode || "SCAYSIS-CHECKOUT").trim() || "SCAYSIS-CHECKOUT";
    if (sessionId) {
      const checkoutSession = await getCheckoutSessionById(sessionId);
      if (checkoutSession) {
        const sessionDiscount = resolveCheckoutDiscountFromCoupons(checkoutSession.coupons);
        if (pricingDiscountMinor <= 0) {
          pricingDiscountMinor = sessionDiscount.discountMinor;
          pricingDiscountCode = sessionDiscount.discountCode;
        }
      }
    }

    const paymentMeta =
      paymentResult && typeof paymentResult === "object"
        ? /** @type {Record<string, unknown>} */ (paymentResult)
        : null;
    const easepayid = paymentMeta ? String(paymentMeta.easepayid ?? "").trim() : "";
    const bankRef = paymentMeta ? String(paymentMeta.bank_ref_num ?? "").trim() : "";
    const razorpayPaymentId = paymentMeta
      ? String(paymentMeta.razorpay_payment_id ?? "").trim()
      : "";

    const paymentReferenceNote = [
      payload.note ||
        [
          processor === "razorpay"
            ? `Razorpay order ${draft.txnid}`
            : `Easebuzz txn ${draft.txnid}`,
          razorpayPaymentId ? `payment ${razorpayPaymentId}` : "",
          easepayid ? `easepayid ${easepayid}` : "",
          bankRef ? `bank ref ${bankRef}` : "",
        ]
          .filter(Boolean)
          .join(" · "),
    ]
      .filter(Boolean)
      .join(" · ");

    const orderAttribution = await getOrderAttributionFields(shopDomain, sessionId);

    const orderPayload = {
      lineItems: payload.lineItems,
      email: customerEmail,
      phone: payload.phone,
      customerName,
      shippingAddress,
      billingAddress: payload.billingAddress || shippingAddress,
      deliveryShippingMinor: payload.deliveryShippingMinor,
      deliveryShippingTitle: payload.deliveryShippingTitle,
      discountMinor: pricingDiscountMinor,
      discountCode: pricingDiscountCode,
      processor,
      tags: payload.tags,
      note: mergeCheckoutOrderNotes(
        formatDeliveryOptionOrderNote(payload.deliveryShippingTitle),
        formatDeliveryPreferencesOrderNote(payload.deliveryPreferences),
        paymentReferenceNote,
      ),
      customAttributes: orderAttribution.customAttributes,
      attributionTags: orderAttribution.tags,
    };

    const paymentKind = String(payload.paymentKind ?? "").trim().toLowerCase();
    const isPartialCod = paymentKind === "partial_cod";

    checkoutLog("checkout-order", "creating Shopify order", {
      txnid: draft.txnid,
      lineItemCount: Array.isArray(orderPayload.lineItems) ? orderPayload.lineItems.length : 0,
      paymentKind: paymentKind || "prepaid",
      processor,
    });

    const order = await createShopifyOrderNoMatterWhat(
      () =>
        isPartialCod
          ? createShopifyPartialCodOrderFromCheckout({
              shop: session.shop,
              accessToken: session.accessToken,
              prepaidMinor: draft.amountMinor,
              orderTotalMinor: Math.round(
                Number(payload.orderTotalMinor) || draft.amountMinor,
              ),
              currency: draft.currency,
              txnid: draft.txnid,
              payload: {
                ...orderPayload,
                tags: ["partial-cod", "acme-checkout", processor],
              },
            })
          : createShopifyOrderFromCheckout({
              shop: session.shop,
              accessToken: session.accessToken,
              amountMinor: draft.amountMinor,
              currency: draft.currency,
              txnid: draft.txnid,
              payload: orderPayload,
            }),
      { txnid: draft.txnid },
    );

    checkoutLog("checkout-order", "Shopify order created", {
      txnid: draft.txnid,
      orderName: order.orderName,
      orderId: order.orderId,
    });

    await markCheckoutPaymentDraftCompleted({
      txnid: draft.txnid,
      shopifyOrderId: order.orderId,
      shopifyOrderName: order.orderName,
      statusPageUrl: order.statusPageUrl || "",
    });

    const checkoutSessionIdForComplete = draft.checkoutSessionId
      ? String(draft.checkoutSessionId).trim()
      : "";
    if (checkoutSessionIdForComplete) {
      await prisma.checkoutSession
        .update({
          where: { id: checkoutSessionIdForComplete },
          data: { status: "completed" },
        })
        .catch(() => null);
    }

    // Meta Purchase (server) for every path that creates the order: popup, return page,
    // webhook, orphan reconcile, resume. Logged before we answer; sent in the background.
    await Promise.race([
      trackOrderPurchase({
        shop: shopDomain,
        checkoutSessionId: checkoutSessionIdForComplete || null,
        orderId: order.orderId,
        orderName: order.orderName,
        amountMinor: isPartialCod
          ? Math.round(Number(payload.orderTotalMinor) || draft.amountMinor)
          : draft.amountMinor,
        currency: draft.currency,
        lineItems: Array.isArray(payload.lineItems) ? payload.lineItems : [],
        contact: {
          phone: String(payload.phoneE164 || payload.phone || ""),
          email: customerEmail,
          name: customerName,
        },
        address: addressRecord,
        paymentKind: isPartialCod ? "partial_cod" : "prepaid",
      }),
      sleep(1500),
    ]);

    return {
      orderId: order.orderId,
      orderName: order.orderName,
      statusPageUrl: order.statusPageUrl,
      alreadyCompleted: false,
    };
  } catch (error) {
    await releaseCheckoutPaymentDraftCompleteClaim(draft.txnid);
    throw error;
  }
}

/**
 * Path 6 without path 5: after pay starts, keep asking the gateway retrieve API + create the
 * Shopify order even if the SDK postMessage never reaches the checkout iframe.
 * Works for Easebuzz (retrieve) and Razorpay (order payments). Idempotent once draft completes.
 *
 * @param {{ shop: string; txnid: string; delaysMs?: number[] }} params
 */
export function scheduleGatewayOrphanReconcile({ shop, txnid, delaysMs }) {
  const shopDomain = normalizeShopDomain(shop);
  const safeTxnid = String(txnid || "").trim();
  if (!shopDomain || !safeTxnid) return;

  // Default (Easebuzz UPI): keep polling ~30 min. Customers often pay after the iframe
  // already exhausted client complete retries while retrieve still said "initiated".
  // Razorpay callers pass an even longer schedule.
  const schedule =
    Array.isArray(delaysMs) && delaysMs.length > 0
      ? delaysMs
      : [
          30_000, 30_000, 45_000, 60_000, 90_000, 120_000, 180_000, 300_000, 300_000, 300_000,
        ];

  void (async () => {
    for (let i = 0; i < schedule.length; i += 1) {
      await sleep(schedule[i]);
      try {
        const draft = await getCheckoutPaymentDraftByTxnid(safeTxnid);
        if (!draft) {
          checkoutLog("checkout-order", "orphan reconcile: draft missing", {
            txnid: safeTxnid,
            attempt: i + 1,
          });
          return;
        }
        if (draft.status === "completed" && draft.statusPageUrl) {
          checkoutLog("checkout-order", "orphan reconcile: already completed", {
            txnid: safeTxnid,
            orderName: draft.shopifyOrderName,
            attempt: i + 1,
          });
          return;
        }

        checkoutLog("checkout-order", "orphan reconcile: retrieve + complete attempt", {
          shop: shopDomain,
          txnid: safeTxnid,
          attempt: i + 1,
        });

        const result = await completeCheckoutPaymentAndCreateOrder({
          shop: shopDomain,
          txnid: safeTxnid,
          paymentResult: null,
        });

        checkoutLog("checkout-order", "orphan reconcile: order ready", {
          txnid: safeTxnid,
          orderName: result.orderName,
          alreadyCompleted: result.alreadyCompleted,
          attempt: i + 1,
        });
        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        checkoutError("checkout-order", "orphan reconcile attempt failed", error, {
          shop: shopDomain,
          txnid: safeTxnid,
          attempt: i + 1,
          message,
        });
        // Keep retrying — typical failure is "not marked successful yet" while UPI settles.
      }
    }
  })();
}

/** @deprecated Prefer scheduleGatewayOrphanReconcile */
export function scheduleEasebuzzOrphanReconcile(params) {
  return scheduleGatewayOrphanReconcile(params);
}

let easebuzzPendingReconcileLoopStarted = false;

/**
 * Durable backup for scheduleEasebuzzOrphanReconcile: periodically retry pending SCA
 * drafts so paid checkouts still become Shopify orders after client retries die or
 * the Node process restarts (in-memory timers are lost).
 *
 * @param {{ intervalMs?: number; maxAgeMs?: number }} [params]
 */
export function startEasebuzzPendingDraftReconcileLoop({
  intervalMs = 120_000,
  maxAgeMs = 48 * 60 * 60 * 1000,
} = {}) {
  if (easebuzzPendingReconcileLoopStarted) return;
  easebuzzPendingReconcileLoopStarted = true;

  const tick = async () => {
    let drafts = [];
    try {
      drafts = await findPendingEasebuzzDraftsForReconcile({ maxAgeMs, limit: 25 });
    } catch (error) {
      checkoutError("checkout-order", "pending easebuzz sweep: list failed", error);
      return;
    }

    if (drafts.length === 0) return;

    checkoutLog("checkout-order", "pending easebuzz sweep: checking drafts", {
      count: drafts.length,
    });

    for (const draft of drafts) {
      try {
        const result = await completeCheckoutPaymentAndCreateOrder({
          shop: draft.shop,
          txnid: draft.txnid,
          paymentResult: null,
          processor: "easebuzz",
        });
        checkoutLog("checkout-order", "pending easebuzz sweep: order ready", {
          txnid: draft.txnid,
          orderName: result.orderName,
          alreadyCompleted: result.alreadyCompleted,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // Typical: still unpaid / initiated — keep for next tick.
        checkoutLog("checkout-order", "pending easebuzz sweep: still open", {
          txnid: draft.txnid,
          message,
        });
      }
    }
  };

  void tick();
  setInterval(() => {
    void tick();
  }, Math.max(30_000, intervalMs));
}

/** ~61 minutes total: covers long Razorpay method retries (EMI / UPI / card). */
const RAZORPAY_ORPHAN_DELAYS_MS = [
  60_000, 120_000, 180_000, 300_000, 300_000, 300_000, 600_000, 600_000, 600_000, 600_000,
];

export function scheduleRazorpayOrphanReconcile(params) {
  return scheduleGatewayOrphanReconcile({
    ...params,
    delaysMs: RAZORPAY_ORPHAN_DELAYS_MS,
  });
}

/**
 * Resume path: re-check pending Razorpay drafts for this shopper and complete any that are captured.
 *
 * @param {{
 *   shop: string;
 *   phoneE164?: string;
 *   email?: string;
 *   checkoutSessionId?: string;
 * }} params
 */
export async function resumePendingRazorpayCheckoutOrders({
  shop,
  phoneE164,
  email,
  checkoutSessionId,
}) {
  const drafts = await findPendingRazorpayDraftsForShopper({
    shop,
    phoneE164,
    email,
    checkoutSessionId,
  });

  const completed = [];
  for (const draft of drafts) {
    try {
      const result = await completeCheckoutPaymentAndCreateOrder({
        shop: draft.shop,
        txnid: draft.txnid,
        paymentResult: null,
        processor: "razorpay",
      });
      if (result?.statusPageUrl) {
        completed.push({
          txnid: draft.txnid,
          orderId: result.orderId,
          orderName: result.orderName,
          statusPageUrl: result.statusPageUrl,
          alreadyCompleted: result.alreadyCompleted,
        });
      }
    } catch (error) {
      checkoutLog("checkout-order", "resume: draft still unpaid or failed", {
        txnid: draft.txnid,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { checked: drafts.length, completed };
}

