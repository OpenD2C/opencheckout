import { runWhatsAppPipelines } from "../services/whatsapp.server";

/**
 * Cron: COD + tracking WhatsApp sends (each only when its switch is on)
 * and delivery-status refresh for the WhatsApp page.
 * GET /api/cron/whatsapp?secret=...&shop=...&dryRun=0
 */
async function handle(request) {
  const expected = String(process.env.CRON_SECRET || "").trim();
  if (!expected) return Response.json({ ok: false, error: "CRON_SECRET not configured" }, { status: 503 });
  const url = new URL(request.url);
  const header = String(request.headers.get("authorization") || "");
  const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  const secret = String(url.searchParams.get("secret") || "").trim();
  if (bearer !== expected && secret !== expected) {
    return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const shop = url.searchParams.get("shop");
  if (!shop) return Response.json({ ok: false, error: "shop required" }, { status: 400 });
  const dryParam = url.searchParams.get("dryRun");
  const dryRun = !(dryParam === "0" || dryParam === "false");
  const result = await runWhatsAppPipelines({ shop, dryRun });
  return Response.json({ ok: true, at: new Date().toISOString(), ...result });
}

export const loader = ({ request }) => handle(request);
export const action = ({ request }) => handle(request);
