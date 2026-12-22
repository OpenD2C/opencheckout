import prisma from "../db.server";
import { normalizeShopDomain } from "./shopify-admin.server";

const DEFAULT_STOREFRONT_BY_SHOP = {};

const DEFAULT_VARIABLE_MAP = {
  "1": "imageUrl",
  "2": "name",
  "3": "recoveryUrl",
  "4": "unsubscribeUrl",
};

export function defaultAbandonedCheckoutSettings() {
  return {
    whatsappEnabled: false,
    whatsappTemplateId: "checkout_reminder_001",
    whatsappTemplateLanguage: "en",
    whatsappVariableMap: { ...DEFAULT_VARIABLE_MAP },
    whatsappHeaderImageDataUrl: "",
    discountEnabled: false,
    discountType: "percent",
    discountValue: 10,
    storefrontOrigin: "",
  };
}

function parseVariableMap(raw) {
  const fallback = { ...DEFAULT_VARIABLE_MAP };
  let parsed = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return fallback;
    }
  }
  if (!parsed || typeof parsed !== "object") return fallback;
  const out = {};
  for (const [k, v] of Object.entries(parsed)) {
    const key = String(k).trim();
    if (!key) continue;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const type = String(v.type || v.source || "").trim();
      if (type === "manual") {
        out[key] = { type: "manual", value: String(v.value ?? "") };
        continue;
      }
    }
    const val = String(v ?? "").trim();
    if (!val) continue;
    if (val === "manual" || val.startsWith("manual:")) {
      out[key] = {
        type: "manual",
        value: val === "manual" ? "" : val.slice("manual:".length),
      };
      continue;
    }
    out[key] = val;
  }
  return Object.keys(out).length ? out : fallback;
}

export function resolveStorefrontOrigin(shop, storedOrigin) {
  const shopDomain = normalizeShopDomain(shop) || String(shop || "").trim();
  const stored = String(storedOrigin || "").trim().replace(/\/+$/, "");
  if (stored) return stored;
  if (DEFAULT_STOREFRONT_BY_SHOP[shopDomain]) return DEFAULT_STOREFRONT_BY_SHOP[shopDomain];
  if (shopDomain.endsWith(".myshopify.com")) {
    return `https://${shopDomain.replace(".myshopify.com", "")}.myshopify.com`;
  }
  return String(process.env.STOREFRONT_URL || "").replace(/\/+$/, "");
}

/**
 * @param {string} shop
 */
export async function getAbandonedCheckoutSettingsForShop(shop) {
  const shopDomain = normalizeShopDomain(shop) || String(shop || "").trim();
  const defaults = defaultAbandonedCheckoutSettings();
  if (!shopDomain) return defaults;

  try {
    const row = await prisma.abandonedCheckoutSettings.findUnique({
      where: { shop: shopDomain },
    });
    if (!row) {
      return {
        ...defaults,
        storefrontOrigin: resolveStorefrontOrigin(shopDomain, ""),
      };
    }
    return {
      whatsappEnabled: Boolean(row.whatsappEnabled),
      whatsappTemplateId: row.whatsappTemplateId || defaults.whatsappTemplateId,
      whatsappTemplateLanguage: row.whatsappTemplateLanguage || "en",
      whatsappVariableMap: parseVariableMap(row.whatsappVariableMapJson),
      whatsappHeaderImageDataUrl: String(row.whatsappHeaderImageDataUrl || "").trim(),
      discountEnabled: Boolean(row.discountEnabled),
      discountType: row.discountType === "fixed" ? "fixed" : "percent",
      discountValue: Number(row.discountValue) || 0,
      storefrontOrigin: resolveStorefrontOrigin(shopDomain, row.storefrontOrigin),
    };
  } catch (error) {
    console.error("getAbandonedCheckoutSettingsForShop failed:", error);
    return {
      ...defaults,
      storefrontOrigin: resolveStorefrontOrigin(shopDomain, ""),
    };
  }
}

/**
 * @param {{ shop: string; patch: Record<string, unknown> }} input
 */
