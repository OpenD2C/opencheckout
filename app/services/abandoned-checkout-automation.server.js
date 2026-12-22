import prisma from "../db.server";
import { ABANDONED_CHECKOUT_IDLE_MINUTES } from "./abandoned-checkouts.server";
import { getAbandonedCheckoutSettingsForShop } from "./abandoned-checkout-settings.server";
import { ensureCheckoutRecoveryLink } from "./checkout-recovery-link.server";
import { normalizeShopDomain } from "./shopify-admin.server";
import {
  isAbandonedWhatsAppSendEnabled,
  sendZokoTemplateMessage,
} from "./zoko-send.server";
import {
  isPlivoWhatsAppProvider,
  plivoButtonSuffix,
  plivoCartRecoveryTemplateName,
  plivoFirstName,
  sendPlivoTemplateMessage,
} from "./plivo-send.server";
import { recordWhatsAppMessage } from "./whatsapp.server";
import { fillTemplateBody, templateButtonUrl, WHATSAPP_TEMPLATES } from "../utils/whatsapp-templates";
import {
  buildAbandonedHeaderImagePublicUrl,
  buildAbandonedRecoveryDiscountCode,
  resolveAbandonedTemplateArgs,
} from "../utils/abandoned-checkout-variables";

const DEFAULT_BATCH = 25;
const DEFAULT_MAX_AGE_HOURS = 72;

function storeDisplayName(shop, settings) {
  const origin = String(settings?.storefrontOrigin || "");
  try {
    if (origin) {
      const host = new URL(origin).hostname.replace(/^www\./, "");
      if (host) return host.split(".")[0] || host;
    }
  } catch {
    /* ignore */
  }
  return String(shop || "")
    .replace(/\.myshopify\.com$/i, "")
    .replace(/-/g, " ");
}

/**
 * Live Zoko send only when env is on AND caller did not request dryRun.
 * Default is always dry-run (safe).
 * @param {boolean | undefined} dryRun
 */
export function resolveAbandonedSendDryRun(dryRun) {
  if (dryRun === true) return true;
  if (dryRun === false && isAbandonedWhatsAppSendEnabled()) return false;
  return true;
}

/**
 * Placeholder for creating/ensuring a real Shopify discount code.
 * Recovery links already carry the code string; Admin discountCreate comes later.
 *
 * @param {{ shop: string; code: string | null; settings: Record<string, unknown> }} input
 */
export async function ensureAbandonedShopifyDiscountReady({ shop, code, settings }) {
  if (!code) {
    return {
      ok: true,
      code: null,
      ensured: false,
      note: "discount disabled — no Shopify code needed",
    };
  }
  return {
    ok: true,
    code,
    ensured: false,
    shop: normalizeShopDomain(shop) || shop,
    discountType: settings?.discountType || "percent",
    discountValue: Number(settings?.discountValue) || 0,
    note: "Shopify discount ensure not wired yet — code attached to recovery link only",
  };
}

/**
 * Abandoned carts eligible for a first WhatsApp recovery send.
 *
 * @param {{
 *   shop: string;
 *   idleMinutes?: number;
 *   maxAgeHours?: number;
 *   limit?: number;
 *   excludeDryRun?: boolean;
 * }} params
 */
