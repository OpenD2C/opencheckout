/**
 * Plivo WhatsApp template send (cart recovery).
 * On when WHATSAPP_PROVIDER=plivo. Uses PLIVO_AUTH_ID / PLIVO_AUTH_TOKEN /
 * PLIVO_WHATSAPP_SRC. Live sends still need ABANDONED_WHATSAPP_SEND_ENABLED.
 */

export function isPlivoWhatsAppProvider() {
  return String(process.env.WHATSAPP_PROVIDER || "").trim().toLowerCase() === "plivo";
}

export function plivoCartRecoveryTemplateName() {
  return String(process.env.PLIVO_CART_RECOVERY_TEMPLATE || "cart_recovery_2").trim();
}

/** Part of the recovery URL that fills the template's dynamic button {{1}}. */
export function plivoButtonSuffix(fullUrl) {
  const base = String(process.env.PLIVO_BUTTON_URL_BASE || process.env.STOREFRONT_URL || "");
  const url = String(fullUrl || "");
  if (url.startsWith(base)) return url.slice(base.length);
  try {
    const u = new URL(url);
    return `${u.pathname.replace(/^\/+/, "")}${u.search}`;
  } catch {
    return url;
  }
}

function firstName(name) {
  const first = String(name || "").trim().split(/\s+/)[0] || "";
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : "there";
}

/**
 * @param {{
 *   phoneE164: string;
 *   templateName: string;
 *   headerImageUrl?: string;
 *   bodyParams?: string[];
 *   buttonSuffix?: string;
 *   dryRun?: boolean;
 * }} input
 */
export async function sendPlivoTemplateMessage(input) {
  const dst = String(input.phoneE164 || "").trim();
  const name = String(input.templateName || "").trim();
  const components = [];
  if (input.headerImageUrl) {
    components.push({
      type: "header",
      parameters: [{ type: "media", media: String(input.headerImageUrl) }],
    });
  }
  if (Array.isArray(input.bodyParams) && input.bodyParams.length) {
    components.push({
      type: "body",
      parameters: input.bodyParams.map((t) => ({ type: "text", text: String(t ?? "") })),
    });
  }
  if (input.buttonSuffix) {
    components.push({
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: [{ type: "text", text: String(input.buttonSuffix) }],
    });
  }
  const src = String(process.env.PLIVO_WHATSAPP_SRC || "").trim();
  const payload = {
    src,
    dst,
    type: "whatsapp",
    template: { name, language: "en", components },
  };

  if (!dst || !name) {
    return { ok: false, dryRun: !!input.dryRun, status: "invalid", error: "phone and template required", payload };
  }
  if (input.dryRun) {
    return { ok: true, dryRun: true, status: "dry_run", messageId: null, payload };
  }

  const authId = String(process.env.PLIVO_AUTH_ID || "").trim();
  const authToken = String(process.env.PLIVO_AUTH_TOKEN || "").trim();
  if (!authId || !authToken || !src) {
    return { ok: false, dryRun: false, status: "failed", error: "Plivo env missing", payload };
  }

  try {
    const res = await fetch(`https://api.plivo.com/v1/Account/${authId}/Message/`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Basic ${Buffer.from(`${authId}:${authToken}`).toString("base64")}`,
      },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        dryRun: false,
        status: "failed",
        error: body?.error || body?.message || `Plivo send failed (${res.status})`,
        payload,
        response: body,
      };
    }
    const uuid = Array.isArray(body?.message_uuid) ? body.message_uuid[0] : body?.message_uuid;
    return { ok: true, dryRun: false, status: "sent", messageId: uuid ? String(uuid) : null, payload, response: body };
  } catch (error) {
    return {
      ok: false,
      dryRun: false,
      status: "failed",
      error: error instanceof Error ? error.message : String(error),
      payload,
    };
  }
}

export { firstName as plivoFirstName };

/** Plivo message_state → our status. */
export function mapPlivoState(state) {
  const s = String(state || "").toLowerCase();
  if (s === "read") return "read";
  if (s === "delivered") return "delivered";
  if (s === "sent") return "sent";
  if (s === "queued" || s === "received") return "queued";
  if (s === "failed" || s === "undelivered" || s === "rejected") return "failed";
  return s || "queued";
}

/** Current state of one Plivo message, or null when Plivo can't be reached. */
export async function getPlivoMessageState(messageId) {
  const authId = String(process.env.PLIVO_AUTH_ID || "").trim();
  const authToken = String(process.env.PLIVO_AUTH_TOKEN || "").trim();
  if (!authId || !authToken || !messageId) return null;
  try {
    const res = await fetch(
      `https://api.plivo.com/v1/Account/${authId}/Message/${encodeURIComponent(messageId)}/`,
      {
        headers: {
          authorization: `Basic ${Buffer.from(`${authId}:${authToken}`).toString("base64")}`,
        },
      },
    );
    if (!res.ok) return null;
    const body = await res.json().catch(() => ({}));
    return {
      status: mapPlivoState(body?.message_state),
      errorCode: String(body?.error_code || "") || null,
    };
  } catch {
    return null;
  }
}
