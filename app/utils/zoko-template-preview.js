/**
 * Fill {{n}} placeholders for WhatsApp template preview.
 * @param {string} templateDesc
 * @param {Record<string, string>} valuesByIndex
 */
export function fillZokoTemplatePreview(templateDesc, valuesByIndex) {
  let body = String(templateDesc || "");
  const values = valuesByIndex || {};
  body = body.replace(/\{\{(\d+)\}\}/g, (_, n) => {
    const v = values[String(n)];
    return v != null && String(v).trim() ? String(v) : `{{${n}}}`;
  });
  return body;
}