export async function listAbandonedWhatsAppCandidatesForShop({
  shop,
  idleMinutes = ABANDONED_CHECKOUT_IDLE_MINUTES,
  maxAgeHours = DEFAULT_MAX_AGE_HOURS,
  limit = DEFAULT_BATCH,
  excludeDryRun = true,
}) {
  const shopDomain = normalizeShopDomain(shop) || String(shop || "").trim();
  if (!shopDomain) return [];

  const idle = Math.max(15, Math.min(24 * 60, Math.floor(Number(idleMinutes) || 60)));
  const ageHours = Math.max(
    1,
    Math.min(14 * 24, Math.floor(Number(maxAgeHours) || DEFAULT_MAX_AGE_HOURS)),
  );
  const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || DEFAULT_BATCH)));
  const cutoffIdle = new Date(Date.now() - idle * 60 * 1000);
  const cutoffMaxAge = new Date(Date.now() - ageHours * 60 * 60 * 1000);

  const rows = excludeDryRun
    ? await prisma.$queryRaw`
        SELECT
          s.id,
          s.shop,
          s."phoneE164" AS phone,
          s."updatedAt" AS "updatedAt",
          c."displayName" AS "customerDisplayName",
          c."firstName" AS "customerFirstName",
          c."lastName" AS "customerLastName",
          (
            SELECT d.payload->>'customerName'
            FROM "CheckoutPaymentDraft" d
            WHERE d."checkoutSessionId" = s.id
            ORDER BY d."createdAt" DESC
            LIMIT 1
          ) AS "draftCustomerName",
          (
            SELECT a."fullName"
            FROM "Address" a
            WHERE a."customerId" = c.id
            ORDER BY a."isLastUsed" DESC, a."lastUsedAt" DESC NULLS LAST, a."isDefault" DESC
            LIMIT 1
          ) AS "addressFullName",
          (
            SELECT li."imageUrl"
            FROM "CheckoutLineItem" li
            WHERE li."checkoutSessionId" = s.id
            ORDER BY li."sortOrder" ASC
            LIMIT 1
          ) AS "imageUrl"
        FROM "CheckoutSession" s
        LEFT JOIN "Customer" c
          ON c.shop = s.shop
         AND c."phoneE164" = s."phoneE164"
        WHERE s.shop = ${shopDomain}
          AND s."phoneE164" IS NOT NULL
          AND length(trim(s."phoneE164")) > 0
          AND s.status <> 'completed'
          AND s."updatedAt" < ${cutoffIdle}
          AND s."updatedAt" >= ${cutoffMaxAge}
          AND NOT EXISTS (
            SELECT 1 FROM "CheckoutPaymentDraft" d
            WHERE d."checkoutSessionId" = s.id AND d.status = 'completed'
          )
          AND NOT EXISTS (
            SELECT 1 FROM "AbandonedCheckoutWhatsAppSend" w
            WHERE w."checkoutSessionId" = s.id
              AND w.shop = s.shop
              AND w.status IN ('sent', 'dry_run', 'queued')
          )
        ORDER BY s."updatedAt" ASC
        LIMIT ${safeLimit}
      `
    : await prisma.$queryRaw`
        SELECT
          s.id,
          s.shop,
          s."phoneE164" AS phone,
          s."updatedAt" AS "updatedAt",
          c."displayName" AS "customerDisplayName",
          c."firstName" AS "customerFirstName",
          c."lastName" AS "customerLastName",
          (
            SELECT d.payload->>'customerName'
            FROM "CheckoutPaymentDraft" d
            WHERE d."checkoutSessionId" = s.id
            ORDER BY d."createdAt" DESC
            LIMIT 1
          ) AS "draftCustomerName",
          (
            SELECT a."fullName"
            FROM "Address" a
            WHERE a."customerId" = c.id
            ORDER BY a."isLastUsed" DESC, a."lastUsedAt" DESC NULLS LAST, a."isDefault" DESC
            LIMIT 1
          ) AS "addressFullName",
          (
            SELECT li."imageUrl"
            FROM "CheckoutLineItem" li
            WHERE li."checkoutSessionId" = s.id
            ORDER BY li."sortOrder" ASC
            LIMIT 1
          ) AS "imageUrl"
        FROM "CheckoutSession" s
        LEFT JOIN "Customer" c
          ON c.shop = s.shop
         AND c."phoneE164" = s."phoneE164"
        WHERE s.shop = ${shopDomain}
          AND s."phoneE164" IS NOT NULL
          AND length(trim(s."phoneE164")) > 0
          AND s.status <> 'completed'
          AND s."updatedAt" < ${cutoffIdle}
          AND s."updatedAt" >= ${cutoffMaxAge}
          AND NOT EXISTS (
            SELECT 1 FROM "CheckoutPaymentDraft" d
            WHERE d."checkoutSessionId" = s.id AND d.status = 'completed'
          )
          AND NOT EXISTS (
            SELECT 1 FROM "AbandonedCheckoutWhatsAppSend" w
            WHERE w."checkoutSessionId" = s.id
              AND w.shop = s.shop
              AND w.status = 'sent'
          )
        ORDER BY s."updatedAt" ASC
        LIMIT ${safeLimit}
      `;

  return (rows || []).map((row) => {
    const name =
      String(row.customerDisplayName || "").trim() ||
      [row.customerFirstName, row.customerLastName].filter(Boolean).join(" ").trim() ||
      String(row.draftCustomerName || "").trim() ||
      String(row.addressFullName || "").trim() ||
      "";
    return {
      id: row.id,
      shop: row.shop,
      phone: String(row.phone || "").trim(),
      name,
      imageUrl: row.imageUrl ? String(row.imageUrl) : "",
      updatedAt: row.updatedAt,
    };
  });
}

/**
 * Shops that have WhatsApp recovery enabled in settings.
 */
export async function listShopsWithAbandonedWhatsAppEnabled() {
  try {
    const rows = await prisma.abandonedCheckoutSettings.findMany({
      where: { whatsappEnabled: true },
      select: { shop: true },
    });
    return rows.map((r) => r.shop).filter(Boolean);
  } catch (error) {
    console.error("listShopsWithAbandonedWhatsAppEnabled failed:", error);
    return [];
  }
}