export async function upsertAbandonedCheckoutSettingsForShop({ shop, patch }) {
  const shopDomain = normalizeShopDomain(shop) || String(shop || "").trim();
  if (!shopDomain) throw new Error("Invalid shop");

  const current = await getAbandonedCheckoutSettingsForShop(shopDomain);
  const next = {
    whatsappEnabled:
      patch.whatsappEnabled !== undefined
        ? Boolean(patch.whatsappEnabled)
        : current.whatsappEnabled,
    whatsappTemplateId:
      patch.whatsappTemplateId !== undefined
        ? String(patch.whatsappTemplateId || current.whatsappTemplateId)
        : current.whatsappTemplateId,
    whatsappTemplateLanguage:
      patch.whatsappTemplateLanguage !== undefined
        ? String(patch.whatsappTemplateLanguage || "en")
        : current.whatsappTemplateLanguage,
    whatsappVariableMap:
      patch.whatsappVariableMap !== undefined
        ? parseVariableMap(patch.whatsappVariableMap)
        : current.whatsappVariableMap,
    whatsappHeaderImageDataUrl:
      patch.whatsappHeaderImageDataUrl !== undefined
        ? String(patch.whatsappHeaderImageDataUrl || "").trim()
        : current.whatsappHeaderImageDataUrl || "",
    discountEnabled:
      patch.discountEnabled !== undefined
        ? Boolean(patch.discountEnabled)
        : current.discountEnabled,
    discountType:
      patch.discountType !== undefined
        ? patch.discountType === "fixed"
          ? "fixed"
          : "percent"
        : current.discountType,
    discountValue:
      patch.discountValue !== undefined
        ? Math.max(0, Number(patch.discountValue) || 0)
        : current.discountValue,
    storefrontOrigin:
      patch.storefrontOrigin !== undefined
        ? String(patch.storefrontOrigin || "").replace(/\/+$/, "")
        : current.storefrontOrigin,
  };

  if (next.discountType === "percent") {
    next.discountValue = Math.min(100, next.discountValue);
  }

  await prisma.abandonedCheckoutSettings.upsert({
    where: { shop: shopDomain },
    create: {
      shop: shopDomain,
      whatsappEnabled: next.whatsappEnabled,
      whatsappTemplateId: next.whatsappTemplateId,
      whatsappTemplateLanguage: next.whatsappTemplateLanguage,
      whatsappVariableMapJson: JSON.stringify(next.whatsappVariableMap),
      whatsappHeaderImageDataUrl: next.whatsappHeaderImageDataUrl || null,
      discountEnabled: next.discountEnabled,
      discountType: next.discountType,
      discountValue: next.discountValue,
      storefrontOrigin: next.storefrontOrigin || null,
    },
    update: {
      whatsappEnabled: next.whatsappEnabled,
      whatsappTemplateId: next.whatsappTemplateId,
      whatsappTemplateLanguage: next.whatsappTemplateLanguage,
      whatsappVariableMapJson: JSON.stringify(next.whatsappVariableMap),
      whatsappHeaderImageDataUrl: next.whatsappHeaderImageDataUrl || null,
      discountEnabled: next.discountEnabled,
      discountType: next.discountType,
      discountValue: next.discountValue,
      storefrontOrigin: next.storefrontOrigin || null,
    },
  });

  return next;
}

/**
 * @param {string} shop
 * @param {number | { idleMinutes?: number; from?: string; to?: string }} [idleMinutesOrOpts]
 * @param {{ from?: string; to?: string }} [maybeOpts]
 */
