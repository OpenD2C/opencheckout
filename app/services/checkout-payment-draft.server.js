import prisma from "../db.server";
import { normalizeShopDomain } from "./shopify-admin.server";

const STALE_COMPLETING_MS = 90_000;

/**
 * @param {{
 *   shop: string;
 *   txnid: string;
 *   amountMinor: number;
 *   currency?: string;
 *   payload: Record<string, unknown>;
 *   checkoutSessionId?: string;
 * }} params
 */
export async function createCheckoutPaymentDraft({
  shop,
  txnid,
  amountMinor,
  currency = "INR",
  payload,
  checkoutSessionId,
}) {
  const shopDomain = normalizeShopDomain(shop);
  return prisma.checkoutPaymentDraft.create({
    data: {
      shop: shopDomain,
      txnid,
      amountMinor: Math.round(amountMinor),
      currency,
      payload,
      checkoutSessionId: checkoutSessionId ? String(checkoutSessionId).trim() : null,
    },
  });
}

/**
 * @param {string} txnid
 */
export async function getCheckoutPaymentDraftByTxnid(txnid) {
  return prisma.checkoutPaymentDraft.findUnique({
    where: { txnid: String(txnid || "").trim() },
  });
}

/**
 * Atomically claim a pending draft for order creation (pending → completing).
 * Also reclaims a stale `completing` lock (process crash / hung create).
 *
 * @param {string} txnid
 * @returns {Promise<boolean>} true if this caller owns the create
 */
export async function claimCheckoutPaymentDraftForComplete(txnid) {
  const safeTxnid = String(txnid || "").trim();
  if (!safeTxnid) return false;

  const pendingClaim = await prisma.checkoutPaymentDraft.updateMany({
    where: { txnid: safeTxnid, status: "pending" },
    data: { status: "completing" },
  });
  if (pendingClaim.count === 1) return true;

  const staleBefore = new Date(Date.now() - STALE_COMPLETING_MS);
  // Touch updatedAt explicitly so concurrent reclaimers lose the stale window.
  const staleClaim = await prisma.checkoutPaymentDraft.updateMany({
    where: {
      txnid: safeTxnid,
      status: "completing",
      updatedAt: { lt: staleBefore },
    },
    data: { status: "completing", updatedAt: new Date() },
  });
  return staleClaim.count === 1;
}

/**
 * Release a failed claim so another 5-or-6 path can retry (completing → pending).
 * Only releases if still completing and no Shopify order is stored yet.
 *
 * @param {string} txnid
 */
export async function releaseCheckoutPaymentDraftCompleteClaim(txnid) {
  const safeTxnid = String(txnid || "").trim();
  if (!safeTxnid) return;
  await prisma.checkoutPaymentDraft.updateMany({
    where: {
      txnid: safeTxnid,
      status: "completing",
      shopifyOrderId: null,
    },
    data: { status: "pending" },
  });
}

/**
 * Wait while another path holds `completing`, then return the completed draft if ready.
 *
 * @param {string} txnid
 * @param {{ timeoutMs?: number; pollMs?: number }} [options]
 */
export async function waitForCheckoutPaymentDraftCompleted(
  txnid,
  { timeoutMs = 45_000, pollMs = 400 } = {},
) {
  const safeTxnid = String(txnid || "").trim();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const draft = await getCheckoutPaymentDraftByTxnid(safeTxnid);
    if (!draft) return null;
    if (draft.status === "completed" && draft.statusPageUrl) {
      return draft;
    }
    if (draft.status === "pending") {
      // Other path released the claim — caller may try claim again.
      return draft;
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  return getCheckoutPaymentDraftByTxnid(safeTxnid);
}

/**
 * @param {{
 *   txnid: string;
 *   shopifyOrderId: string;
 *   shopifyOrderName: string;
 *   statusPageUrl: string;
 * }} params
 */
export async function markCheckoutPaymentDraftCompleted({
  txnid,
  shopifyOrderId,
  shopifyOrderName,
  statusPageUrl,
}) {
  return prisma.checkoutPaymentDraft.update({
    where: { txnid },
    data: {
      status: "completed",
      shopifyOrderId,
      shopifyOrderName,
      statusPageUrl,
    },
  });
}

function normalizePhoneLast10(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : "";
}

/**
 * Pending/completing Easebuzz drafts (SCA*) for background orphan reconcile.
 * Survives process restarts — unlike in-memory scheduleEasebuzzOrphanReconcile timers.
 *
 * @param {{ maxAgeMs?: number; limit?: number }} [params]
 */
export async function findPendingEasebuzzDraftsForReconcile({
  maxAgeMs = 48 * 60 * 60 * 1000,
  limit = 25,
} = {}) {
  const since = new Date(Date.now() - Math.max(60_000, maxAgeMs));
  const rows = await prisma.checkoutPaymentDraft.findMany({
    where: {
      status: { in: ["pending", "completing"] },
      createdAt: { gte: since },
      txnid: { startsWith: "SCA" },
    },
    orderBy: { createdAt: "asc" },
    take: Math.max(1, Math.min(100, limit)),
  });

  return rows.filter((row) => {
    const payload = /** @type {Record<string, unknown>} */ (row.payload || {});
    const processor = String(payload.processor || "easebuzz").trim().toLowerCase();
    return processor === "easebuzz" || processor === "";
  });
}

/**
 * Pending Razorpay drafts for a returning shopper (last 24h by default).
 * Used on login / reopen so a late `payment.captured` still creates the Shopify order.
 *
 * @param {{
 *   shop: string;
 *   phoneE164?: string;
 *   email?: string;
 *   checkoutSessionId?: string;
 *   maxAgeMs?: number;
 *   limit?: number;
 * }} params
 */
export async function findPendingRazorpayDraftsForShopper({
  shop,
  phoneE164,
  email,
  checkoutSessionId,
  maxAgeMs = 24 * 60 * 60 * 1000,
  limit = 8,
}) {
  const shopDomain = normalizeShopDomain(shop);
  if (!shopDomain) return [];

  const phone10 = normalizePhoneLast10(phoneE164);
  const emailNorm = String(email || "").trim().toLowerCase();
  const sessionId = String(checkoutSessionId || "").trim();
  if (!phone10 && !emailNorm && !sessionId) return [];

  const since = new Date(Date.now() - Math.max(60_000, maxAgeMs));
  const rows = await prisma.checkoutPaymentDraft.findMany({
    where: {
      shop: shopDomain,
      status: { in: ["pending", "completing"] },
      createdAt: { gte: since },
      txnid: { startsWith: "order_" },
    },
    orderBy: { createdAt: "desc" },
    take: 40,
  });

  const matched = [];
  for (const row of rows) {
    const payload = /** @type {Record<string, unknown>} */ (row.payload || {});
    if (String(payload.processor || "").toLowerCase() !== "razorpay") continue;

    const payloadPhone = normalizePhoneLast10(
      payload.phoneE164 || payload.phone || "",
    );
    const payloadEmail = String(payload.email || "").trim().toLowerCase();
    const payloadSession = String(payload.checkoutSessionId || row.checkoutSessionId || "").trim();

    const phoneMatch = phone10 && payloadPhone && phone10 === payloadPhone;
    const emailMatch = emailNorm && payloadEmail && emailNorm === payloadEmail;
    const sessionMatch = sessionId && payloadSession && sessionId === payloadSession;

    if (phoneMatch || emailMatch || sessionMatch) {
      matched.push(row);
    }
    if (matched.length >= limit) break;
  }

  return matched;
}