async function logWhatsAppSendAttempt({
  shop,
  checkoutSessionId,
  phoneE164,
  templateId,
  status,
  recoveryToken,
  zokoMessageId,
}) {
  try {
    await prisma.abandonedCheckoutWhatsAppSend.create({
      data: {
        shop,
        checkoutSessionId,
        phoneE164: phoneE164 || null,
        templateId,
        status,
        recoveryToken: recoveryToken || null,
        zokoMessageId: zokoMessageId || null,
      },
    });
  } catch (error) {
    console.error("logWhatsAppSendAttempt failed:", error);
  }
}

/**
 * Prepare + optionally send one abandoned WhatsApp recovery message.
 *
 * @param {{
 *   shop: string;
 *   session: { id: string; phone: string; name?: string; imageUrl?: string };
 *   settings?: Record<string, unknown>;
 *   dryRun?: boolean;
 *   persistLog?: boolean;
 * }} input
 */
export async function prepareAbandonedWhatsAppSend({
  shop,
  session,
  settings: settingsInput,
  dryRun,
  persistLog = true,
}) {
  const shopDomain = normalizeShopDomain(shop) || String(shop || "").trim();
  const settings =
    settingsInput || (await getAbandonedCheckoutSettingsForShop(shopDomain));

  if (!settings.whatsappEnabled) {
    return {
      ok: false,
      skipped: true,
      reason: "whatsapp_disabled",
      checkoutSessionId: session?.id,
    };
  }

  const discountCode = buildAbandonedRecoveryDiscountCode(settings);
  const discountReady = await ensureAbandonedShopifyDiscountReady({
    shop: shopDomain,
    code: discountCode,
    settings,
  });

  const appBase = String(process.env.SHOPIFY_APP_URL || "").replace(/\/+$/, "");
  const whatsappSentAt = new Date();
  const link = await ensureCheckoutRecoveryLink({
    shop: shopDomain,
    checkoutSessionId: session.id,
    storefrontOrigin: settings.storefrontOrigin,
    appBaseUrl: appBase,
    discountCode,
    whatsappSentAt,
  });

  const unsubscribeUrl = `${String(settings.storefrontOrigin || "").replace(/\/+$/, "") || String(process.env.STOREFRONT_URL || "").replace(/\/+$/, "")}/pages/contact`;
  const mapKeys = Object.keys(settings.whatsappVariableMap || {});
  const inferredCount = mapKeys.length
    ? Math.max(...mapKeys.map((k) => Number(k) || 0))
    : 4;
  const uploadedImageUrl = settings.whatsappHeaderImageDataUrl
    ? buildAbandonedHeaderImagePublicUrl(shopDomain, appBase)
    : "";

  const templateArgs = resolveAbandonedTemplateArgs({
    variableMap: settings.whatsappVariableMap,
    variableCount: inferredCount,
    context: {
      imageUrl: session.imageUrl || "",
      uploadedImage: uploadedImageUrl,
      name: session.name || "",
      store: storeDisplayName(shopDomain, settings),
      recoveryUrl: link.storefrontUrl,
      discountCode: discountCode || "",
      unsubscribeUrl,
    },
  });

  const effectiveDryRun = resolveAbandonedSendDryRun(dryRun);
  const usePlivo = isPlivoWhatsAppProvider();
  const sentTemplateId = usePlivo
    ? plivoCartRecoveryTemplateName()
    : settings.whatsappTemplateId;
  let sendResult;
  if (usePlivo) {
    const publicBase = String(process.env.PUBLIC_APP_URL || appBase).replace(/\/+$/, "");
    // Plivo needs a URL whose path ends in an image extension.
    const headerImageUrl =
      String(process.env.PLIVO_HEADER_IMAGE_URL || "").trim() ||
      String(session.imageUrl || "") ||
      buildAbandonedHeaderImagePublicUrl(shopDomain, publicBase);
    const plivo = await sendPlivoTemplateMessage({
      phoneE164: session.phone,
      templateName: sentTemplateId,
      headerImageUrl,
      bodyParams: [
        plivoFirstName(session.name),
        discountCode || "",
        String(Math.round(Number(settings.discountValue) || 0)),
      ],
      buttonSuffix: plivoButtonSuffix(link.storefrontUrl),
      dryRun: effectiveDryRun,
    });
    sendResult = { ...plivo, zokoMessageId: plivo.messageId || null, provider: "plivo" };
  } else {
    sendResult = await sendZokoTemplateMessage({
      phoneE164: session.phone,
      templateId: settings.whatsappTemplateId,
      templateLanguage: settings.whatsappTemplateLanguage || "en",
      templateArgs,
      dryRun: effectiveDryRun,
    });
  }

  const status = sendResult.dryRun
    ? "dry_run"
    : sendResult.ok
      ? "sent"
      : sendResult.status || "failed";

  if (persistLog && status !== "dry_run") {
    const bodyParams = [
      plivoFirstName(session.name),
      discountCode || "",
      String(Math.round(Number(settings.discountValue) || 0)),
    ];
    const known = WHATSAPP_TEMPLATES[sentTemplateId];
    await recordWhatsAppMessage({
      shop: shopDomain,
      kind: "abandoned",
      refId: session.id,
      phoneE164: session.phone,
      customerName: session.name || null,
      templateName: sentTemplateId,
      provider: usePlivo ? "plivo" : "zoko",
      providerMessageId: sendResult.zokoMessageId || null,
      status: sendResult.ok ? (usePlivo ? "queued" : "sent") : "failed",
      errorCode: sendResult.ok ? null : String(sendResult.error || "send failed").slice(0, 120),
      headerImageUrl: usePlivo ? sendResult.payload?.template?.components?.[0]?.parameters?.[0]?.media || null : null,
      bodyText: fillTemplateBody(known ? sentTemplateId : "cart_recovery_2", bodyParams),
      buttonText: known?.button?.text || "Check Out Now",
      buttonUrl: link.storefrontUrl || templateButtonUrl("cart_recovery_2", ""),
    });
  }

  if (persistLog) {
    await logWhatsAppSendAttempt({
      shop: shopDomain,
      checkoutSessionId: session.id,
      phoneE164: session.phone,
      templateId: sentTemplateId,
      status,
      recoveryToken: link.token,
      zokoMessageId: sendResult.zokoMessageId,
    });
  }

  return {
    ok: sendResult.ok,
    dryRun: sendResult.dryRun,
    status,
    checkoutSessionId: session.id,
    phone: session.phone,
    recoveryUrl: link.storefrontUrl,
    recoveryToken: link.token,
    discountCode,
    discountReady,
    templateId: sentTemplateId,
    templateArgs: usePlivo ? sendResult.payload?.template : templateArgs,
    zoko: sendResult,
    sendEnabled: isAbandonedWhatsAppSendEnabled(),
  };
}