export async function getAbandonedCheckoutStatsForShop(
  shop,
  idleMinutesOrOpts = 60,
  maybeOpts = {},
) {
  const opts =
    idleMinutesOrOpts && typeof idleMinutesOrOpts === "object"
      ? idleMinutesOrOpts
      : { idleMinutes: idleMinutesOrOpts, ...maybeOpts };
  const idleMinutes = opts.idleMinutes ?? 60;

  const shopDomain = normalizeShopDomain(shop) || String(shop || "").trim();
  if (!shopDomain) {
    return {
      abandoned: 0,
      whatsappSent: 0,
      recovered: 0,
      recoveredAmountMinor: 0,
      linkOpened: 0,
      daily: [],
      recoveryRatePct: 0,
      whatsappRatePct: 0,
      from: "",
      to: "",
      dateFiltered: false,
    };
  }

  const idle = Math.max(15, Math.min(24 * 60, Math.floor(Number(idleMinutes) || 60)));
  const cutoff = new Date(Date.now() - idle * 60 * 1000);

  const fromRaw = String(opts.from || "").trim();
  const toRaw = String(opts.to || "").trim();
  const ymd = /^\d{4}-\d{2}-\d{2}$/;
  let dateFrom = null;
  let dateTo = null;
  if (ymd.test(fromRaw)) {
    const d = new Date(`${fromRaw}T00:00:00+05:30`);
    if (!Number.isNaN(d.getTime())) dateFrom = d;
  }
  if (ymd.test(toRaw)) {
    const d = new Date(`${toRaw}T23:59:59.999+05:30`);
    if (!Number.isNaN(d.getTime())) dateTo = d;
  }
  if (dateFrom && dateTo && dateFrom > dateTo) {
    const tmp = dateFrom;
    dateFrom = dateTo;
    dateTo = tmp;
  }
  const dateFiltered = Boolean(dateFrom || dateTo);
  const since = dateFiltered
    ? dateFrom || new Date(0)
    : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const until = dateFiltered ? dateTo || new Date("2099-12-31T23:59:59.999Z") : null;

  const abandonedPromise = dateFiltered
    ? prisma.$queryRaw`
        SELECT COUNT(*)::int AS n
        FROM "CheckoutSession" s
        WHERE s.shop = ${shopDomain}
          AND s."phoneE164" IS NOT NULL
          AND length(trim(s."phoneE164")) > 0
          AND s.status <> 'completed'
          AND s."updatedAt" < ${cutoff}
          AND s."updatedAt" >= ${since}
          AND s."updatedAt" <= ${until}
          AND NOT EXISTS (
            SELECT 1 FROM "CheckoutPaymentDraft" d
            WHERE d."checkoutSessionId" = s.id AND d.status = 'completed'
          )
      `
    : prisma.$queryRaw`
        SELECT COUNT(*)::int AS n
        FROM "CheckoutSession" s
        WHERE s.shop = ${shopDomain}
          AND s."phoneE164" IS NOT NULL
          AND length(trim(s."phoneE164")) > 0
          AND s.status <> 'completed'
          AND s."updatedAt" < ${cutoff}
          AND NOT EXISTS (
            SELECT 1 FROM "CheckoutPaymentDraft" d
            WHERE d."checkoutSessionId" = s.id AND d.status = 'completed'
          )
      `;

  const sentPromise = until
    ? prisma.$queryRaw`
        SELECT COUNT(*)::int AS n
        FROM "AbandonedCheckoutWhatsAppSend" w
        WHERE w.shop = ${shopDomain}
          AND w."createdAt" >= ${since}
          AND w."createdAt" <= ${until}
          AND w.status = 'sent'
      `.catch(() => [{ n: 0 }])
    : prisma.$queryRaw`
        SELECT COUNT(*)::int AS n
        FROM "AbandonedCheckoutWhatsAppSend" w
        WHERE w.shop = ${shopDomain}
          AND w."createdAt" >= ${since}
          AND w.status = 'sent'
      `.catch(() => [{ n: 0 }]);

  const recoveredPromise = until
    ? prisma.$queryRaw`
        SELECT COUNT(*)::int AS n, COALESCE(SUM(s."totalMinor"), 0)::bigint AS "amountMinor"
        FROM "CheckoutSession" s
        WHERE s.shop = ${shopDomain}
          AND s.status = 'completed'
          AND s."updatedAt" >= ${since}
          AND s."updatedAt" <= ${until}
          AND EXISTS (
            SELECT 1 FROM "CheckoutRecoveryLink" r
            WHERE r."checkoutSessionId" = s.id AND r."useCount" > 0
          )
      `.catch(() => [{ n: 0, amountMinor: 0 }])
    : prisma.$queryRaw`
        SELECT COUNT(*)::int AS n, COALESCE(SUM(s."totalMinor"), 0)::bigint AS "amountMinor"
        FROM "CheckoutSession" s
        WHERE s.shop = ${shopDomain}
          AND s.status = 'completed'
          AND s."updatedAt" >= ${since}
          AND EXISTS (
            SELECT 1 FROM "CheckoutRecoveryLink" r
            WHERE r."checkoutSessionId" = s.id AND r."useCount" > 0
          )
      `.catch(() => [{ n: 0, amountMinor: 0 }]);

  const openedPromise = until
    ? prisma.$queryRaw`
        SELECT COUNT(*)::int AS n
        FROM "CheckoutRecoveryLink" r
        WHERE r.shop = ${shopDomain}
          AND r."useCount" > 0
          AND COALESCE(r."usedAt", r."createdAt") >= ${since}
          AND COALESCE(r."usedAt", r."createdAt") <= ${until}
      `.catch(() => [{ n: 0 }])
    : prisma.$queryRaw`
        SELECT COUNT(*)::int AS n
        FROM "CheckoutRecoveryLink" r
        WHERE r.shop = ${shopDomain}
          AND r."useCount" > 0
          AND r."createdAt" >= ${since}
      `.catch(() => [{ n: 0 }]);

  // Daily chart window (IST days): filter range capped to today, max 120 days.
  const seriesEnd = until && until.getTime() < Date.now() ? until : new Date();
  const seriesStart = new Date(
    Math.max(since.getTime(), seriesEnd.getTime() - 119 * 24 * 60 * 60 * 1000),
  );

  const recoveredDailyPromise = prisma.$queryRaw`
      SELECT to_char((s."updatedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day,
             COUNT(*)::int AS n,
             COALESCE(SUM(s."totalMinor"), 0)::bigint AS "amountMinor"
      FROM "CheckoutSession" s
      WHERE s.shop = ${shopDomain}
        AND s.status = 'completed'
        AND s."updatedAt" >= ${seriesStart}
        AND s."updatedAt" <= ${seriesEnd}
        AND EXISTS (
          SELECT 1 FROM "CheckoutRecoveryLink" r
          WHERE r."checkoutSessionId" = s.id AND r."useCount" > 0
        )
      GROUP BY 1
    `.catch(() => []);

  const sentDailyPromise = prisma.$queryRaw`
      SELECT to_char((w."createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day,
             COUNT(*)::int AS n
      FROM "AbandonedCheckoutWhatsAppSend" w
      WHERE w.shop = ${shopDomain}
        AND w.status = 'sent'
        AND w."createdAt" >= ${seriesStart}
        AND w."createdAt" <= ${seriesEnd}
      GROUP BY 1
    `.catch(() => []);

  const [abandonedRows, sentRows, recoveredRows, openedRows, recoveredDaily, sentDaily] =
    await Promise.all([
      abandonedPromise,
      sentPromise,
      recoveredPromise,
      openedPromise,
      recoveredDailyPromise,
      sentDailyPromise,
    ]);

  const istYmd = (d) =>
    new Date(d.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
  const recoveredByDay = new Map(
    (recoveredDaily || []).map((r) => [
      String(r.day),
      { n: Number(r.n || 0), amountMinor: Number(r.amountMinor || 0) },
    ]),
  );
  const sentByDay = new Map((sentDaily || []).map((r) => [String(r.day), Number(r.n || 0)]));
  const daily = [];
  const lastDay = istYmd(seriesEnd);
  for (
    let cursor = new Date(`${istYmd(seriesStart)}T00:00:00Z`);
    cursor.toISOString().slice(0, 10) <= lastDay;
    cursor = new Date(cursor.getTime() + 24 * 60 * 60 * 1000)
  ) {
    const day = cursor.toISOString().slice(0, 10);
    const rec = recoveredByDay.get(day);
    daily.push({
      day,
      recovered: rec?.n || 0,
      recoveredAmountMinor: rec?.amountMinor || 0,
      whatsappSent: sentByDay.get(day) || 0,
    });
  }

  const abandoned = Number(abandonedRows?.[0]?.n || 0);
  const whatsappSent = Number(sentRows?.[0]?.n || 0);
  const recovered = Number(recoveredRows?.[0]?.n || 0);
  const recoveredAmountMinor = Number(recoveredRows?.[0]?.amountMinor || 0);
  const linkOpened = Number(openedRows?.[0]?.n || 0);
  const base = Math.max(abandoned + recovered, 1);

  return {
    abandoned,
    whatsappSent,
    recovered,
    recoveredAmountMinor,
    linkOpened,
    recoveryRatePct: Math.round((recovered / base) * 1000) / 10,
    whatsappRatePct:
      abandoned + whatsappSent > 0
        ? Math.round((whatsappSent / Math.max(abandoned, whatsappSent, 1)) * 1000) / 10
        : 0,
    from: dateFrom ? fromRaw : "",
    to: dateTo ? toRaw : "",
    dateFiltered,
    daily,
  };
}
