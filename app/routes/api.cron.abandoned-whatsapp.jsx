import { runAbandonedWhatsAppAutomation } from "../services/abandoned-checkout-automation.server";
import { isAbandonedWhatsAppSendEnabled } from "../services/zoko-send.server";

/**
 * Cron / manual trigger for abandoned-checkout WhatsApp recovery.
 *
 * Auth: Bearer CRON_SECRET or ?secret=
 * Sends stay OFF unless ABANDONED_WHATSAPP_SEND_ENABLED=true and dryRun=0.
 *
 * Examples:
 *   GET /api/cron/abandoned-whatsapp?secret=...
 *   GET /api/cron/abandoned-whatsapp?secret=...&shop=your-store.myshopify.com&limit=10
 */
function authorize(request) {
  const expected = String(process.env.CRON_SECRET || "").trim();
  if (!expected) {
    // Fail closed if secret not configured — avoids public accidental runs.
    return { ok: false, status: 503, error: "CRON_SECRET not configured" };
  }
  const url = new URL(request.url);
  const header = String(request.headers.get("authorization") || "");
  const bearer = header.toLowerCase().startsWith("bearer ")
    ? header.slice(7).trim()
    : "";
  const querySecret = String(url.searchParams.get("secret") || "").trim();
  if (bearer === expected || querySecret === expected) return { ok: true };
  return { ok: false, status: 401, error: "Unauthorized" };
}

async function handle(request) {
  const auth = authorize(request);
  if (!auth.ok) {
    return Response.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  const url = new URL(request.url);
  const shop = url.searchParams.get("shop") || null;
  const limit = Number(url.searchParams.get("limit") || "25");
  const idleMinutes = Number(url.searchParams.get("idleMinutes") || "60");
  const maxAgeHours = Number(url.searchParams.get("maxAgeHours") || "72");
  const persistLog = url.searchParams.get("persistLog") !== "0";

  // Default dryRun=true. Live send only if env on AND dryRun=0 explicitly.
  const dryParam = url.searchParams.get("dryRun");
  const dryRun =
    dryParam == null
      ? true
      : !(dryParam === "0" || dryParam === "false");

  const summary = await runAbandonedWhatsAppAutomation({
    shop,
    limit,
    idleMinutes,
    maxAgeHours,
    dryRun,
    persistLog,
  });

  return Response.json({
    ok: true,
    at: new Date().toISOString(),
    sendEnabled: isAbandonedWhatsAppSendEnabled(),
    ...summary,
  });
}

export const loader = async ({ request }) => handle(request);
export const action = async ({ request }) => handle(request);
