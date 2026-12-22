/**
 * Shared partial COD helpers (no Prisma / server imports).
 */

export const DEFAULT_PARTIAL_COD_SETTINGS = {
  enabled: false,
  chargeType: "fixed",
  chargeValueMinor: 0,
  chargePercent: 0,
};

/**
 * @param {number} totalMinor
 * @param {{
 *   enabled?: boolean;
 *   chargeType?: string;
 *   chargeValueMinor?: number;
 *   chargePercent?: number;
 * } | null | undefined} settings
 */
export function computePartialCodPrepaidMinor(totalMinor, settings) {
  const total = Math.max(0, Math.round(Number(totalMinor) || 0));
  if (!settings?.enabled || total <= 0) return 0;

  if (settings.chargeType === "percent") {
    const pct = Math.min(100, Math.max(0, Number(settings.chargePercent) || 0));
    const prepaid = Math.round((total * pct) / 100);
    return Math.min(total, Math.max(1, prepaid));
  }

  const fixed = Math.max(0, Math.round(Number(settings.chargeValueMinor) || 0));
  return Math.min(total, Math.max(1, fixed));
}

/**
 * @param {{
 *   enabled?: boolean;
 *   chargeType?: string;
 *   chargeValueMinor?: number;
 *   chargePercent?: number;
 * }} settings
 */
export function formatPartialCodSettingsForApi(settings) {
  return {
    enabled: Boolean(settings?.enabled),
    chargeType: settings?.chargeType === "percent" ? "percent" : "fixed",
    chargeValueMinor: Math.max(0, Math.round(Number(settings?.chargeValueMinor) || 0)),
    chargePercent: Math.min(100, Math.max(0, Number(settings?.chargePercent) || 0)),
  };
}
