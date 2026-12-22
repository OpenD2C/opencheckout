/**
 * Zoko WhatsApp template send.
 *
 * Live sends stay OFF until ABANDONED_WHATSAPP_SEND_ENABLED=true.
 * Even then, callers can pass dryRun: true.
 *
 * Button / rich templates must use type "buttonTemplate" (not "template"),
 * otherwise Zoko returns "template not found".
 */

/**
 * @returns {boolean}
 */
export function isAbandonedWhatsAppSendEnabled() {
  const raw = String(process.env.ABANDONED_WHATSAPP_SEND_ENABLED || "")
    .trim()
    .toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

/**
 * @param {{
 *   phoneE164: string;
 *   templateId: string;
 *   templateLanguage?: string;
 *   templateArgs?: string[];
 *   templateType?: string;
 *   dryRun?: boolean;
 * }} input
 */
export async function sendZokoTemplateMessage(input) {
  const phone = String(input.phoneE164 || "").trim();
  const templateId = String(input.templateId || "").trim();
  const templateLanguage = String(input.templateLanguage || "en").trim() || "en";
  const templateArgs = Array.isArray(input.templateArgs)
    ? input.templateArgs.map((v) => String(v ?? ""))
    : [];
  const templateType =
    String(input.templateType || "buttonTemplate").trim() || "buttonTemplate";

  const payload = {
    channel: "whatsapp",
    recipient: phone,
    type: templateType,
    templateId,
    templateLanguage,
    templateArgs,
  };

  const envEnabled = isAbandonedWhatsAppSendEnabled();
  const dryRun = input.dryRun === true || !envEnabled;

  if (!phone || !templateId) {
    return {
      ok: false,
      dryRun,
      status: "invalid",
      error: "phone and templateId are required",
      payload,
    };
  }

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      status: "dry_run",
      zokoMessageId: null,
      payload,
      note: envEnabled
        ? "dryRun requested — Zoko not called"
        : "ABANDONED_WHATSAPP_SEND_ENABLED is off — Zoko not called",
    };
  }

  const apiKey = String(process.env.ZOKO_API_KEY || "").trim();
  if (!apiKey) {
    return {
      ok: false,
      dryRun: false,
      status: "failed",
      error: "ZOKO_API_KEY missing",
      payload,
    };
  }

  try {
    const res = await fetch("https://chat.zoko.io/v2/message", {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        apikey: apiKey,
      },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        dryRun: false,
        status: "failed",
        error: body?.message || `Zoko send failed (${res.status})`,
        payload,
        response: body,
      };
    }
    return {
      ok: true,
      dryRun: false,
      status: "sent",
      zokoMessageId: String(body?.messageId || body?.id || "") || null,
      payload,
      response: body,
    };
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
