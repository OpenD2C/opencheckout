import prisma from "../db.server";
import {
  getAbandonedCheckoutSettingsForShop,
  upsertAbandonedCheckoutSettingsForShop,
} from "./abandoned-checkout-settings.server";
import { adminGraphql, getOfflineSessionForShop, normalizeShopDomain } from "./shopify-admin.server";
import { getPlivoMessageState, plivoFirstName, sendPlivoTemplateMessage } from "./plivo-send.server";
import { isAbandonedWhatsAppSendEnabled } from "./zoko-send.server";
import { WHATSAPP_TEMPLATES, fillTemplateBody, templateButtonUrl } from "../utils/whatsapp-templates";

const MAX_SENDS_PER_RUN = 20;

function shopOf(shop) {
  return normalizeShopDomain(shop) || String(shop || "").trim();
}

/** +91XXXXXXXXXX from any Indian / E.164 phone string; "" when unusable. */
export function toE164(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const digits = s.replace(/\D/g, "");
  if (s.startsWith("+")) return digits.length >= 8 ? `+${digits}` : "";
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `+91${digits.slice(1)}`;
  return "";
}

function rupees(amount) {
  const n = Number(amount) || 0;
  return `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

// ---------- switches ----------

export async function getWhatsAppSwitches(shop) {
  const shopDomain = shopOf(shop);
  const [abandoned, row] = await Promise.all([
    getAbandonedCheckoutSettingsForShop(shopDomain),
    prisma.whatsAppSettings.findUnique({ where: { shop: shopDomain } }),
  ]);
  return {
    abandoned: Boolean(abandoned.whatsappEnabled),
    cod: Boolean(row?.codEnabled),
    tracking: Boolean(row?.trackingEnabled),
    codEnabledAt: row?.codEnabledAt || null,
    trackingEnabledAt: row?.trackingEnabledAt || null,
  };
}

export async function setWhatsAppSwitch(shop, kind, on) {
  const shopDomain = shopOf(shop);
  const enabled = Boolean(on);
  if (kind === "abandoned") {
    await upsertAbandonedCheckoutSettingsForShop({
      shop: shopDomain,
      patch: { whatsappEnabled: enabled },
    });
    return;
  }
  if (kind !== "cod" && kind !== "tracking") throw new Error("Unknown switch");
  const now = new Date();
  const data =
    kind === "cod"
      ? { codEnabled: enabled, ...(enabled ? { codEnabledAt: now } : {}) }
      : { trackingEnabled: enabled, ...(enabled ? { trackingEnabledAt: now } : {}) };
  await prisma.whatsAppSettings.upsert({
    where: { shop: shopDomain },
    create: { shop: shopDomain, ...data },
    update: data,
  });
}

// ---------- log + send ----------

/** Insert or update the WhatsApp page record for one message. Never throws. */
export async function recordWhatsAppMessage(input) {
  try {
    const shopDomain = shopOf(input.shop);
    const data = {
      phoneE164: String(input.phoneE164 || ""),
      customerName: input.customerName || null,
      orderName: input.orderName || null,
      templateName: String(input.templateName || ""),
      provider: input.provider || "plivo",
      providerMessageId: input.providerMessageId || null,
      status: input.status || "queued",
      errorCode: input.errorCode || null,
      headerImageUrl: input.headerImageUrl || null,
      bodyText: input.bodyText || null,
      buttonText: input.buttonText || null,
      buttonUrl: input.buttonUrl || null,
    };
    await prisma.whatsAppMessage.upsert({
      where: {
        shop_kind_refId: { shop: shopDomain, kind: input.kind, refId: String(input.refId) },
      },
      create: { shop: shopDomain, kind: input.kind, refId: String(input.refId), ...data },
      update: data,
    });
  } catch (error) {
    console.error("[whatsapp] record failed", error);
  }
}

async function alreadySent(shop, kind, refId) {
  const row = await prisma.whatsAppMessage.findUnique({
    where: { shop_kind_refId: { shop, kind, refId: String(refId) } },
    select: { status: true },
  });
  return Boolean(row && row.status !== "dry_run");
}

/**
 * Send one approved template through Plivo and record it.
 * @param {{ shop: string; kind: string; refId: string; phoneE164: string; customerName?: string;
 *   orderName?: string; templateName: string; params: string[]; buttonSuffix?: string;
 *   headerImageUrl?: string; dryRun: boolean }} input
 */
async function sendTemplate(input) {
  const t = WHATSAPP_TEMPLATES[input.templateName];
  const res = await sendPlivoTemplateMessage({
    phoneE164: input.phoneE164,
    templateName: input.templateName,
    headerImageUrl: t?.header === "image" ? input.headerImageUrl : undefined,
    bodyParams: input.params,
    buttonSuffix: t?.button?.dynamic ? input.buttonSuffix : undefined,
    dryRun: input.dryRun,
  });
  const status = res.dryRun ? "dry_run" : res.ok ? "queued" : "failed";
  await recordWhatsAppMessage({
    shop: input.shop,
    kind: input.kind,
    refId: input.refId,
    phoneE164: input.phoneE164,
    customerName: input.customerName,
    orderName: input.orderName,
    templateName: input.templateName,
    provider: "plivo",
    providerMessageId: res.messageId,
    status,
    errorCode: res.ok ? null : String(res.error || "send failed").slice(0, 120),
    headerImageUrl: t?.header === "image" ? input.headerImageUrl : null,
    bodyText: fillTemplateBody(input.templateName, input.params),
    buttonText: t?.button?.text || null,
    buttonUrl: templateButtonUrl(input.templateName, input.buttonSuffix || ""),
  });
  return { status, error: res.ok ? null : res.error };
}

// ---------- Shopify order pipelines ----------

const ORDER_FIELDS = `
  id name createdAt cancelledAt displayFinancialStatus paymentGatewayNames statusPageUrl phone
  totalPriceSet { shopMoney { amount } }
  customer { firstName phone }
  shippingAddress { firstName phone }
  billingAddress { firstName phone }
`;

function orderContact(order) {
  const phone = toE164(
    order?.shippingAddress?.phone ||
      order?.phone ||
      order?.customer?.phone ||
      order?.billingAddress?.phone,
  );
  const name =
    order?.shippingAddress?.firstName || order?.customer?.firstName || order?.billingAddress?.firstName || "";
  return { phone, name: String(name).trim() };
}

function isCodOrder(order) {
  const status = String(order?.displayFinancialStatus || "").toUpperCase();
  const gateways = (order?.paymentGatewayNames || []).join(" ");
  return status === "PENDING" || status === "PARTIALLY_PAID" || /\bcod\b|cash on delivery/i.test(gateways);
}

function statusPageSuffix(url) {
  const base = WHATSAPP_TEMPLATES.order_confirmation.button.base;
  const s = String(url || "");
  if (s.startsWith(base)) return s.slice(base.length);
  const idx = s.indexOf("/orders/");
  return idx >= 0 ? s.slice(idx + "/orders/".length) : "";
}

function laterOf(a, b) {
  return a && a > b ? a : b;
}

async function runCodPipeline(shopDomain, enabledAt, dryRun) {
  const out = { sent: 0, failed: 0, skipped: 0 };
  const admin = await getOfflineSessionForShop(shopDomain);
  if (!admin) return { ...out, error: "no Shopify session" };
  const since = laterOf(enabledAt ? new Date(enabledAt) : null, new Date(Date.now() - 6 * 3600 * 1000));
  const data = await adminGraphql({
    shop: admin.shop,
    accessToken: admin.accessToken,
    query: `query($q: String!) { orders(first: 50, sortKey: CREATED_AT, reverse: true, query: $q) {
      nodes { ${ORDER_FIELDS} lineItems(first: 1) { nodes { image { url } } } } } }`,
    variables: { q: `created_at:>='${since.toISOString()}'` },
  });
  for (const order of data?.orders?.nodes || []) {
    if (out.sent + out.failed >= MAX_SENDS_PER_RUN) break;
    // All orders (prepaid + COD) get the confirmation since Zoko was removed.
    if (order.cancelledAt || new Date(order.createdAt) < since) {
      out.skipped += 1;
      continue;
    }
    if (await alreadySent(shopDomain, "cod", order.id)) continue;
    const { phone, name } = orderContact(order);
    const suffix = statusPageSuffix(order.statusPageUrl);
    if (!phone || !suffix) {
      out.skipped += 1;
      continue;
    }
    const image =
      order.lineItems?.nodes?.[0]?.image?.url || String(process.env.PLIVO_HEADER_IMAGE_URL || "");
    const r = await sendTemplate({
      shop: shopDomain,
      kind: "cod",
      refId: order.id,
      phoneE164: phone,
      customerName: name,
      orderName: order.name,
      templateName: "order_confirmation",
      params: [
        plivoFirstName(name),
        String(order.name || "").replace(/^#/, ""),
        rupees(order.totalPriceSet?.shopMoney?.amount),
      ],
      buttonSuffix: suffix,
      headerImageUrl: image,
      dryRun,
    });
    if (r.status === "failed") out.failed += 1;
    else out.sent += 1;
  }
  return out;
}

function trackingTemplateFor(company) {
  const c = String(company || "");
  if (/xpress\s*bees|xpressbees|xbees/i.test(c)) return "xbess_tracking";
  if (/india\s*post|speed\s*post/i.test(c)) return "indiapost_tracking";
  return null;
}

async function runTrackingPipeline(shopDomain, enabledAt, dryRun) {
  const out = { sent: 0, failed: 0, skipped: 0 };
  const admin = await getOfflineSessionForShop(shopDomain);
  if (!admin) return { ...out, error: "no Shopify session" };
  const since = laterOf(enabledAt ? new Date(enabledAt) : null, new Date(Date.now() - 6 * 3600 * 1000));
  const data = await adminGraphql({
    shop: admin.shop,
    accessToken: admin.accessToken,
    query: `query($q: String!) { orders(first: 100, sortKey: UPDATED_AT, reverse: true, query: $q) {
      nodes { ${ORDER_FIELDS} fulfillments(first: 5) { createdAt updatedAt trackingInfo { company number } } } } }`,
    variables: { q: `updated_at:>='${since.toISOString()}'` },
  });
  for (const order of data?.orders?.nodes || []) {
    if (order.cancelledAt) continue;
    for (const f of order.fulfillments || []) {
      if (out.sent + out.failed >= MAX_SENDS_PER_RUN) break;
      if (new Date(f.updatedAt || f.createdAt) < since) continue;
      for (const info of f.trackingInfo || []) {
        const templateName = trackingTemplateFor(info.company);
        const number = String(info.number || "").trim();
        if (!templateName || !number) {
          out.skipped += 1;
          continue;
        }
        const refId = `${order.id}:${number}`;
        if (await alreadySent(shopDomain, "tracking", refId)) continue;
        const { phone, name } = orderContact(order);
        if (!phone) {
          out.skipped += 1;
          continue;
        }
        const r = await sendTemplate({
          shop: shopDomain,
          kind: "tracking",
          refId,
          phoneE164: phone,
          customerName: name,
          orderName: order.name,
          templateName,
          params: [plivoFirstName(name), String(order.name || "").replace(/^#/, ""), number],
          buttonSuffix: number,
          dryRun,
        });
        if (r.status === "failed") out.failed += 1;
        else out.sent += 1;
      }
    }
  }
  return out;
}

/** Update delivery ticks for recent Plivo messages. */
export async function refreshWhatsAppStatuses(shop, limit = 80) {
  const shopDomain = shopOf(shop);
  const rows = await prisma.whatsAppMessage.findMany({
    where: {
      shop: shopDomain,
      provider: "plivo",
      providerMessageId: { not: null },
      status: { in: ["queued", "sent", "delivered"] },
      createdAt: { gte: new Date(Date.now() - 72 * 3600 * 1000) },
    },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: { id: true, providerMessageId: true, status: true },
  });
  let updated = 0;
  for (const row of rows) {
    const state = await getPlivoMessageState(row.providerMessageId);
    if (!state || state.status === row.status) continue;
    await prisma.whatsAppMessage.update({
      where: { id: row.id },
      data: { status: state.status, errorCode: state.errorCode },
    });
    updated += 1;
  }
  return { checked: rows.length, updated };
}

/** Cron entry: COD + tracking sends (only when switched on) and status refresh. */
export async function runWhatsAppPipelines({ shop, dryRun } = {}) {
  const shopDomain = shopOf(shop);
  const live = dryRun === false && isAbandonedWhatsAppSendEnabled();
  const switches = await getWhatsAppSwitches(shopDomain);
  const result = { shop: shopDomain, dryRun: !live, cod: null, tracking: null, statuses: null };
  if (switches.cod) {
    try {
      result.cod = await runCodPipeline(shopDomain, switches.codEnabledAt, !live);
    } catch (error) {
      result.cod = { error: error instanceof Error ? error.message : String(error) };
    }
  }
  if (switches.tracking) {
    try {
      result.tracking = await runTrackingPipeline(shopDomain, switches.trackingEnabledAt, !live);
    } catch (error) {
      result.tracking = { error: error instanceof Error ? error.message : String(error) };
    }
  }
  try {
    result.statuses = await refreshWhatsAppStatuses(shopDomain);
  } catch (error) {
    result.statuses = { error: error instanceof Error ? error.message : String(error) };
  }
  return result;
}

// ---------- page data ----------

export async function getWhatsAppOverview(shop, days = 7) {
  const shopDomain = shopOf(shop);
  const since = new Date(Date.now() - days * 24 * 3600 * 1000);
  const [byStatus, daily] = await Promise.all([
    prisma.$queryRaw`
      SELECT kind, status, COUNT(*)::int AS n
      FROM "WhatsAppMessage"
      WHERE shop = ${shopDomain} AND "createdAt" >= ${since}
      GROUP BY kind, status`,
    prisma.$queryRaw`
      SELECT to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day,
             COUNT(*)::int AS n
      FROM "WhatsAppMessage"
      WHERE shop = ${shopDomain} AND "createdAt" >= ${since} AND status <> 'dry_run' AND status <> 'failed'
      GROUP BY 1`,
  ]);
  const totals = { sent: 0, delivered: 0, read: 0, failed: 0 };
  const perKind = { cod: 0, abandoned: 0, tracking: 0 };
  for (const r of byStatus) {
    const n = Number(r.n) || 0;
    if (r.status === "dry_run") continue;
    if (r.status === "failed") {
      totals.failed += n;
      continue;
    }
    totals.sent += n;
    if (perKind[r.kind] !== undefined) perKind[r.kind] += n;
    if (r.status === "delivered" || r.status === "read") totals.delivered += n;
    if (r.status === "read") totals.read += n;
  }
  const dailyMap = Object.fromEntries(daily.map((r) => [r.day, Number(r.n) || 0]));
  return { days, totals, perKind, dailyMap };
}

export async function listWhatsAppChats(shop, limit = 80) {
  const shopDomain = shopOf(shop);
  const convs = await prisma.$queryRaw`
    SELECT "phoneE164" AS phone, MAX("createdAt") AS last
    FROM "WhatsAppMessage"
    WHERE shop = ${shopDomain} AND status <> 'dry_run'
    GROUP BY "phoneE164"
    ORDER BY last DESC
    LIMIT ${limit}`;
  const phones = convs.map((c) => c.phone);
  if (!phones.length) return [];
  const msgs = await prisma.whatsAppMessage.findMany({
    where: { shop: shopDomain, phoneE164: { in: phones }, status: { not: "dry_run" } },
    orderBy: { createdAt: "asc" },
    take: 600,
  });
  const byPhone = new Map(phones.map((p) => [p, []]));
  for (const m of msgs) byPhone.get(m.phoneE164)?.push(m);
  return phones.map((phone) => {
    const list = byPhone.get(phone) || [];
    const last = list[list.length - 1];
    const named = [...list].reverse().find((m) => m.customerName);
    return {
      phone,
      name: named?.customerName || "",
      lastAt: last?.createdAt ? new Date(last.createdAt).toISOString() : null,
      lastKind: last?.kind || "",
      lastStatus: last?.status || "",
      lastText: last?.bodyText || "",
      messages: list.map((m) => ({
        id: m.id,
        kind: m.kind,
        at: new Date(m.createdAt).toISOString(),
        status: m.status,
        errorCode: m.errorCode,
        provider: m.provider,
        templateName: m.templateName,
        orderName: m.orderName,
        headerImageUrl: m.headerImageUrl,
        bodyText: m.bodyText,
        buttonText: m.buttonText,
        buttonUrl: m.buttonUrl,
      })),
    };
  });
}

/* ------------------------------------------------- inbound (AI assistant) chats */

/** Real customer numbers only: drops Plivo test-widget ids and our own test numbers. */
function isRealPhone(e164) {
  const d = String(e164 || "").replace(/\D/g, "");
  if (d.startsWith("91") && d.length === 12) return /^91[6-9]\d{9}$/.test(d);
  return d.length >= 10 && d.length <= 13 && !d.startsWith("0");
}

function customerName(c) {
  if (!c) return "";
  return String(c.displayName || [c.firstName, c.lastName].filter(Boolean).join(" ") || "").trim();
}

/**
 * Chats with the inbound WhatsApp AI assistant (WhatsAppAiTurn), one per phone, newest first.
 * Same shape as listWhatsAppChats; every message has kind "inbound" and a role (user | assistant).
 */
export async function listWhatsAppAiChats(shop, limit = 80) {
  const shopDomain = shopOf(shop);
  const convs = await prisma.$queryRaw`
    SELECT "phoneE164" AS phone, MAX("createdAt") AS last
    FROM "WhatsAppAiTurn"
    WHERE shop = ${shopDomain}
    GROUP BY "phoneE164"
    ORDER BY last DESC
    LIMIT ${limit + 40}`;
  const phones = convs.map((c) => c.phone).filter(isRealPhone).slice(0, limit);
  if (!phones.length) return [];
  const [turns, customers] = await Promise.all([
    prisma.whatsAppAiTurn.findMany({
      where: { shop: shopDomain, phoneE164: { in: phones } },
      orderBy: { createdAt: "desc" },
      take: 1500,
      select: { id: true, createdAt: true, phoneE164: true, role: true, text: true, model: true, error: true },
    }),
    prisma.customer.findMany({
      where: { shop: shopDomain, phoneE164: { in: phones } },
      orderBy: { updatedAt: "desc" },
      select: { phoneE164: true, firstName: true, lastName: true, displayName: true },
    }),
  ]);
  const nameByPhone = new Map();
  for (const c of customers) {
    if (!nameByPhone.get(c.phoneE164)) nameByPhone.set(c.phoneE164, customerName(c));
  }
  const byPhone = new Map(phones.map((p) => [p, []]));
  for (const t of turns.reverse()) byPhone.get(t.phoneE164)?.push(t);
  return phones
    .map((phone) => {
      const list = byPhone.get(phone) || [];
      const last = list[list.length - 1];
      return {
        phone,
        name: nameByPhone.get(phone) || "",
        lastAt: last?.createdAt ? new Date(last.createdAt).toISOString() : null,
        lastKind: "inbound",
        lastStatus: "",
        lastRole: last?.role || "",
        lastText: last?.text || "",
        messages: list.map((t) => ({
          id: `ai_${t.id}`,
          kind: "inbound",
          role: t.role === "user" ? "user" : "assistant",
          at: new Date(t.createdAt).toISOString(),
          bodyText: t.text,
          // The flow never sees a chat's first message, so the bot's greeting (no model) answers it.
          greeting: t.role !== "user" && !t.model,
          fallback: Boolean(t.error),
        })),
      };
    })
    .filter((c) => c.messages.length);
}

/** Template chats plus AI chats for the same phones in one timeline, newest chat first. */
export function mergeInboundChats(templateChats, aiChats, limit = 120) {
  const byPhone = new Map();
  for (const c of templateChats || []) byPhone.set(c.phone, { ...c, messages: [...c.messages] });
  for (const a of aiChats || []) {
    const c = byPhone.get(a.phone);
    if (!c) {
      byPhone.set(a.phone, a);
      continue;
    }
    c.messages = [...c.messages, ...a.messages].sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
    if (!c.name) c.name = a.name;
    if (Date.parse(a.lastAt || 0) > Date.parse(c.lastAt || 0)) {
      Object.assign(c, { lastAt: a.lastAt, lastKind: "inbound", lastStatus: "", lastRole: a.lastRole, lastText: a.lastText });
    }
  }
  return [...byPhone.values()]
    .sort((x, y) => Date.parse(y.lastAt || 0) - Date.parse(x.lastAt || 0))
    .slice(0, limit);
}
