import prisma from "../db.server";
import {
  STORE_COUPON_EXPIRY_GRACE_MS,
  computeStoreCouponDiscountMinor,
  findStoreCoupon,
  storeCouponBlockedReason,
} from "../utils/checkout-store-coupons.js";
import {
  assertCheckoutSessionForShop,
  getCheckoutSessionById,
  recalculateCheckoutSessionTotals,
} from "./checkout-session.server";

/**
 * True when this phone already completed a checkout with the coupon (one use per customer).
 *
 * @param {string} shop
 * @param {string | null | undefined} phoneE164
 * @param {string} code
 * @param {string} [excludeSessionId]
 */
export async function hasPhoneUsedStoreCoupon(shop, phoneE164, code, excludeSessionId) {
  const phone = String(phoneE164 || "").trim();
  if (!phone) return false;
  const used = await prisma.checkoutSession.findFirst({
    where: {
      shop,
      phoneE164: phone,
      status: "completed",
      ...(excludeSessionId ? { id: { not: excludeSessionId } } : {}),
      coupons: { some: { code } },
    },
    select: { id: true },
  });
  return Boolean(used);
}

/**
 * Apply a store coupon (e.g. FESTIVE5) to the checkout session. Replaces any other
 * session coupon — only one discount per order.
 *
 * @param {{ shop: string; sessionId: string; code: string; recoveryDiscountCode?: string }} params
 */
export async function applyStoreCouponToSession({ shop, sessionId, code, recoveryDiscountCode }) {
  const check = await assertCheckoutSessionForShop(sessionId, shop);
  if (!check.ok) return { ok: false, error: check.error, status: check.status };
  const session = check.session;

  // Expired coupons are found so the shopper sees "expired" (storeCouponBlockedReason), not "invalid".
  const coupon = findStoreCoupon(session.shop, code, { includeExpired: true });
  if (!coupon) return { ok: false, error: "Invalid coupon code.", status: 400 };
  if (!session.phoneE164) {
    return { ok: false, error: "Verify your phone number to use coupons.", status: 400 };
  }

  const alreadyUsed = coupon.oncePerCustomer
    ? await hasPhoneUsedStoreCoupon(session.shop, session.phoneE164, coupon.code, session.id)
    : false;
  const blocked = storeCouponBlockedReason(coupon, {
    subtotalMinor: session.subtotalMinor,
    otherDiscountCode: recoveryDiscountCode,
    alreadyUsed,
  });
  if (blocked) return { ok: false, error: blocked, status: 400 };

  await prisma.$transaction([
    prisma.checkoutSessionCoupon.deleteMany({
      where: { checkoutSessionId: session.id, code: { not: coupon.code } },
    }),
    prisma.checkoutSessionCoupon.upsert({
      where: { checkoutSessionId_code: { checkoutSessionId: session.id, code: coupon.code } },
      create: {
        checkoutSessionId: session.id,
        code: coupon.code,
        title: coupon.title,
        discountType: "percentage",
        discountPercent: coupon.value,
        discountMinor: computeStoreCouponDiscountMinor(coupon, session.subtotalMinor),
      },
      update: {
        discountPercent: coupon.value,
        discountMinor: computeStoreCouponDiscountMinor(coupon, session.subtotalMinor),
      },
    }),
  ]);
  await recalculateCheckoutSessionTotals(session.id);
  return { ok: true, session: await getCheckoutSessionById(session.id) };
}

/**
 * @param {{ shop: string; sessionId: string; code: string }} params
 */
export async function removeStoreCouponFromSession({ shop, sessionId, code }) {
  const check = await assertCheckoutSessionForShop(sessionId, shop);
  if (!check.ok) return { ok: false, error: check.error, status: check.status };
  await prisma.checkoutSessionCoupon.deleteMany({
    where: { checkoutSessionId: check.session.id, code: String(code || "").trim().toUpperCase() },
  });
  await recalculateCheckoutSessionTotals(check.session.id);
  return { ok: true, session: await getCheckoutSessionById(check.session.id) };
}

/**
 * Re-check store coupons right before charging / creating the order.
 * Returns an error message when a coupon on the session is no longer valid.
 *
 * @param {{ shop: string; id: string; phoneE164?: string | null; subtotalMinor: number; coupons?: Array<{ code: string }> }} session
 * @param {string} [clientDiscountCode] discount code the modal is charging (e.g. SAVE5 from a recovery link)
 */
export async function validateStoreCouponsForPayment(session, clientDiscountCode) {
  for (const row of session?.coupons || []) {
    const coupon = findStoreCoupon(session.shop, row.code, { includeExpired: true });
    if (!coupon) continue;
    const alreadyUsed = coupon.oncePerCustomer
      ? await hasPhoneUsedStoreCoupon(session.shop, session.phoneE164, coupon.code, session.id)
      : false;
    const clientCode = String(clientDiscountCode || "").trim().toUpperCase();
    const blocked = storeCouponBlockedReason(coupon, {
      subtotalMinor: session.subtotalMinor,
      otherDiscountCode: clientCode && clientCode !== "SCAYSIS-CHECKOUT" ? clientCode : "",
      alreadyUsed,
      graceMs: STORE_COUPON_EXPIRY_GRACE_MS,
    });
    if (blocked) return `${coupon.code}: ${blocked} Remove the coupon and try again.`;
  }
  return null;
}
