const ABANDONED_TEMPLATE_HINTS = [
  "checkout_reminder",
  "abandoned",
  "cart",
  "limited_time_discount",
];

/**
 * @returns {Promise<Array<{
 *   templateId: string;
 *   templateLanguage: string;
 *   templateDesc: string;
 *   templateVariableCount: number;
 *   templateType: string;
 *   isRichTemplate: boolean;
 * }>>}
 */
export async function fetchZokoAbandonedTemplates() {
  const apiKey = String(process.env.ZOKO_API_KEY || "").trim();
  if (!apiKey) return [];

  const res = await fetch("https://chat.zoko.io/v2/account/templates", {
    headers: { accept: "application/json", apikey: apiKey },
  });
  if (!res.ok) {
    throw new Error(`Zoko templates failed (${res.status})`);
  }
  const data = await res.json();
  const list = Array.isArray(data) ? data : [];
  return list
    .filter((t) => t?.active !== false)
    .filter((t) => {
      const blob = `${t.templateId || ""} ${t.templateDesc || ""}`.toLowerCase();
      return ABANDONED_TEMPLATE_HINTS.some((h) => blob.includes(h));
    })
    .map((t) => ({
      templateId: String(t.templateId || ""),
      templateLanguage: String(t.templateLanguage || "en"),
      templateDesc: String(t.templateDesc || ""),
      templateVariableCount: Number(t.templateVariableCount) || 0,
      templateType: String(t.templateType || "template"),
      isRichTemplate: Boolean(t.isRichTemplate),
    }))
    .filter((t) => t.templateId);
}

export { fillZokoTemplatePreview } from "../utils/zoko-template-preview.js";