/**
 * Run abandoned WhatsApp automation for one shop (or all enabled shops).
 *
 * @param {{
 *   shop?: string | null;
 *   limit?: number;
 *   idleMinutes?: number;
 *   maxAgeHours?: number;
 *   dryRun?: boolean;
 *   persistLog?: boolean;
 * }} [options]
 */
export async function runAbandonedWhatsAppAutomation(options = {}) {
  const effectiveDryRun = resolveAbandonedSendDryRun(options.dryRun);

  const shops = options.shop
    ? [normalizeShopDomain(options.shop) || String(options.shop).trim()]
    : await listShopsWithAbandonedWhatsAppEnabled();

  const summary = {
    dryRun: effectiveDryRun,
    sendEnabled: isAbandonedWhatsAppSendEnabled(),
    shops: shops.length,
    prepared: 0,
    skipped: 0,
    failed: 0,
    results: [],
  };

  for (const shop of shops) {
    if (!shop) continue;
    const settings = await getAbandonedCheckoutSettingsForShop(shop);
    if (!settings.whatsappEnabled) {
      summary.skipped += 1;
      continue;
    }

    const candidates = await listAbandonedWhatsAppCandidatesForShop({
      shop,
      idleMinutes: options.idleMinutes,
      maxAgeHours: options.maxAgeHours,
      limit: options.limit,
      // While dry-running, don't re-prepare the same carts every cron tick.
      // When live, only `sent` blocks — prior dry_run rows can be upgraded to real sends.
      excludeDryRun: effectiveDryRun,
    });

    for (const session of candidates) {
      try {
        const result = await prepareAbandonedWhatsAppSend({
          shop,
          session,
          settings,
          dryRun: effectiveDryRun,
          persistLog: options.persistLog !== false,
        });
        if (result.skipped) {
          summary.skipped += 1;
        } else if (result.ok) {
          summary.prepared += 1;
        } else {
          summary.failed += 1;
        }
        summary.results.push({
          shop,
          checkoutSessionId: result.checkoutSessionId,
          status: result.status || result.reason,
          dryRun: result.dryRun,
          recoveryUrl: result.recoveryUrl,
          discountCode: result.discountCode,
          templateArgs: result.templateArgs,
          error: result.zoko?.error || null,
        });
      } catch (error) {
        summary.failed += 1;
        summary.results.push({
          shop,
          checkoutSessionId: session.id,
          status: "failed",
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  if (summary.results.length > 50) {
    summary.results = summary.results.slice(0, 50);
    summary.resultsTruncated = true;
  }

  return summary;
}
