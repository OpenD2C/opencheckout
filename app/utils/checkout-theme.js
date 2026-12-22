import {
  CHECKOUT_PALETTES,
  DEFAULT_CHECKOUT_PALETTE_ID,
  CHECKOUT_PALETTE_IDS,
} from "../themes/checkout-palettes.js";

/**
 * @typedef {Object} CheckoutTheme
 * @property {string} id
 * @property {string} bgCanvas
 * @property {string} bgCanvasRgb
 * @property {string} primary
 * @property {string} primaryDark
 * @property {string} primaryBrand
 * @property {string} primaryLight
 * @property {string} primaryMuted
 * @property {string} primaryBg
 * @property {string} primaryBorder
 * @property {string} primaryBorderLight
 * @property {string} primaryBorderFocus
 * @property {string} surfaceHero
 * @property {string} surfaceHeroBorder
 * @property {string} surfaceInputBorder
 * @property {string} surfaceOffer
 * @property {string} surfaceDelivery
 * @property {string} surfaceDeliveryText
 * @property {string} gradientMarquee
 * @property {string} gradientQty
 * @property {string} gradientSheet
 * @property {string} gradientSheetBtn
 * @property {string} confettiAccent
 * @property {string} iconFilter
 */

export { CHECKOUT_PALETTE_IDS, DEFAULT_CHECKOUT_PALETTE_ID };

/**
 * @param {string | null | undefined} paletteId
 * @returns {CheckoutTheme}
 */
export function resolveCheckoutPalette(paletteId) {
  const normalized = String(paletteId || DEFAULT_CHECKOUT_PALETTE_ID)
    .trim()
    .toLowerCase();
  const row = CHECKOUT_PALETTES[normalized];
  if (!row) {
    return /** @type {CheckoutTheme} */ ({ ...CHECKOUT_PALETTES[DEFAULT_CHECKOUT_PALETTE_ID] });
  }
  return /** @type {CheckoutTheme} */ ({ ...row });
}

/**
 * CSS custom properties for the checkout modal root.
 * @param {CheckoutTheme} theme
 * @returns {Record<string, string>}
 */
export function checkoutThemeToCssVars(theme) {
  return {
    "--ck-bg-canvas": theme.bgCanvas,
    "--ck-bg-canvas-rgb": theme.bgCanvasRgb,
    "--ck-primary": theme.primary,
    "--ck-primary-dark": theme.primaryDark,
    "--ck-primary-brand": theme.primaryBrand,
    "--ck-primary-light": theme.primaryLight,
    "--ck-primary-muted": theme.primaryMuted,
    "--ck-primary-bg": theme.primaryBg,
    "--ck-primary-border": theme.primaryBorder,
    "--ck-primary-border-light": theme.primaryBorderLight,
    "--ck-primary-border-focus": theme.primaryBorderFocus,
    "--ck-surface-hero": theme.surfaceHero,
    "--ck-surface-hero-border": theme.surfaceHeroBorder,
    "--ck-surface-input-border": theme.surfaceInputBorder,
    "--ck-surface-offer": theme.surfaceOffer,
    "--ck-surface-delivery": theme.surfaceDelivery,
    "--ck-surface-delivery-text": theme.surfaceDeliveryText,
    "--ck-gradient-marquee": theme.gradientMarquee,
    "--ck-gradient-qty": theme.gradientQty,
    "--ck-gradient-sheet": theme.gradientSheet,
    "--ck-gradient-sheet-btn": theme.gradientSheetBtn,
    "--ck-confetti-accent": theme.confettiAccent,
    "--ck-icon-filter": theme.iconFilter,
  };
}

/**
 * @param {CheckoutTheme} theme
 */
export function checkoutThemeIconStyle(theme) {
  if (!theme.iconFilter || theme.iconFilter === "none") {
    return undefined;
  }
  return { filter: theme.iconFilter };
}
