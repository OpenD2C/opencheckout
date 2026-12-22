/**
 * Acme Checkout Modal
 * Public route (no auth required) - loads in iframe from theme
 * 
 * GoKwik-style UI but BETTER - cleaner code, faster, modern
 */

import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { useLoaderData, useFetcher, useRouteError } from "react-router";
import {
  BG,
  BottomSheet,
  Card,
  Icon,
  IconTile,
  OfferBadge,
  PoweredByEasebuzz,
  PriceStack,
  SavePill,
  Spinner,
  Toggle,
  formatRupees,
  formatRupeesShort,
} from "../components/checkout/checkout-ui";
import prisma from "../db.server";
import { isCheckoutOtpServiceSkipped } from "../services/two-factor-otp.server";
import {
  formatCheckoutSessionForApi,
  getCheckoutSessionById,
} from "../services/checkout-session.server";
import { computePartialCodPrepaidMinor } from "../utils/partial-cod.js";
import { computePrepaidDiscountMinor } from "../utils/checkout-prepaid-discount";
import { getPrepaidDiscountSettingMinor } from "../services/prepaid-discount.server";
import { evaluateCodHideRules } from "../utils/cod-hide-rules.js";
import {
  checkoutThemeIconStyle,
  checkoutThemeToCssVars,
  resolveCheckoutPalette,
} from "../utils/checkout-theme.js";
import { parseTrustMarqueePreference } from "../utils/checkout-trust-marquee.js";
import { FULL_NAME_HINT, hasFirstAndLastName } from "../utils/customer-full-name.js";
import {
  buildLastTimeOfferCartItem,
  parseLastTimeOfferPreference,
} from "../utils/checkout-last-time-offer.js";
import {
  buildInternationalDeliveryOptionForModal,
  buildVisibleDeliveryOptionsForModal,
  findDeliveryOptionForModal,
  parseDeliveryOptionsPreference,
  resolveDefaultDeliveryTierId,
} from "../utils/checkout-delivery-options.js";
import {
  parseCheckoutJourneyEnabled,
  parseCheckoutWhatsappUpdatesEnabled,
  parseCheckoutCouponsEnabled,
  parseCheckoutBillingExtrasEnabled,
  parseCheckoutSkipOtpEnabled,
  parseCheckoutSkipMapmyindiaEnabled,
} from "../utils/checkout-journey.js";
import {
  formatReviewCountLabel,
  formatReviewRatingLabel,
  parseCheckoutReviewCardPreference,
} from "../utils/checkout-review-card.js";
import { parseCheckoutPolicyCardsPreference } from "../utils/checkout-policy-cards.js";
import { normalizeShopDomain } from "../services/shopify-admin.server";
import {
  completeEasebuzzCheckoutOrder,
  completeRazorpayCheckoutOrder,
  createCodCheckoutOrder,
  redirectToShopifyOrderStatus,
} from "../utils/checkout-order.client";
import { openEasebuzzCheckoutIframe } from "../utils/easebuzz-checkout.client";
import { getTrackingSettings, publicTrackingConfig } from "../services/meta-tracking.server";
import { requestStorefrontAttribution, sendCheckoutTrackEvent } from "../utils/meta-tracking.client";
import { openRazorpayCheckoutIframe } from "../utils/razorpay-checkout.client";
import { getPrepaidPaymentMethodsForProcessor } from "../utils/checkout-payment-methods";
import {
  defaultCheckoutPaymentMethodPreferences,
  getPrepaidPaymentMethodsFromPreferences,
  resolveCheckoutPaymentProcessor,
} from "../utils/checkout-payment-method-preferences.js";
import { isStaticDemoAddressId } from "../utils/checkout-address";
import { INDIAN_STATE_OPTIONS, normalizeIndianStateCode } from "../utils/indian-provinces.js";
import {
  isCheckoutCollectionProductOutOfStock,
  parseCheckoutCollectionProducts,
} from "../utils/checkout-collection-products.js";
import { isCheckoutCartLineOutOfStock } from "../utils/checkout-line-stock.js";
import {
  RECOVERY_FREE_GIFT,
  RECOVERY_OFFER_WINDOW_MS,
  computeRecoveryDiscountMinor,
  formatRecoveryOfferCountdown,
  isRecoveryFreeGiftEligible,
  parseRecoveryDiscountCode,
} from "../utils/checkout-recovery-offer.js";
import {
  computeStoreCouponDiscountMinor,
  formatStoreCouponOfferLine,
  getStoreCouponsForShop,
  storeCouponBlockedReason,
} from "../utils/checkout-store-coupons.js";
import {
  DEFAULT_DIAL_CODE,
  PHONE_COUNTRIES_SORTED,
  countryByDialCode,
  countryByIso,
  detectShopperCountryIso,
  flagEmoji,
  invalidPhoneMessage,
  isValidNationalNumber,
  normalizeNationalInput,
  splitE164,
  toE164,
} from "../utils/phone-country.js";
import { checkoutLog, checkoutError } from "../utils/acme-checkout-log";
import {
  checkoutSessionStorageKey,
  createCheckoutSessionApi,
  fetchCheckoutSessionApi,
  getOrCreateCheckoutBrowserToken,
  linkCheckoutSessionPhoneApi,
  patchCheckoutSessionCouponApi,
  patchCheckoutSessionLineApi,
  persistCheckoutSessionIdForStorefront,
} from "../utils/checkout-session.client";
import { computeCartFingerprint, sessionLinesMatchCartItems } from "../utils/cart-fingerprint.js";
import {
  clearCheckoutLogin,
  persistCheckoutLogin,
  readCheckoutLogin,
} from "../utils/checkout-login.client";

/**
 * Resize Shopify CDN images on the fly instead of shipping full camera-resolution
 * originals into the checkout. Shopify's CDN accepts a `width` query param and returns
 * a resized/optimized variant — a 4000px-wide phone photo becomes a ~15KB thumbnail
 * instead of ~500KB, with no extra infra needed. Non-Shopify-CDN URLs (icons, data
 * URLs, our own branding endpoint) pass through untouched.
 */
function shopifyCdnImageUrl(url, width) {
  const value = String(url || "").trim();
  if (!value || !width) return value;
  if (!/cdn\.shopify\.com\//.test(value) && !/\/cdn\/shop\//.test(value)) return value;
  try {
    const parsed = new URL(value, "https://cdn.shopify.com");
    if (!parsed.searchParams.has("width")) {
      parsed.searchParams.set("width", String(width));
    }
    return parsed.toString();
  } catch {
    return value;
  }
}

/**
 * Drop-in replacement for every <img> in the checkout. It:
 *  - lazy-loads offscreen images so the iframe's `load` event doesn't wait on them
 *  - shows a shimmering skeleton until the real image has decoded (no layout jump)
 *  - resizes Shopify CDN images instead of downloading full-resolution originals
 *
 * This is what stops a merchant's uncompressed product photos (or many of them, on a
 * slow mobile connection) from blocking the iframe's load event and tripping the
 * storefront popup's load-timeout watchdog, which used to show "Timeout Error" and
 * kill the checkout.
 */
function CheckoutImage({ src, cdnWidth = 480, eager = false, style, onLoad, onError, ...rest }) {
  const [loaded, setLoaded] = useState(false);
  const resolvedSrc = useMemo(() => shopifyCdnImageUrl(src, cdnWidth), [src, cdnWidth]);

  return (
    <>
      <style>{`
        @keyframes ckImgShimmer {
          0% { background-position: 0% 50%; }
          100% { background-position: 100% 50%; }
        }
      `}</style>
      <img
        src={resolvedSrc}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        onLoad={(event) => {
          setLoaded(true);
          onLoad?.(event);
        }}
        onError={(event) => {
          setLoaded(true);
          onError?.(event);
        }}
        style={{
          ...style,
          transition: "opacity 0.25s ease",
          ...(loaded
            ? null
            : {
                background: "linear-gradient(90deg, #e2e8f0 0%, #f1f5f9 50%, #e2e8f0 100%)",
                backgroundSize: "200% 100%",
                animation: "ckImgShimmer 1.2s ease-in-out infinite",
              }),
        }}
        {...rest}
      />
    </>
  );
}

function normalizeCartVariantId(id) {
  const raw = String(id ?? "").trim();
  const digits = raw.replace(/\D/g, "");
  return digits || raw;
}

const COD_SHIPPING_FEE_MINOR = 10000;
const COD_CONFIRM_DURATION_MS = 4000;

function codConfirmEaseOut(linearProgress) {
  return 1 - (1 - linearProgress) ** 3;
}

function readMapplsLatLng(value) {
  if (value == null) return null;
  if (Array.isArray(value)) {
    const lat = Number(value[0]);
    const lng = Number(value[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng };
  }
  const lat = Number(value.lat ?? value.latitude);
  const lng = Number(value.lng ?? value.longitude ?? value.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

function parseMapplsReverseGeocodeRow(row) {
  if (!row || typeof row !== "object") return null;

  const geolocation = String(
    row.formatted_address ||
      row.formattedAddress ||
      row.address ||
      row.placeName ||
      [row.street, row.subLocality, row.locality, row.city].filter(Boolean).join(", "),
  ).trim();
  const locality = String(
    row.locality || row.subLocality || row.sub_locality || row.subDistrict || row.area || "",
  ).trim();
  const pincode = String(row.pincode || row.postalCode || row.postal_code || "").trim();
  const city = String(row.city || row.district || row.subDistrict || "").trim();
  const state = String(row.state || "").trim();

  return {
    geolocation: geolocation || "—",
    locality: locality || "—",
    pincode: pincode || "—",
    city: city || "—",
    state: state || "—",
  };
}

/**
 * Merchant-uploaded branding images (logo, review-card avatar) are stored in the DB as raw
 * base64 data URLs, sometimes over 1MB each. Embedding those directly in the modal's
 * HTML/hydration payload — and this page renders the logo in more than one screen — could
 * balloon the document to multiple megabytes with no caching, making the checkout iframe
 * slow to load (and appear to "close"/reload) on real networks. Route large data URLs
 * through a small, long-cacheable image endpoint instead of inlining the bytes.
 */
/** Cheap, non-cryptographic fingerprint — only used as a cache-busting query param. */
function fingerprintString(value) {
  let hash = 5381;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 33) ^ value.charCodeAt(i);
  }
  return (hash >>> 0).toString(36) + value.length.toString(36);
}

function toServedBrandingImageUrl(dataUrl, shop, field) {
  const value = String(dataUrl || "").trim();
  if (!value.startsWith("data:") || !shop) return value;
  const version = fingerprintString(value);
  const params = new URLSearchParams({ shop, field, v: version });
  return `/api/checkout-branding/image?${params.toString()}`;
}

function splitStoreNameParts(shop) {
  const name = (shop || "").replace(".myshopify.com", "").trim();
  if (!name) return { left: "your", right: "store" };
  if (name.length < 2) return { left: name, right: "" };
  const midpoint = Math.ceil(name.length / 2);
  return {
    left: name.slice(0, midpoint),
    right: name.slice(midpoint),
  };
}

function resolveModalBrandingFromSession(sessionRow, shop, fallbackBranding) {
  const defaultNameParts = splitStoreNameParts(shop);
  const brandLogoDataUrl = String(sessionRow?.brandLogoDataUrl || fallbackBranding.brandLogoDataUrl || "").trim();
  const brandLogoMode =
    brandLogoDataUrl || sessionRow?.brandLogoMode === "image"
      ? "image"
      : sessionRow?.brandLogoMode || fallbackBranding.brandLogoMode || "text";

  return {
    heroSquareColor: sessionRow?.heroSquareColor || fallbackBranding.heroSquareColor,
    brandLeftText: sessionRow?.brandLeftText || defaultNameParts.left,
    brandRightText: sessionRow?.brandRightText || defaultNameParts.right,
    brandLeftColor: sessionRow?.brandLeftColor || fallbackBranding.brandLeftColor,
    brandRightColor: sessionRow?.brandRightColor || fallbackBranding.brandRightColor,
    brandLeftWeight: Number(sessionRow?.brandLeftWeight || fallbackBranding.brandLeftWeight),
    brandRightWeight: Number(sessionRow?.brandRightWeight || fallbackBranding.brandRightWeight),
    brandLogoMode,
    brandLogoDataUrl,
  };
}

function applyShowcaseProducts(showcaseProducts, showcaseImages, products) {
  if (!Array.isArray(products) || products.length === 0) {
    return { showcaseProducts, showcaseImages };
  }
  return {
    showcaseProducts: products,
    showcaseImages: products.map((item) => item.image).filter(Boolean),
  };
}

const BG_BANNER_LINES = [
  "Premium Products | Easy Exchanges | Secure Payments",
  "Flat 99rs Off On Prepaid Orders",
];

export const loader = async ({ request }) => {
  const url = new URL(request.url);
  const shopParam = url.searchParams.get("shop") || "";
  const shopDomain = normalizeShopDomain(shopParam);
  const shop = shopDomain || shopParam;
  const cartParam = url.searchParams.get("cart");
  const checkoutSessionIdParam = url.searchParams.get("checkoutSessionId") || "";
  const cartFingerprintParam = url.searchParams.get("cartFingerprint") || "";
  const recoveryParam = url.searchParams.get("recovery") === "1";
  const recoveryDiscountCode = String(url.searchParams.get("discount") || "").trim();
  const recoveryWaSentAtRaw = Number(url.searchParams.get("waSentAt") || 0);
  // `pm=emi` comes from the storefront EMI badge ("Buy on EMI"): preselect EMI at payment.
  const preselectPaymentMethod =
    String(url.searchParams.get("pm") || "").trim().toLowerCase() === "emi" ? "emi" : "";
  const recoveryWaSentAtMs =
    Number.isFinite(recoveryWaSentAtRaw) && recoveryWaSentAtRaw > 0 ? recoveryWaSentAtRaw : 0;
  let cartItems = [];
  let cartCurrency = "INR";
  let showcaseImages = [];
  let showcaseProducts = [];
  const defaultNameParts = splitStoreNameParts(shop);
  let modalBranding = {
    heroSquareColor: "var(--ck-primary-brand)",
    brandLeftText: defaultNameParts.left,
    brandRightText: defaultNameParts.right,
    brandLeftColor: "#111827",
    brandRightColor: "var(--ck-primary-dark)",
    brandLeftWeight: 700,
    brandRightWeight: 700,
    brandLogoMode: "text",
    brandLogoDataUrl: "",
  };

  if (cartParam) {
    try {
      const parsed = JSON.parse(cartParam);
      if (Array.isArray(parsed?.items)) {
        cartItems = parsed.items;
      }
      if (typeof parsed?.currency === "string" && parsed.currency.trim()) {
        cartCurrency = parsed.currency;
      }
    } catch (error) {
      console.error("Failed to parse cart payload:", error);
    }
  }

  let checkoutTheme = resolveCheckoutPalette("blue");
  let trustMarqueeItems = parseTrustMarqueePreference(null);
  let lastTimeOfferPreference = null;
  let deliveryOptionsPreference = parseDeliveryOptionsPreference(null);
  let checkoutJourneyEnabled = true;
  let whatsappUpdatesEnabled = true;
  let couponsEnabled = true;
  let billingExtrasEnabled = true;
  let reviewCard = parseCheckoutReviewCardPreference(null);
  let policyCards = parseCheckoutPolicyCardsPreference(null);
  let checkoutSkipOtpEnabled = false;
  let checkoutSkipMapmyindiaEnabled = false;
  let approxClientLocation = null;

  // Independent loader steps run concurrently (same queries/calls as before, overlapped).
  const loadShopSettings = async () => {
  if (shopDomain) {
    try {
      const sessionRows = await prisma.$queryRaw`
        SELECT
          "collectionId",
          "checkoutCollectionProductsJson",
          "accessToken",
          "heroSquareColor",
          "brandLeftText",
          "brandRightText",
          "brandLeftColor",
          "brandRightColor",
          "brandLeftWeight",
          "brandRightWeight",
          "brandLogoMode",
          "brandLogoDataUrl",
          "checkoutPalette",
          "checkoutTrustMarqueeJson",
          "checkoutLastTimeOfferJson",
          "checkoutDeliveryOptionsJson",
          "checkoutJourneyEnabled",
          "checkoutReviewCardJson",
          "checkoutWhatsappUpdatesEnabled",
          "checkoutCouponsEnabled",
          "checkoutBillingExtrasEnabled",
          "checkoutSkipOtpEnabled",
          "checkoutSkipMapmyindiaEnabled",
          "checkoutPolicyCardsJson"
        FROM "Session"
        WHERE "shop" = ${shopDomain} AND "isOnline" = false
        LIMIT 1
      `;
      const sessionRow = Array.isArray(sessionRows) ? sessionRows[0] : null;
      checkoutTheme = resolveCheckoutPalette(sessionRow?.checkoutPalette);
      trustMarqueeItems = parseTrustMarqueePreference(sessionRow?.checkoutTrustMarqueeJson);
      lastTimeOfferPreference = parseLastTimeOfferPreference(sessionRow?.checkoutLastTimeOfferJson);
      deliveryOptionsPreference = parseDeliveryOptionsPreference(sessionRow?.checkoutDeliveryOptionsJson);
      checkoutJourneyEnabled = parseCheckoutJourneyEnabled(sessionRow?.checkoutJourneyEnabled);
      reviewCard = parseCheckoutReviewCardPreference(sessionRow?.checkoutReviewCardJson);
      policyCards = parseCheckoutPolicyCardsPreference(sessionRow?.checkoutPolicyCardsJson);
      whatsappUpdatesEnabled = parseCheckoutWhatsappUpdatesEnabled(
        sessionRow?.checkoutWhatsappUpdatesEnabled,
      );
      couponsEnabled = parseCheckoutCouponsEnabled(sessionRow?.checkoutCouponsEnabled);
      billingExtrasEnabled = parseCheckoutBillingExtrasEnabled(
        sessionRow?.checkoutBillingExtrasEnabled,
      );
      checkoutSkipOtpEnabled = parseCheckoutSkipOtpEnabled(sessionRow?.checkoutSkipOtpEnabled);
      checkoutSkipMapmyindiaEnabled = parseCheckoutSkipMapmyindiaEnabled(
        sessionRow?.checkoutSkipMapmyindiaEnabled,
      );
      const cachedCollectionProducts = parseCheckoutCollectionProducts(
        sessionRow?.checkoutCollectionProductsJson,
      );
      if (sessionRow?.collectionId) {
        const {
          getCheckoutCollectionProductsForShop,
          refreshCheckoutCollectionProductsInBackground,
        } = await import("../services/checkout-collection-products.server.js");
        // Serve cached products (fetched live only if the cache has no stock info), then
        // refresh availableForSale from Shopify in the background (max once a minute).
        const liveCollection = await getCheckoutCollectionProductsForShop(shopDomain, null);
        refreshCheckoutCollectionProductsInBackground(shopDomain);
        if (liveCollection.products.length > 0) {
          ({ showcaseProducts, showcaseImages } = applyShowcaseProducts(
            showcaseProducts,
            showcaseImages,
            liveCollection.products,
          ));
        } else if (cachedCollectionProducts.length > 0) {
          ({ showcaseProducts, showcaseImages } = applyShowcaseProducts(
            showcaseProducts,
            showcaseImages,
            cachedCollectionProducts,
          ));
        }
      } else if (cachedCollectionProducts.length > 0) {
        ({ showcaseProducts, showcaseImages } = applyShowcaseProducts(
          showcaseProducts,
          showcaseImages,
          cachedCollectionProducts,
        ));
      }
      if (sessionRow) {
        modalBranding = resolveModalBrandingFromSession(sessionRow, shop, modalBranding);
      }
    } catch (error) {
      console.error("Failed to load selected collection preference for modal:", error);
    }
  }
  };

  let checkoutSession = null;
  let variantAvailability = {};
  // Session lookup first (its line items feed the availability check), then availability.
  const loadCheckoutSessionAndAvailability = async () => {
  if (checkoutSessionIdParam && shopDomain) {
    try {
      const row = await getCheckoutSessionById(checkoutSessionIdParam);
      if (
        row &&
        row.shop === shopDomain &&
        row.status === "active" &&
        (!row.expiresAt || row.expiresAt > new Date())
      ) {
        const formatted = formatCheckoutSessionForApi(row);
        const fingerprintMatch =
          Boolean(cartFingerprintParam) &&
          String(row.shopifyCartFingerprint || "") === cartFingerprintParam;
        const linesMatch = sessionLinesMatchCartItems(formatted.lineItems, cartItems);
        if (fingerprintMatch || linesMatch || !cartFingerprintParam) {
          checkoutSession = formatted;
        }
      }
    } catch (error) {
      console.error("Failed to load checkout session for modal:", error);
    }
  }

  if (shopDomain) {
    try {
      const { fetchVariantAvailabilityMap } = await import(
        "../services/variant-availability.server.js"
      );
      const ids = [
        ...cartItems.map((item) => item?.variantId || item?.id),
        ...((checkoutSession?.lineItems || []).map((line) => line?.variantId) || []),
      ];
      variantAvailability = await fetchVariantAvailabilityMap(shopDomain, ids);
      cartItems = cartItems.map((item) => {
        const vid = String(item?.variantId || item?.id || "").replace(/\D/g, "");
        if (vid && typeof variantAvailability[vid] === "boolean") {
          return { ...item, available: variantAvailability[vid], availableForSale: variantAvailability[vid] };
        }
        return item;
      });
    } catch (error) {
      console.error("Failed to load variant availability for modal:", error);
    }
  }
  };

  let partialCodSettings = {
    enabled: false,
    chargeType: "fixed",
    chargeValueMinor: 0,
    chargePercent: 0,
  };
  let codHideRules = {
    cartTotalAboveEnabled: false,
    cartTotalAboveMinor: 0,
    cartTotalBelowEnabled: false,
    cartTotalBelowMinor: 0,
    pincodeListEnabled: false,
    pincodeList: "",
    addressLengthBelowEnabled: false,
    addressLengthBelowMin: 0,
    hideProductsEnabled: false,
    hideProducts: [],
    hideProductVariantIds: [],
  };

  let activePaymentProcessor = null;
  let configuredPaymentProcessors = [];
  let paymentMethodPreferences = defaultCheckoutPaymentMethodPreferences();

  const loadPartialCodSettings = async () => {
  if (shopDomain) {
    try {
      const { getPartialCodSettingsForShop } = await import(
        "../services/partial-cod-settings.server"
      );
      const partialRow = await getPartialCodSettingsForShop(shopDomain);
      if (partialRow) {
        partialCodSettings = {
          enabled: Boolean(partialRow.enabled),
          chargeType: partialRow.chargeType === "percent" ? "percent" : "fixed",
          chargeValueMinor: Math.max(0, Math.round(Number(partialRow.chargeValueMinor) || 0)),
          chargePercent: Math.min(100, Math.max(0, Number(partialRow.chargePercent) || 0)),
        };
      }
    } catch (error) {
      console.error("Failed to load partial COD settings for modal:", error);
    }
  }
  };

  const loadCodHideRules = async () => {
  if (shopDomain) {
    try {
      const { getCodHideRulesForShop } = await import("../services/cod-hide-rules.server");
      codHideRules = await getCodHideRulesForShop(shopDomain);
    } catch (error) {
      console.error("Failed to load COD hide rules for modal:", error);
    }
  }
  };

  const loadPaymentProcessors = async () => {
  if (shopDomain) {
    try {
      const {
        getActivePaymentProcessorForShop,
        listConfiguredPaymentProcessorIdsForShop,
      } = await import("../services/payment-processor.server.js");
      const activeProcessor = await getActivePaymentProcessorForShop(shopDomain);
      if (activeProcessor?.processor) {
        activePaymentProcessor = activeProcessor.processor;
      }
      configuredPaymentProcessors = await listConfiguredPaymentProcessorIdsForShop(shopDomain);
    } catch (error) {
      console.error("Failed to load active payment processor for modal:", error);
    }
  }
  };

  const loadPaymentMethodPreferences = async () => {
  if (shopDomain) {
    try {
      const { getCheckoutPaymentMethodSettingsForShop } = await import(
        "../services/checkout-payment-method-settings.server.js"
      );
      paymentMethodPreferences = await getCheckoutPaymentMethodSettingsForShop(shopDomain);
    } catch (error) {
      console.error("Failed to load payment method preferences for modal:", error);
    }
  }
  };

  let mapmyindiaApiKey = "";
  let mapmyindiaTokenSource = "none";
  // Needs checkoutSkipMapmyindiaEnabled, so it runs right after loadShopSettings.
  const loadMapLocation = async () => {
  if (checkoutSkipMapmyindiaEnabled) {
    mapmyindiaTokenSource = "skipped_by_preference";
    try {
      const { resolveApproxClientLocationFromRequest } = await import(
        "../services/approx-client-location.server.js"
      );
      approxClientLocation = await resolveApproxClientLocationFromRequest(request);
    } catch (error) {
      console.error("[Acme/Checkout] [checkout-modal-loader] approx IP location failed:", error);
    }
  } else {
    try {
      const { getMapplsMapSdkToken } = await import("../services/mappls-auth.server.js");
      const tokenInfo = await getMapplsMapSdkToken();
      mapmyindiaApiKey = tokenInfo.accessToken;
      mapmyindiaTokenSource = tokenInfo.source;
      console.log("[Acme/Checkout] [checkout-modal-loader] mappls token ready", {
        source: mapmyindiaTokenSource,
        tokenLen: mapmyindiaApiKey.length,
      });
    } catch (error) {
      console.error("[Acme/Checkout] [checkout-modal-loader] mappls token failed:", error);
      mapmyindiaApiKey = process.env.MAPMYINDIA_API_KEY || "";
      mapmyindiaTokenSource = mapmyindiaApiKey ? "static_key_fallback" : "none";
    }
  }

  };

  // Each step catches its own errors (as before), so none of these reject.
  // Tracking page: capture = keep ad-click data for orders; meta = send checkout events to Meta.
  let trackingConfig = { capture: false, meta: false };
  const loadTrackingConfig = async () => {
    if (!shopDomain) return;
    try {
      trackingConfig = publicTrackingConfig(await getTrackingSettings(shopDomain));
    } catch {
      trackingConfig = { capture: false, meta: false };
    }
  };

  await Promise.all([
    loadShopSettings().then(loadMapLocation),
    loadCheckoutSessionAndAvailability(),
    loadPartialCodSettings(),
    loadCodHideRules(),
    loadPaymentProcessors(),
    loadPaymentMethodPreferences(),
    loadTrackingConfig(),
  ]);

  if (showcaseProducts.length === 0 && cartItems.length > 0) {
    const cartShowcase = cartItems
      .filter((item) => item?.image)
      .map((item, index) => ({
        id: String(item?.id || item?.key || `cart-${index}`),
        title: item?.title || item?.name || "Product",
        image: item.image,
      }));
    if (cartShowcase.length > 0) {
      ({ showcaseProducts, showcaseImages } = applyShowcaseProducts(
        showcaseProducts,
        showcaseImages,
        cartShowcase,
      ));
    }
  }
  
  console.log("Checkout modal loader called:", {
    url: url.toString(),
    shop,
    checkoutSessionId: checkoutSession?.id,
    activePaymentProcessor,
    configuredPaymentProcessors,
  });

  const servedModalBranding = {
    ...modalBranding,
    brandLogoDataUrl: toServedBrandingImageUrl(modalBranding.brandLogoDataUrl, shop, "logo"),
  };
  const servedReviewCard = {
    ...reviewCard,
    profileImage: toServedBrandingImageUrl(reviewCard.profileImage, shop, "reviewProfile"),
  };

  const recoveryPhoneDigits = recoveryParam
    ? String(checkoutSession?.phoneE164 || "")
        .replace(/\D/g, "")
        .slice(-10)
    : "";

  return {
    shop,
    cartItems,
    cartCurrency,
    cartFingerprint: cartFingerprintParam,
    variantAvailability,
    checkoutSession,
    recovery: recoveryParam,
    recoveryPhoneDigits: recoveryPhoneDigits.length === 10 ? recoveryPhoneDigits : "",
    recoveryDiscountCode,
    recoveryWaSentAtMs,
    preselectPaymentMethod,
    trackingConfig,
    showcaseImages,
    showcaseProducts,
    modalBranding: servedModalBranding,
    checkoutTheme,
    trustMarqueeItems,
    lastTimeOfferPreference,
    deliveryOptionsPreference,
    checkoutJourneyEnabled,
    reviewCard: servedReviewCard,
    policyCards,
    whatsappUpdatesEnabled,
    couponsEnabled,
    storeCoupons: couponsEnabled ? getStoreCouponsForShop(shop) : [],
    billingExtrasEnabled,
    checkoutSkipOtpEnabled,
    checkoutSkipMapmyindiaEnabled,
    approxClientLocation,
    partialCodSettings,
    codHideRules,
    activePaymentProcessor,
    configuredPaymentProcessors,
    paymentMethodPreferences,
    prepaidDiscountMinor: getPrepaidDiscountSettingMinor(),
    /** White-label stores (env CHECKOUT_HIDE_BRANDING=1): no "Powered by" marks in the popup. */
    hidePlatformBranding: process.env.CHECKOUT_HIDE_BRANDING === "1",
    /** Fixed login-screen photos (env CHECKOUT_HERO_IMAGES, comma-separated https URLs); empty = collection images. */
    heroImageOverrides: String(process.env.CHECKOUT_HERO_IMAGES || "")
      .split(",")
      .map((url) => url.trim())
      .filter((url) => /^https:\/\//.test(url))
      .slice(0, 12),
    mapmyindiaApiKey,
    mapmyindiaTokenSource,
    checkoutSkipOtpService: isCheckoutOtpServiceSkipped(),
  };
};

/** Avoid remounting checkout UI when React Router revalidates this public iframe route. */
export function shouldRevalidate() {
  return false;
}

// Allow this route to be embedded in iframes from any origin
// Note: We remove X-Frame-Options to allow embedding
export const headers = ({ headers }) => {
  const newHeaders = new Headers(headers);
  
  // Remove X-Frame-Options to allow iframe embedding
  newHeaders.delete("X-Frame-Options");
  
  // Set CSP to allow frame ancestors from anywhere (but keep other CSP directives if any)
  const existingCSP = newHeaders.get("Content-Security-Policy") || "";
  const mapplsCspAdditions = [
    !existingCSP.includes("connect-src")
      ? "connect-src 'self' https://*.mappls.com https://*.mapmyindia.com https://apis.mappls.com https://sdk.mappls.com"
      : "",
    // Broad https: allowance — product/cart images come from cdn.shopify.com and other
    // merchant-configured CDNs, not just Mappls. A narrow allowlist here silently blocks
    // all product imagery in the checkout (showcase carousel, cart thumbnails, etc.).
    !existingCSP.includes("img-src") ? "img-src 'self' data: blob: https:" : "",
  ].filter(Boolean);
  const mergedCsp = [existingCSP, "frame-ancestors *", ...mapplsCspAdditions]
    .filter(Boolean)
    .join("; ");
  if (!existingCSP.includes("frame-ancestors")) {
    newHeaders.set("Content-Security-Policy", mergedCsp);
  } else if (mapplsCspAdditions.length > 0) {
    newHeaders.set("Content-Security-Policy", [existingCSP, ...mapplsCspAdditions].join("; "));
  }
  
  // Allow CORS for iframe communication
  newHeaders.set("Access-Control-Allow-Origin", "*");
  newHeaders.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  newHeaders.set("Access-Control-Allow-Headers", "Content-Type");
  
  return newHeaders;
};

function InViewFadeUpSection({ children, style, delay = 0 }) {
  const sectionRef = useRef(null);
  const [isInView, setIsInView] = useState(false);

  useEffect(() => {
    const target = sectionRef.current;
    if (!target) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsInView(entry.isIntersecting);
      },
      {
        threshold: 0.16,
        rootMargin: "0px 0px -10% 0px",
      },
    );

    observer.observe(target);

    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={sectionRef}
      style={{
        ...style,
        opacity: isInView ? 1 : 0,
        transform: isInView ? "translateY(0px)" : "translateY(40px)",
        transition:
          "opacity 520ms cubic-bezier(0.22, 1, 0.36, 1), transform 520ms cubic-bezier(0.22, 1, 0.36, 1)",
        transitionDelay: `${delay}ms`,
        willChange: "opacity, transform",
      }}
    >
      {children}
    </div>
  );
}

const ADDON_TRUST_BADGE_PRESETS = {
  bestseller: { label: "Bestseller", bg: "#fffbeb", fg: "#b45309", icon: "star" },
  genuine: { label: "Genuine", bg: "#ecfdf5", fg: "#047857", icon: "check" },
  trending: { label: "Trending", bg: "#ede9fe", fg: "#6d28d9", icon: "rocket" },
};

const ADDON_TRUST_BADGE_PATTERNS = [
  ["bestseller", "genuine", "trending"],
  ["bestseller"],
  ["genuine"],
  ["trending"],
  ["bestseller", "trending"],
  [],
];

function addonTrustBadgePatternIndex(addonId) {
  let n = 0;
  const id = String(addonId || "");
  for (let i = 0; i < id.length; i++) {
    n = (n + id.charCodeAt(i) * (i + 1)) % 10007;
  }
  return n % ADDON_TRUST_BADGE_PATTERNS.length;
}

function addonReviewCount(addonId) {
  let n = 0;
  const id = String(addonId || "");
  for (let i = 0; i < id.length; i++) {
    n = (n + id.charCodeAt(i) * (i + 3)) % 10007;
  }
  return 24 + (n % 877);
}

function AddonTrustBadgeIcon({ icon, color }) {
  const size = 11;
  if (icon === "star") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M10.9718 2.70846C11.4382 1.93348 12.5618 1.93348 13.0282 2.70847L15.3586 6.58087C15.5262 6.85928 15.7995 7.05784 16.116 7.13116L20.5191 8.15091C21.4002 8.35499 21.7474 9.42356 21.1545 10.1066L18.1918 13.5196C17.9788 13.765 17.8744 14.0863 17.9025 14.41L18.2932 18.9127C18.3714 19.8138 17.4625 20.4742 16.6296 20.1214L12.4681 18.3583C12.1689 18.2316 11.8311 18.2316 11.5319 18.3583L7.37038 20.1214C6.53754 20.4742 5.62856 19.8138 5.70677 18.9127L6.09754 14.41C6.12563 14.0863 6.02124 13.765 5.80823 13.5196L2.8455 10.1066C2.25257 9.42356 2.59977 8.35499 3.48095 8.15091L7.88397 7.13116C8.20053 7.05784 8.47383 6.85928 8.64138 6.58087L10.9718 2.70846Z"
          fill={color}
          stroke={color}
          strokeWidth="1.5"
        />
      </svg>
    );
  }
  if (icon === "check") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M1.25 7C1.25 3.82436 3.82436 1.25 7 1.25H17C20.1756 1.25 22.75 3.82436 22.75 7V17C22.75 20.1756 20.1756 22.75 17 22.75H7C3.82436 22.75 1.25 20.1756 1.25 17V7ZM8.96967 12.0303L10.9697 14.0303C11.2626 14.3232 11.7374 14.3232 12.0303 14.0303L16.0303 10.0303C16.3232 9.73744 16.3232 9.26256 16.0303 8.96967C15.7374 8.67678 15.2626 8.67678 14.9697 8.96967L11.5 12.4393L10.0303 10.9697C9.73744 10.6768 9.26256 10.6768 8.96967 10.9697C8.67678 11.2626 8.67678 11.7374 8.96967 12.0303Z"
          fill={color}
        />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M19.6721 1.63532C21.2857 1.42456 22.6155 2.75504 22.4045 4.36872C22.096 6.72765 21.249 10.7351 18.8537 13.3179C18.0917 14.1396 17.1695 14.8973 16.2229 15.5718L16.5002 17.5103C16.5781 18.0553 16.3952 18.6053 16.0061 18.9947L12.8235 22.1773C11.8038 23.1966 10.0579 22.6143 9.85374 21.1871L9.42894 18.2173L9.4348 18.2164C9.16296 18.0852 8.90921 17.9095 8.68968 17.69L6.35081 15.3502C6.13115 15.1304 5.95471 14.8772 5.82347 14.605V14.6119L2.85277 14.1871C1.42566 13.9828 0.84425 12.237 1.86351 11.2173L5.04515 8.03473C5.43462 7.64536 5.9853 7.46273 6.5305 7.54059L8.468 7.81696C9.14253 6.87038 9.90124 5.94913 10.7229 5.18707C13.3057 2.7918 17.3132 1.94385 19.6721 1.63532ZM7.52073 19.7017C7.81364 19.4094 8.28856 19.4091 8.58128 19.7017C8.87413 19.9946 8.87405 20.4703 8.58128 20.7632L7.16722 22.1773C6.87433 22.4702 6.39859 22.4702 6.10569 22.1773C5.81304 21.8845 5.81325 21.4097 6.10569 21.1168L7.52073 19.7017ZM5.39866 17.5806C5.69157 17.2879 6.16734 17.2878 6.46019 17.5806C6.75277 17.8734 6.75251 18.3483 6.46019 18.6412L3.63109 21.4703C3.33821 21.7629 2.86335 21.7629 2.57054 21.4703C2.27774 21.1775 2.27792 20.7026 2.57054 20.4097L5.39866 17.5806ZM3.27757 15.4595C3.57043 15.1668 4.04526 15.1668 4.33812 15.4595C4.63097 15.7524 4.63088 16.2272 4.33812 16.5201L2.92405 17.9341C2.63116 18.227 2.1564 18.227 1.86351 17.9341C1.57074 17.6412 1.57066 17.1664 1.86351 16.8736L3.27757 15.4595ZM16.5354 7.50446C15.7544 6.72361 14.4883 6.72361 13.7073 7.50446C12.9263 8.28546 12.9264 9.55152 13.7073 10.3326C14.4883 11.1136 15.7543 11.1136 16.5354 10.3326C17.3163 9.55152 17.3164 8.28546 16.5354 7.50446Z"
        fill={color}
      />
    </svg>
  );
}

function AddonTrustBadge({ variant }) {
  const preset = ADDON_TRUST_BADGE_PRESETS[variant];
  if (!preset) return null;
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "3px",
        borderRadius: "6px",
        padding: "2px 6px",
        fontSize: "9px",
        fontWeight: 700,
        letterSpacing: "0.02em",
        background: preset.bg,
        color: preset.fg,
        lineHeight: 1.2,
      }}
    >
      <AddonTrustBadgeIcon icon={preset.icon} color={preset.fg} />
      {preset.label}
    </span>
  );
}

/** IST calendar date string used for delivery arrivals (+ whole days from today in IST). */
function formatISTDatePlusDays(addDays) {
  const daysToAdd = typeof addDays === "number" && addDays >= 0 ? addDays : 0;
  const nowInIST = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
  nowInIST.setDate(nowInIST.getDate() + daysToAdd);
  const day = nowInIST.toLocaleDateString("en-IN", { weekday: "short" });
  const date = nowInIST.toLocaleDateString("en-IN", { day: "2-digit" });
  const month = nowInIST.toLocaleDateString("en-IN", { month: "short" });
  return `${day}, ${date} ${month}`;
}

/** Compact IST date badge text (e.g. "13 May"). */
function formatISTDatePlusDaysCompact(addDays) {
  const daysToAdd = typeof addDays === "number" && addDays >= 0 ? addDays : 0;
  const nowInIST = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
  nowInIST.setDate(nowInIST.getDate() + daysToAdd);
  const date = nowInIST.toLocaleDateString("en-IN", { day: "numeric" });
  const month = nowInIST.toLocaleDateString("en-IN", { month: "short" });
  return `${date} ${month}`;
}

/** Finger pull → sheet translateY: linear near the top, then heavy log damping (“thick” rubber band). */
function rubberBandCartSheetPull(rawPullPx) {
  if (rawPullPx <= 0) return 0;
  const linearPx = 56;
  const rubberK = 34;
  if (rawPullPx <= linearPx) return rawPullPx;
  const extra = rawPullPx - linearPx;
  return linearPx + rubberK * Math.log(1 + extra / rubberK);
}

const FOOTER_ADDRESS_LANDMARK_TYPEWRITER_SAMPLE = "Near Inorbit Mall, Link Road, Malad West";
const FOOTER_ADDRESS_LOCALITY_TYPEWRITER_SAMPLE = "A-504, Shanti Heights, Link Road, Near Inorbit Mall, Malad West";

function useLoopingTypewriter(text, isActive, tickMs = 28, pauseAtEndMs = 1800) {
  const [visibleLen, setVisibleLen] = useState(0);
  const timeoutRef = useRef(null);
  useEffect(() => {
    const clear = () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };
    if (!isActive || !text) {
      clear();
      setVisibleLen(0);
      return;
    }
    let len = 0;
    const step = () => {
      if (len < text.length) {
        len += 1;
        setVisibleLen(len);
        timeoutRef.current = setTimeout(step, tickMs);
      } else {
        timeoutRef.current = setTimeout(() => {
          len = 0;
          setVisibleLen(0);
          timeoutRef.current = setTimeout(step, tickMs);
        }, pauseAtEndMs);
      }
    };
    timeoutRef.current = setTimeout(step, tickMs);
    return clear;
  }, [isActive, text, tickMs, pauseAtEndMs]);
  return text.slice(0, visibleLen);
}

function FloatingOutlinedField({
  id,
  label,
  value,
  onChange,
  type = "text",
  inputMode,
  maxLength,
  autoComplete,
  multiline = false,
  marginBottom = "12px",
  error = "",
  onBlur,
}) {
  const [focused, setFocused] = useState(false);
  const hasValue = String(value ?? "").trim().length > 0;
  const floated = focused || hasValue;
  const borderColor = error ? "#dc2626" : focused ? "#475569" : "#cbd5e1";
  const inputColor = hasValue ? "#111827" : floated ? "#475569" : "#94a3b8";

  const sharedInputStyle = {
    width: "100%",
    boxSizing: "border-box",
    borderRadius: "12px",
    border: `1px solid ${borderColor}`,
    background: "#ffffff",
    outline: "none",
    fontFamily: "inherit",
    fontSize: "16px",
    lineHeight: multiline ? 1.3 : 1.2,
    paddingLeft: "10px",
    paddingRight: "10px",
    paddingBottom: "6px",
    paddingTop: floated ? "13px" : multiline ? "11px" : "11px",
    color: inputColor,
    transition: "border-color 0.15s ease, color 0.15s ease",
    WebkitTextSizeAdjust: "100%",
    resize: multiline ? "vertical" : undefined,
    minHeight: multiline ? "48px" : undefined,
  };

  return (
    <div style={{ position: "relative", marginBottom: error ? "4px" : marginBottom }}>
      {multiline ? (
        <textarea
          id={id}
          rows={2}
          value={value}
          onChange={onChange}
          onFocus={() => setFocused(true)}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          placeholder=""
          autoComplete={autoComplete}
          style={sharedInputStyle}
        />
      ) : (
        <input
          id={id}
          type={type}
          inputMode={inputMode}
          maxLength={maxLength}
          value={value}
          onChange={onChange}
          onFocus={() => setFocused(true)}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          placeholder=""
          autoComplete={autoComplete}
          style={sharedInputStyle}
        />
      )}
      <label
        htmlFor={id}
        style={{
          position: "absolute",
          left: "11px",
          pointerEvents: "none",
          transition: "top 0.15s ease, font-size 0.15s ease, color 0.15s ease, transform 0.15s ease",
          background: "#ffffff",
          padding: "0 4px",
          lineHeight: 1.2,
          ...(floated
            ? {
                top: "-7px",
                transform: "translateY(0)",
                fontSize: "10px",
                fontWeight: 600,
                color: error ? "#dc2626" : focused ? "#475569" : "#64748b",
              }
            : {
                top: multiline ? "10px" : "50%",
                transform: multiline ? "translateY(0)" : "translateY(-50%)",
                fontSize: "13px",
                fontWeight: 500,
                color: error ? "#fca5a5" : "#cbd5e1",
              }),
        }}
      >
        {label}
      </label>
      {error ? (
        <p
          style={{
            margin: "6px 2px 10px",
            fontSize: "11px",
            fontWeight: 600,
            color: "#dc2626",
            lineHeight: 1.3,
          }}
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}

function FloatingOutlinedSelect({
  id,
  label,
  value,
  onChange,
  options = [],
  marginBottom = "12px",
}) {
  const [focused, setFocused] = useState(false);
  const hasValue = String(value ?? "").trim().length > 0;
  const floated = focused || hasValue;
  const borderColor = focused ? "#475569" : "#cbd5e1";
  const inputColor = hasValue ? "#111827" : floated ? "#475569" : "#94a3b8";

  return (
    <div style={{ position: "relative", marginBottom }}>
      <select
        id={id}
        value={value}
        onChange={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        autoComplete="address-level1"
        style={{
          width: "100%",
          boxSizing: "border-box",
          borderRadius: "12px",
          border: `1px solid ${borderColor}`,
          background: "#ffffff",
          outline: "none",
          fontFamily: "inherit",
          fontSize: "16px",
          lineHeight: 1.2,
          paddingLeft: "10px",
          paddingRight: "28px",
          paddingBottom: "6px",
          paddingTop: floated ? "13px" : "11px",
          color: inputColor,
          transition: "border-color 0.15s ease, color 0.15s ease",
          WebkitTextSizeAdjust: "100%",
          appearance: "none",
          WebkitAppearance: "none",
          MozAppearance: "none",
          cursor: "pointer",
          backgroundImage: `url("data:image/svg+xml,%3Csvg width='12' height='8' viewBox='0 0 12 8' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1L6 6L11 1' stroke='%2364748b' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`,
          backgroundRepeat: "no-repeat",
          backgroundPosition: "right 10px center",
        }}
      >
        <option value="" disabled hidden />
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <label
        htmlFor={id}
        style={{
          position: "absolute",
          left: "11px",
          pointerEvents: "none",
          transition: "top 0.15s ease, font-size 0.15s ease, color 0.15s ease, transform 0.15s ease",
          background: "#ffffff",
          padding: "0 4px",
          lineHeight: 1.2,
          ...(floated
            ? {
                top: "-7px",
                transform: "translateY(0)",
                fontSize: "10px",
                fontWeight: 600,
                color: focused ? "#475569" : "#64748b",
              }
            : {
                top: "50%",
                transform: "translateY(-50%)",
                fontSize: "13px",
                fontWeight: 500,
                color: "#cbd5e1",
              }),
        }}
      >
        {label}
      </label>
    </div>
  );
}

/**
 * "Valid till 11:59 PM · ends in 05:12:33" under a time-limited store coupon (e.g. DIWALI10).
 * Ticks on its own so the rest of the checkout does not re-render every second.
 */
function StoreCouponCountdown({ validUntil }) {
  const expiresAt = Date.parse(validUntil);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!Number.isFinite(expiresAt)) return undefined;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [expiresAt]);
  if (!Number.isFinite(expiresAt)) return null;
  const leftMs = Math.max(0, expiresAt - nowMs);
  const pad = (n) => String(n).padStart(2, "0");
  const totalSec = Math.floor(leftMs / 1000);
  const clock = `${pad(Math.floor(totalSec / 3600))}:${pad(Math.floor((totalSec % 3600) / 60))}:${pad(totalSec % 60)}`;
  const till = new Date(expiresAt).toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  }).toUpperCase();
  return (
    <p style={{ margin: 0, fontSize: "10px", lineHeight: 1.3, fontWeight: 700, color: "#dc2626" }}>
      {leftMs > 0 ? `Valid till ${till} today · ends in ${clock}` : "This coupon has expired."}
    </p>
  );
}

/**
 * Invisible native <select> laid over the "+91" box: the box looks exactly as before, tapping it
 * opens the country list (flag + name + code).
 */
function DialCodeSelect({ iso, onChange }) {
  return (
    <select
      aria-label="Country code"
      value={iso}
      onChange={(e) => onChange(e.target.value)}
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        opacity: 0,
        cursor: "pointer",
        fontSize: "16px",
        border: "none",
        appearance: "none",
        WebkitAppearance: "none",
      }}
    >
      {PHONE_COUNTRIES_SORTED.map((c) => (
        <option key={c.iso} value={c.iso}>
          {`${flagEmoji(c.iso)} ${c.name} (+${c.dial})`}
        </option>
      ))}
    </select>
  );
}

function FooterOutlinedPhoneRow({
  id,
  label,
  digits,
  onDigitsChange,
  marginBottom = "12px",
  dialCode = DEFAULT_DIAL_CODE,
}) {
  const [focused, setFocused] = useState(false);
  const hasDigits = digits.length > 0;
  const floated = focused || hasDigits;
  const borderColor = focused ? "#475569" : "#cbd5e1";

  return (
    <div style={{ position: "relative", marginBottom }}>
      <div
        style={{
          display: "flex",
          alignItems: "stretch",
          borderRadius: "12px",
          border: `1px solid ${borderColor}`,
          background: "#ffffff",
          overflow: "hidden",
          transition: "border-color 0.15s ease",
        }}
      >
        <div
          style={{
            padding: floated ? "12px 8px 6px" : "9px 8px",
            fontSize: "12px",
            fontWeight: 600,
            color: "#334155",
            alignSelf: "stretch",
            display: "flex",
            alignItems: "center",
            borderRight: "1px solid #e5e7eb",
            flexShrink: 0,
            fontFamily: "inherit",
          }}
        >
          +{dialCode}
        </div>
        <input
          id={id}
          type="tel"
          inputMode="numeric"
          autoComplete="tel"
          maxLength={16}
          value={digits}
          onChange={(e) => {
            onDigitsChange(normalizeNationalInput(dialCode, e.target.value));
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder=""
          style={{
            flex: 1,
            border: "none",
            outline: "none",
            padding: floated ? "12px 8px 6px" : "9px 8px",
            fontSize: "16px",
            fontFamily: "inherit",
            color: hasDigits ? "#111827" : floated ? "#475569" : "#94a3b8",
            background: "transparent",
            minWidth: 0,
            WebkitTextSizeAdjust: "100%",
          }}
        />
        <div
          style={{
            display: "flex",
            alignItems: "center",
            paddingRight: "10px",
            flexShrink: 0,
            alignSelf: "stretch",
          }}
          aria-hidden
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none">
            <path
              d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"
              stroke="#334155"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="9" cy="7" r="4" stroke="#334155" strokeWidth="1.5" />
            <path
              d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"
              stroke="#334155"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      </div>
      <label
        htmlFor={id}
        style={{
          position: "absolute",
          left: "12px",
          pointerEvents: "none",
          transition: "top 0.15s ease, font-size 0.15s ease, color 0.15s ease, transform 0.15s ease",
          background: "#ffffff",
          padding: "0 4px",
          lineHeight: 1.2,
          ...(floated
            ? {
                top: "-7px",
                transform: "translateY(0)",
                fontSize: "10px",
                fontWeight: 600,
                color: focused ? "#475569" : "#64748b",
              }
            : {
                top: "50%",
                transform: "translateY(-50%)",
                fontSize: "13px",
                fontWeight: 500,
                color: "#cbd5e1",
              }),
        }}
      >
        {label}
      </label>
    </div>
  );
}

/** Placeholder rows for the address sheet until OTP completes and DB rows load. */
/** Address-picker tile icon from label title (aligns with Home / Work / Others chips). */
function footerAddressPickerIconSrc(title) {
  const t = String(title || "").trim().toLowerCase();
  if (t === "work" || t === "office") return "/Iconex/Broken/Case.svg";
  if (t === "other" || t === "others") return "/Iconex/Broken/Users.svg";
  return "/Iconex/Broken/Home.svg";
}

function mapAddressTitleToSaveAs(title) {
  const t = String(title || "").trim().toLowerCase();
  if (t === "work" || t === "office") return "work";
  if (t === "other" || t === "others") return "other";
  return "home";
}

function pickPreferredCheckoutAddress(addresses) {
  if (!Array.isArray(addresses) || addresses.length === 0) return null;
  return (
    addresses.find((addr) => addr.badge === "default") ??
    addresses.find((addr) => addr.badge === "last") ??
    addresses.find((addr) => addr.badge === "frequent") ??
    addresses[0] ??
    null
  );
}

function resolveFooterAddressIdForCheckout({
  footerAddressSelectedId,
  checkoutPhoneVerified,
  addressesFetchDone,
  savedCustomerAddresses,
}) {
  const currentId = String(footerAddressSelectedId || "").trim();
  if (currentId && !isStaticDemoAddressId(currentId)) {
    if (!checkoutPhoneVerified || !addressesFetchDone) return currentId;
    if (savedCustomerAddresses.some((addr) => addr.id === currentId)) return currentId;
  }
  if (!checkoutPhoneVerified || !addressesFetchDone) return "";
  return pickPreferredCheckoutAddress(savedCustomerAddresses)?.id || "";
}

/** National digits of the contact number (India keeps the last 10 digits, as before). */
function contactNationalDigits(raw, dialCode = DEFAULT_DIAL_CODE) {
  const digits = String(raw || "").replace(/\D/g, "");
  return dialCode === DEFAULT_DIAL_CODE ? digits.slice(-10) : digits;
}

function resolveCheckoutContactForOrder({
  footerCustEmail,
  footerCustName,
  footerCustPhoneDigits,
  phone,
  selectedAddress,
  dialCode = DEFAULT_DIAL_CODE,
}) {
  const contactDigits = contactNationalDigits(footerCustPhoneDigits || phone, dialCode);
  const email =
    String(footerCustEmail || selectedAddress?.email || "").trim() ||
    (contactDigits ? `checkout+${contactDigits}@example.com` : "");
  const customerName =
    String(footerCustName || selectedAddress?.fullName || "").trim() || "Customer";
  const phoneE164 = contactDigits ? toE164(dialCode, contactDigits) : "";
  return {
    contactDigits,
    email,
    customerName,
    phoneE164,
    /** Phone sent to gateways / order payloads: India keeps the 10 digits, others keep +country. */
    gatewayPhone: dialCode === DEFAULT_DIAL_CODE ? contactDigits : phoneE164,
  };
}

function haversineDistanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatAddressDistanceLabel(km) {
  if (!Number.isFinite(km)) return "—";
  if (km < 0.05) return "<50 m";
  if (km < 1) return `${Math.round(km * 1000)} m`;
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

export default function CheckoutModal() {
  const {
    shop,
    cartItems,
    cartCurrency,
    cartFingerprint,
    variantAvailability: loaderVariantAvailability = {},
    checkoutSession: loaderCheckoutSession,
    recovery: loaderRecovery,
    recoveryPhoneDigits: loaderRecoveryPhoneDigits,
    recoveryDiscountCode: loaderRecoveryDiscountCode,
    recoveryWaSentAtMs: loaderRecoveryWaSentAtMs = 0,
    preselectPaymentMethod: loaderPreselectPaymentMethod = "",
    trackingConfig: loaderTrackingConfig = null,
    showcaseImages,
    showcaseProducts,
    modalBranding,
    checkoutTheme,
    trustMarqueeItems: loaderTrustMarqueeItems,
    lastTimeOfferPreference: loaderLastTimeOfferPreference,
    deliveryOptionsPreference: loaderDeliveryOptionsPreference,
    checkoutJourneyEnabled: loaderCheckoutJourneyEnabled,
    reviewCard: loaderReviewCard,
    policyCards: loaderPolicyCards,
    whatsappUpdatesEnabled: loaderWhatsappUpdatesEnabled,
    couponsEnabled: loaderCouponsEnabled,
    storeCoupons: loaderStoreCoupons = [],
    billingExtrasEnabled: loaderBillingExtrasEnabled,
    checkoutSkipOtpEnabled: loaderCheckoutSkipOtpEnabled,
    checkoutSkipMapmyindiaEnabled: loaderCheckoutSkipMapmyindiaEnabled,
    approxClientLocation: loaderApproxClientLocation,
    partialCodSettings: loaderPartialCodSettings,
    codHideRules: loaderCodHideRules,
    activePaymentProcessor: loaderActivePaymentProcessor,
    configuredPaymentProcessors: loaderConfiguredPaymentProcessors,
    paymentMethodPreferences: loaderPaymentMethodPreferences,
    prepaidDiscountMinor: loaderPrepaidDiscountMinor = 0,
    hidePlatformBranding: loaderHidePlatformBranding = false,
    heroImageOverrides: loaderHeroImageOverrides = [],
    mapmyindiaApiKey,
    mapmyindiaTokenSource,
    checkoutSkipOtpService,
  } = useLoaderData();
  const checkoutThemeCssVars = useMemo(
    () => checkoutThemeToCssVars(checkoutTheme),
    [checkoutTheme],
  );
  const checkoutThemedIconStyle = useMemo(
    () => checkoutThemeIconStyle(checkoutTheme),
    [checkoutTheme],
  );
  const mergeThemedIconStyle = useCallback(
    (base = {}) => (checkoutThemedIconStyle ? { ...base, ...checkoutThemedIconStyle } : base),
    [checkoutThemedIconStyle],
  );
  const OTP_DIGITS = 6;
  const emptyOtpDigits = () => Array.from({ length: OTP_DIGITS }, () => "");

  const initialCheckoutLogin = useMemo(() => {
    if (loaderRecovery && loaderRecoveryPhoneDigits) {
      return { phone: loaderRecoveryPhoneDigits, verifiedAt: Date.now() };
    }
    return typeof window !== "undefined" && shop ? readCheckoutLogin(shop) : null;
  }, [shop, loaderRecovery, loaderRecoveryPhoneDigits]);

  useEffect(() => {
    if (loaderRecovery && loaderRecoveryPhoneDigits && shop) {
      persistCheckoutLogin(shop, loaderRecoveryPhoneDigits);
    }
  }, [loaderRecovery, loaderRecoveryPhoneDigits, shop]);

  useEffect(() => {
    if (!loaderRecovery) return undefined;
    const id = window.setInterval(() => setRecoveryOfferNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [loaderRecovery]);

  useEffect(() => {
    if (loaderRecovery) setMainShowMoreProducts(true);
  }, [loaderRecovery]);

  const [step, setStep] = useState(() => (initialCheckoutLogin ? "main" : "phone"));
  const [phone, setPhone] = useState(() => initialCheckoutLogin?.phone || "");
  /** Login country (dropdown on the +91 box). India keeps the strict Indian-mobile rules. */
  const [phoneCountryIso, setPhoneCountryIso] = useState(
    () => countryByDialCode(initialCheckoutLogin?.dial || DEFAULT_DIAL_CODE)?.iso || "IN",
  );
  const dialCode = countryByIso(phoneCountryIso)?.dial || DEFAULT_DIAL_CODE;
  const isInternationalPhone = dialCode !== DEFAULT_DIAL_CODE;
  /** Valid mobile for the selected country (India: 10 digits, starts 6–9, not a fake pattern) — gates login. */
  const phoneValid = isValidNationalNumber(dialCode, phone);
  const loginPhoneE164 = toE164(dialCode, phone);
  const phoneLooksComplete =
    dialCode === DEFAULT_DIAL_CODE
      ? phone.length === 10
      : phone.length >= (countryByDialCode(dialCode)?.min ?? 6);

  // Auto-detect the shopper's country once (timezone / browser language); India stays the default.
  useEffect(() => {
    if (initialCheckoutLogin) return;
    const iso = detectShopperCountryIso();
    if (iso && iso !== "IN" && countryByIso(iso)) setPhoneCountryIso(iso);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [otp, setOtp] = useState(emptyOtpDigits);
  const [otpVerificationId, setOtpVerificationId] = useState("");
  const [otpError, setOtpError] = useState("");
  const [otpInfo, setOtpInfo] = useState("");
  const [otpResendTimer, setOtpResendTimer] = useState(30);
  const [mainOfferTimer, setMainOfferTimer] = useState(154);
  const [mainOfferConfettiActive, setMainOfferConfettiActive] = useState(false);
  const [mainShowMoreProducts, setMainShowMoreProducts] = useState(() => Boolean(loaderRecovery));
  const [recoveryOfferNowMs, setRecoveryOfferNowMs] = useState(() => Date.now());
  const [mainGstSelected, setMainGstSelected] = useState(false);
  const [mainGiftSelected, setMainGiftSelected] = useState(false);
  const [mainWhatsappUpdatesEnabled, setMainWhatsappUpdatesEnabled] = useState(false);
  const [mainWhatsappSavedFlash, setMainWhatsappSavedFlash] = useState(false);
  const mainWhatsappSavedFlashTimeoutRef = useRef(null);
  const [mainBillingSlide, setMainBillingSlide] = useState(0);
  const [mainBillingTouchStartX, setMainBillingTouchStartX] = useState(0);
  const [mainDeliveryPrefs, setMainDeliveryPrefs] = useState({
    customNote: false,
    officeAddress: false,
    alternativeNumber: false,
    dontRingBell: false,
    petAtHome: false,
  });
  const [mainDeliveryPrefsSaveAll, setMainDeliveryPrefsSaveAll] = useState(false);
  const [mainCustomNote, setMainCustomNote] = useState("");
  const [mainAlternativeNumber, setMainAlternativeNumber] = useState("");
  const deliveryPrefsPersistTimeoutRef = useRef(null);
  const deliveryPrefsHydratingRef = useRef(false);
  const buildCheckoutDeliveryPreferencesPayload = useCallback(
    () => ({
      prefs: { ...mainDeliveryPrefs },
      customNote: mainCustomNote,
      alternativeNumber: mainAlternativeNumber,
    }),
    [mainDeliveryPrefs, mainCustomNote, mainAlternativeNumber],
  );
  const [mainAddonLiked, setMainAddonLiked] = useState({});
  const [mainAddonImageIndex, setMainAddonImageIndex] = useState({});
  const [mainAddonTouchStartX, setMainAddonTouchStartX] = useState({});
  const mainAddonSectionRef = useRef(null);
  const stepTransitionPrevRef = useRef("phone");
  const journeyTimelineCloseTimeoutRef = useRef(null);
  const footerAddressDetailsCloseTimeoutRef = useRef(null);
  const footerAddressMapContainerRef = useRef(null);
  const footerAddressMapInstanceRef = useRef(null);
  const footerAddressMapMarkerRef = useRef(null);
  const footerAddressMapSdkRef = useRef(null);
  const [mainAddonRevealOnce, setMainAddonRevealOnce] = useState(false);
  const [stepPageSlideDirection, setStepPageSlideDirection] = useState(null);
  const [loadingDots, setLoadingDots] = useState(".");
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [isCartSheetOpen, setIsCartSheetOpen] = useState(false);
  const easebuzzPayFetcher = useFetcher();
  const [easebuzzPayError, setEasebuzzPayError] = useState("");
  const [easebuzzOrderMessage, setEasebuzzOrderMessage] = useState("");
  const [easebuzzRedirectOverlay, setEasebuzzRedirectOverlay] = useState(false);
  const easebuzzTxnIdRef = useRef("");
  const easebuzzVerifyInFlightRef = useRef(false);
  const easebuzzSilentPollRef = useRef(null);
  const activePaymentProcessor = loaderActivePaymentProcessor || "easebuzz";
  const configuredPaymentProcessors = Array.isArray(loaderConfiguredPaymentProcessors)
    ? loaderConfiguredPaymentProcessors
    : [activePaymentProcessor];
  const paymentMethodPreferences =
    loaderPaymentMethodPreferences || defaultCheckoutPaymentMethodPreferences();
  const payProcessorRef = useRef(activePaymentProcessor);
  const trustMarqueeSequence = useMemo(
    () => parseTrustMarqueePreference(loaderTrustMarqueeItems),
    [loaderTrustMarqueeItems],
  );
  const [runtimeShowcaseProducts, setRuntimeShowcaseProducts] = useState(
    () => (Array.isArray(showcaseProducts) ? showcaseProducts : []),
  );

  useEffect(() => {
    if (Array.isArray(showcaseProducts) && showcaseProducts.length > 0) {
      setRuntimeShowcaseProducts(showcaseProducts);
    }
  }, [showcaseProducts]);

  useEffect(() => {
    if (runtimeShowcaseProducts.length > 0 || !shop) return;
    void (async () => {
      try {
        const qs = new URLSearchParams({ shop });
        const res = await fetch(`/api/checkout/collection-products?${qs.toString()}`);
        const data = await res.json();
        if (Array.isArray(data?.products) && data.products.length > 0) {
          setRuntimeShowcaseProducts(data.products);
        } else if (data?.collectionId && Array.isArray(data?.products) && data.products.length === 0) {
          console.warn("[checkout] Collection is configured but returned no products.", data.collectionId);
        }
      } catch (error) {
        console.warn("[checkout] Failed to hydrate collection products.", error);
      }
    })();
  }, [shop, runtimeShowcaseProducts.length]);

  const deliveryOptionsPreference = useMemo(
    () => parseDeliveryOptionsPreference(loaderDeliveryOptionsPreference),
    [loaderDeliveryOptionsPreference],
  );
  const deliveryOptionsEnabled = deliveryOptionsPreference.enabled;
  const mainDeliverySpeedOptions = useMemo(
    () => buildVisibleDeliveryOptionsForModal(deliveryOptionsPreference),
    [deliveryOptionsPreference],
  );
  const defaultDeliveryTierId = useMemo(
    () => resolveDefaultDeliveryTierId(deliveryOptionsPreference),
    [deliveryOptionsPreference],
  );
  const activePaymentProcessorLabel =
    activePaymentProcessor === "razorpay"
      ? "Razorpay"
      : activePaymentProcessor === "easebuzz"
        ? "Easebuzz"
        : "payment gateway";
  const paymentSheetPrepaidMethods = useMemo(
    () =>
      getPrepaidPaymentMethodsFromPreferences({
        preferences: paymentMethodPreferences,
        configuredProcessors: configuredPaymentProcessors,
      }),
    [paymentMethodPreferences, configuredPaymentProcessors],
  );
  const resolveProcessorForCheckoutOption = useCallback(
    (paymentMode, methodId) => {
      const resolved = resolveCheckoutPaymentProcessor({
        methodId,
        paymentMode,
        preferences: paymentMethodPreferences,
        configuredProcessors: configuredPaymentProcessors,
      });
      return resolved || activePaymentProcessor;
    },
    [paymentMethodPreferences, configuredPaymentProcessors, activePaymentProcessor],
  );
  const partialCodProcessorLabel = useMemo(() => {
    const processor = resolveProcessorForCheckoutOption("partial_cod", "partial_cod");
    return processor === "razorpay" ? "Razorpay" : "Easebuzz";
  }, [resolveProcessorForCheckoutOption]);
  /** Which UI opened the cart drawer — affects header on main (Standard vs View/footer). */
  const [cartSheetOpenSource, setCartSheetOpenSource] = useState(null);
  /** Search field in coupons-only sheet (`cartSheetOpenSource === "coupons"`). */
  const [couponSheetSearchQuery, setCouponSheetSearchQuery] = useState("");
  /** Expanded "+read" / terms rows per coupon id (coupons sheet only). */
  const [couponSheetReadExpandedById, setCouponSheetReadExpandedById] = useState({});
  /** Store coupon apply/remove in flight (code) + last error per code ("" = typed code). */
  const [couponBusyCode, setCouponBusyCode] = useState("");
  const [couponErrorByCode, setCouponErrorByCode] = useState({});
  /** Selected address id for footer + address-change sheet tick state. */
  const [footerAddressSelectedId, setFooterAddressSelectedId] = useState("");
  /** Single active bookmark in footerAddress sheet (only one at a time). */
  const [footerAddressBookmarkedId, setFooterAddressBookmarkedId] = useState("");
  /** Open 3-dots action menu in footerAddress sheet. */
  const [footerAddressActionMenuOpenId, setFooterAddressActionMenuOpenId] = useState(null);
  /** Nested full-height "Add your address details" panel over footerAddress sheet. */
  const [isFooterAddressDetailsOpen, setIsFooterAddressDetailsOpen] = useState(false);
  const [isFooterAddressDetailsClosing, setIsFooterAddressDetailsClosing] = useState(false);
  const [footerAddressDetailsPage, setFooterAddressDetailsPage] = useState(0);
  const [footerAddressDetailsPageDirection, setFooterAddressDetailsPageDirection] = useState("forward");
  /** Slide animation only when switching map ↔ form (Skip / header back), not when the sheet first opens. */
  const [footerAddressDetailsInnerSlideActive, setFooterAddressDetailsInnerSlideActive] = useState(false);
  const [footerAddressMapStatus, setFooterAddressMapStatus] = useState("idle");
  const [footerAddressMapCoords, setFooterAddressMapCoords] = useState(null);
  const [footerAddressMapError, setFooterAddressMapError] = useState("");
  const [footerAddressMapLocateAttempt, setFooterAddressMapLocateAttempt] = useState(0);
  const [footerAddressMapGeocodeStatus, setFooterAddressMapGeocodeStatus] = useState("idle");
  const [footerAddressMapGeocodePreview, setFooterAddressMapGeocodePreview] = useState({
    geolocation: "",
    locality: "",
    pincode: "",
    city: "",
    state: "",
  });
  const [footerAddressMapPinAdjusted, setFooterAddressMapPinAdjusted] = useState(false);
  /** Non-MapMyIndia location hint (device GPS) when maps are skipped. */
  const [footerAddressDeviceLocationHint, setFooterAddressDeviceLocationHint] = useState(null);
  /** User GPS when the address picker sheet is open (for distance labels). */
  const [footerAddressUserLocation, setFooterAddressUserLocation] = useState(null);
  /** After OTP: saved addresses load from Prisma for this shop + phone. */
  const [checkoutPhoneVerified, setCheckoutPhoneVerified] = useState(() => Boolean(initialCheckoutLogin));
  const [addressesFetchDone, setAddressesFetchDone] = useState(false);
  const [savedCustomerAddresses, setSavedCustomerAddresses] = useState([]);
  const syncedDbAddressSelectionRef = useRef(false);
  /** After OTP, auto-open add-address form once when DB returns zero rows (skip empty picker). */
  const autoOpenedZeroAddressSheetRef = useRef(false);
  const [footerAddressSaveSubmitting, setFooterAddressSaveSubmitting] = useState(false);
  const [footerAddressSaveError, setFooterAddressSaveError] = useState("");
  /** When set, address form saves update this saved row instead of creating a new one. */
  const [footerAddressEditingId, setFooterAddressEditingId] = useState("");
  const [footerAddrPincode, setFooterAddrPincode] = useState("");
  /** Delivery country for the address form. "IN" keeps the Indian form (pincode lookup, state list). */
  const [footerAddrCountryIso, setFooterAddrCountryIso] = useState("IN");
  const footerAddrIsIndia = footerAddrCountryIso === "IN";
  const [footerAddrPincodeError, setFooterAddrPincodeError] = useState("");
  const [footerAddrCity, setFooterAddrCity] = useState("");
  const [footerAddrStateField, setFooterAddrStateField] = useState("");
  const [footerAddrHouseNo, setFooterAddrHouseNo] = useState("");
  const [footerAddrLandmark, setFooterAddrLandmark] = useState("");
  const [footerAddrLocality, setFooterAddrLocality] = useState("");
  const [footerAddrSaveAs, setFooterAddrSaveAs] = useState("home");
  const [footerCustName, setFooterCustName] = useState("");
  const [footerCustNameError, setFooterCustNameError] = useState("");
  const [footerCustEmail, setFooterCustEmail] = useState("");
  const [footerCustPhoneDigits, setFooterCustPhoneDigits] = useState("");
  /** Footer payment-method mini slider index (main footer tile). */
  const [footerPaymentMethodSlideIndex, setFooterPaymentMethodSlideIndex] = useState(0);
  /** UPI ID draft in payment-method sheet only (`cartSheetOpenSource === "paymentMethod"`). */
  const [paymentSheetUpiIdDraft, setPaymentSheetUpiIdDraft] = useState("");
  /** Selected pay option (UPI app or cards); Easebuzz runs only on Confirm Order. */
  const [selectedCheckoutPaymentId, setSelectedCheckoutPaymentId] = useState(null);
  const [codConfirmActive, setCodConfirmActive] = useState(false);
  const [codConfirmProgress, setCodConfirmProgress] = useState(0);
  const [codOrderSubmitting, setCodOrderSubmitting] = useState(false);
  const codConfirmCancelledRef = useRef(false);
  const codConfirmRafRef = useRef(null);
  const completeCodOrderRef = useRef(null);
  /** Delivery timeline popup state (main page only). */
  const [isJourneyTimelineOpen, setIsJourneyTimelineOpen] = useState(false);
  const [isJourneyTimelineClosing, setIsJourneyTimelineClosing] = useState(false);
  const [mainDeliveryTier, setMainDeliveryTier] = useState(() =>
    resolveDefaultDeliveryTierId(loaderDeliveryOptionsPreference),
  );
  const [cartSheetQuantities, setCartSheetQuantities] = useState(() => {
    if (!loaderCheckoutSession?.lineItems?.length) return {};
    const next = {};
    for (const line of loaderCheckoutSession.lineItems) {
      next[line.variantId] = line.quantity;
    }
    return next;
  });
  const [checkoutSession, setCheckoutSession] = useState(loaderCheckoutSession ?? null);
  const [checkoutSessionId, setCheckoutSessionId] = useState(loaderCheckoutSession?.id ?? null);
  const [sessionReady, setSessionReady] = useState(Boolean(loaderCheckoutSession));

  // Tracking page (Meta pixel + Conversions API, ad-click data on orders). The ref keeps the latest
  // values for callbacks that are registered once (payment return listener).
  const trackingCapture = Boolean(loaderTrackingConfig?.capture);
  const trackingMeta = Boolean(loaderTrackingConfig?.meta);
  const metaTrackingRef = useRef({ shop, checkoutSessionId: null, meta: false });
  metaTrackingRef.current = { shop, checkoutSessionId, meta: trackingMeta };
  const metaInitiateSentRef = useRef("");
  const metaAddPaymentInfoSentRef = useRef("");

  useEffect(() => {
    if (!trackingCapture || !checkoutSessionId || !sessionReady) return;
    if (metaInitiateSentRef.current === checkoutSessionId) return;
    metaInitiateSentRef.current = checkoutSessionId;
    void (async () => {
      const attribution = await requestStorefrontAttribution(1200);
      await sendCheckoutTrackEvent({
        shop,
        checkoutSessionId,
        event: "InitiateCheckout",
        attribution,
      });
    })();
  }, [trackingCapture, checkoutSessionId, sessionReady, shop]);

  const trackMetaAddPaymentInfo = (paymentMethod, addressId) => {
    const { shop: trackShop, checkoutSessionId: sid, meta } = metaTrackingRef.current;
    if (!meta || !sid || metaAddPaymentInfoSentRef.current === sid) return;
    metaAddPaymentInfoSentRef.current = sid;
    void sendCheckoutTrackEvent({
      shop: trackShop,
      checkoutSessionId: sid,
      event: "AddPaymentInfo",
      paymentMethod: String(paymentMethod || "").slice(0, 40) || undefined,
      addressId: addressId ? String(addressId) : undefined,
    });
  };

  // Fire the Purchase browser copy on the store page (server already sent it), then go to the
  // order status page. Without Meta tracking this is the old 700 ms redirect.
  const redirectAfterPurchaseTracking = useCallback((statusPageUrl) => {
    const { shop: trackShop, checkoutSessionId: sid, meta } = metaTrackingRef.current;
    if (!meta || !sid) {
      window.setTimeout(() => redirectToShopifyOrderStatus(statusPageUrl), 700);
      return;
    }
    const startedAt = Date.now();
    let redirected = false;
    const go = () => {
      if (redirected) return;
      redirected = true;
      redirectToShopifyOrderStatus(statusPageUrl);
    };
    window.setTimeout(go, 1600);
    void sendCheckoutTrackEvent({ shop: trackShop, checkoutSessionId: sid, event: "Purchase" }).finally(
      () => {
        window.setTimeout(go, Math.max(150, 700 - (Date.now() - startedAt)));
      },
    );
  }, []);
  const [sessionTotals, setSessionTotals] = useState(
    loaderCheckoutSession
      ? {
          subtotalMinor: loaderCheckoutSession.subtotalMinor,
          discountMinor: loaderCheckoutSession.discountMinor,
          totalMinor: loaderCheckoutSession.totalMinor,
          itemCount: loaderCheckoutSession.itemCount,
        }
      : null,
  );
  const checkoutSessionInitRef = useRef(Boolean(loaderCheckoutSession));
  /** Loader session is applied once — later coupon / qty updates must not be overwritten by it. */
  const loaderSessionHydratedIdRef = useRef("");
  const linkedPhoneSessionRef = useRef("");
  const restoredCheckoutAddressesRef = useRef(false);
  const sessionLinePatchRef = useRef(0);
  const cartSheetItemsRef = useRef([]);
  const [cartSheetPullPx, setCartSheetPullPx] = useState(0);
  const [cartSheetPointerDragging, setCartSheetPointerDragging] = useState(false);
  const [cartSheetSuppressFooterTransition, setCartSheetSuppressFooterTransition] = useState(false);
  /** After drag-dismiss only: primed = offset below, snap = spring into place. */
  const [cartSheetDragCollapsedReveal, setCartSheetDragCollapsedReveal] = useState(null);
  const cartSheetPullPxRef = useRef(0);
  const cartSheetFooterRef = useRef(null);
  const cartSheetScrollRef = useRef(null);
  const cartSheetPointerSessionRef = useRef(null);
  const [heroScrollProgress, setHeroScrollProgress] = useState(0);
  
  const [address, setAddress] = useState({
    firstName: "",
    lastName: "",
    address1: "",
    address2: "",
    city: "",
    state: "",
    zip: "",
  });
  const [pincodeError, setPincodeError] = useState("");
  const footerLandmarkTypewriter = useLoopingTypewriter(
    FOOTER_ADDRESS_LANDMARK_TYPEWRITER_SAMPLE,
    Boolean(isFooterAddressDetailsOpen && footerAddressDetailsPage === 1 && !isFooterAddressDetailsClosing),
  );
  const footerLocalityTypewriter = useLoopingTypewriter(
    FOOTER_ADDRESS_LOCALITY_TYPEWRITER_SAMPLE,
    Boolean(isFooterAddressDetailsOpen && footerAddressDetailsPage === 1 && !isFooterAddressDetailsClosing),
  );
  const formatCartPrice = (amount) => {
    const numericAmount = Number(amount || 0);
    try {
      return new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: cartCurrency || "INR",
      }).format(numericAmount / 100);
    } catch (_error) {
      return `Rs. ${(numericAmount / 100).toFixed(2)}`;
    }
  };
  const imageSource = useMemo(() => {
    const fromShowcase = runtimeShowcaseProducts.map((item) => item?.image).filter(Boolean);
    if (fromShowcase.length > 0) return fromShowcase;
    const fromCart = (cartItems || []).map((item) => item?.image).filter(Boolean);
    if (fromCart.length > 0) return fromCart;
    if (sessionReady && checkoutSession?.lineItems?.length) {
      return checkoutSession.lineItems.map((line) => line.imageUrl).filter(Boolean);
    }
    return [];
  }, [runtimeShowcaseProducts, cartItems, sessionReady, checkoutSession]);
  const heroImages =
    Array.isArray(loaderHeroImageOverrides) && loaderHeroImageOverrides.length > 0
      ? loaderHeroImageOverrides
      : imageSource;
  const cartSheetItems = (cartItems || []).map((item, index) => {
    const defaultQuantity = Number(item?.quantity || 1);
    const linePrice = Number(item?.linePrice || 0);
    const unitPrice = defaultQuantity > 0 ? linePrice / defaultQuantity : linePrice;
    const variantId = normalizeCartVariantId(item?.variantId || item?.id);
    const availableForSale =
      typeof item?.availableForSale === "boolean"
        ? item.availableForSale
        : typeof item?.available === "boolean"
          ? item.available
          : typeof loaderVariantAvailability?.[variantId] === "boolean"
            ? loaderVariantAvailability[variantId]
            : true;
    return {
      id: item?.id || `cart-item-${index}`,
      variantId,
      key: item?.key || "",
      image: item?.image || "",
      title: item?.title || item?.name || "Cart item",
      variant: item?.variantTitle || item?.variant || item?.sku || "Standard variant",
      defaultQuantity,
      unitPrice,
      availableForSale,
      outOfStock: availableForSale === false,
    };
  });
  cartSheetItemsRef.current = cartSheetItems;

  const catalogByVariantId = useMemo(() => {
    const map = new Map();
    const register = (item) => {
      if (!item) return;
      const vid = normalizeCartVariantId(item.id);
      if (vid) map.set(vid, item);
    };
    for (const item of cartSheetItems) register(item);
    for (const item of runtimeShowcaseProducts) register(item);
    return map;
  }, [cartSheetItems, runtimeShowcaseProducts]);

  const hydrateCheckoutSession = useCallback(
    (session) => {
      if (!session) return;
      setCheckoutSession(session);
      setCheckoutSessionId(session.id);
      setSessionReady(true);
      setSessionTotals({
        subtotalMinor: session.subtotalMinor,
        discountMinor: session.discountMinor,
        totalMinor: session.totalMinor,
        itemCount: session.itemCount,
      });

      const next = {};
      for (const line of session.lineItems || []) {
        const meta = catalogByVariantId.get(line.variantId);
        const itemKey = meta?.id || line.variantId;
        next[itemKey] = line.quantity;
        next[line.variantId] = line.quantity;
      }
      setCartSheetQuantities(next);

      persistCheckoutSessionIdForStorefront(shop, session.id);
      try {
        sessionStorage.setItem(checkoutSessionStorageKey(shop), session.id);
      } catch {
        // ignore
      }
    },
    [shop, catalogByVariantId],
  );

  const getCartLineQuantity = useCallback(
    (item) => {
      if (!item) return 0;
      if (item.isRecoveryFreeGift) return 1;
      const vid = normalizeCartVariantId(item.variantId || item.id);
      if (sessionReady && checkoutSession?.lineItems) {
        const line = checkoutSession.lineItems.find((l) => l.variantId === vid);
        return line?.quantity ?? 0;
      }
      return cartSheetQuantities[item.id] ?? cartSheetQuantities[vid] ?? item.defaultQuantity ?? 0;
    },
    [sessionReady, checkoutSession, cartSheetQuantities],
  );

  const sessionCartLines = useMemo(() => {
    if (!sessionReady || !checkoutSession?.lineItems) return [];
    return checkoutSession.lineItems
      .filter((line) => line.quantity > 0)
      .map((line) => {
        const meta = catalogByVariantId.get(line.variantId);
        const availableForSale =
          typeof meta?.availableForSale === "boolean"
            ? meta.availableForSale
            : typeof loaderVariantAvailability?.[line.variantId] === "boolean"
              ? loaderVariantAvailability[line.variantId]
              : true;
        return {
          id: meta?.id || line.variantId,
          variantId: line.variantId,
          key: meta?.key || "",
          image: line.imageUrl || meta?.image || "",
          title: line.title || meta?.title || "Cart item",
          variant: line.variantTitle || meta?.variant || "Standard variant",
          defaultQuantity: line.quantity,
          unitPrice: line.unitPriceMinor ?? meta?.unitPrice ?? 0,
          shopifyVariantGid: line.shopifyVariantGid || meta?.shopifyVariantGid || null,
          availableForSale,
          outOfStock: availableForSale === false,
        };
      });
  }, [sessionReady, checkoutSession, catalogByVariantId, loaderVariantAvailability]);

  const isLineOutOfStock = useCallback(
    (item) => isCheckoutCartLineOutOfStock(item, loaderVariantAvailability),
    [loaderVariantAvailability],
  );
  const sessionMatchesCart = useMemo(() => {
    if (!sessionReady || !checkoutSession?.lineItems?.length) return false;
    const incomingFingerprint =
      String(cartFingerprint || "").trim() || computeCartFingerprint(cartItems);
    const storedFingerprint = String(checkoutSession.shopifyCartFingerprint || "").trim();
    if (
      incomingFingerprint &&
      storedFingerprint &&
      incomingFingerprint === storedFingerprint
    ) {
      return true;
    }
    return sessionLinesMatchCartItems(checkoutSession.lineItems, cartItems);
  }, [sessionReady, checkoutSession, cartFingerprint, cartItems]);

  const updateSessionLineQuantity = (item, nextQuantity) => {
    if (!item || item.isRecoveryFreeGift) return;
    if (!checkoutSessionId || !sessionReady) return;

    const qty = Math.max(0, Number(nextQuantity) || 0);
    const variantId = normalizeCartVariantId(item.variantId || item.id);
    const itemKey = item.id || variantId;

    setCartSheetQuantities((prev) => ({ ...prev, [itemKey]: qty, [variantId]: qty }));

    const patchId = ++sessionLinePatchRef.current;
    void (async () => {
      try {
        const session = await patchCheckoutSessionLineApi(checkoutSessionId, {
          shop,
          variantId,
          quantity: qty,
          title: item.title,
          variantTitle: item.variant,
          imageUrl: item.image,
          unitPriceMinor: Math.round(item.unitPrice),
          shopifyVariantGid: item.shopifyVariantGid || undefined,
        });
        if (patchId !== sessionLinePatchRef.current) return;
        hydrateCheckoutSession(session);
      } catch (error) {
        checkoutError("checkout-modal", "session line update failed", error, {
          checkoutSessionId,
          variantId,
          qty,
        });
      }
    })();
  };

  const addToCheckoutLine = (item, delta = 1) => {
    if (!item || !sessionReady) return;
    // Collection add-ons: block increases when Shopify says unavailable.
    if (delta > 0 && isCheckoutCollectionProductOutOfStock(item)) return;
    // Main cart OOS lines: allow remove/decrease only.
    if (delta > 0 && isLineOutOfStock(item)) return;
    const nextQty = Math.max(0, getCartLineQuantity(item) + delta);
    updateSessionLineQuantity(item, nextQty);
  };

  const visibleCartSheetItems =
    sessionMatchesCart && sessionCartLines.length > 0
      ? sessionCartLines
      : cartSheetItems.filter((item) => getCartLineQuantity(item) > 0);
  const sellableVisibleItems = visibleCartSheetItems.filter((item) => !isLineOutOfStock(item));
  const hasOutOfStockLines = visibleCartSheetItems.some((item) => isLineOutOfStock(item));
  const confirmOrderBlockedByStock = sellableVisibleItems.length === 0;
  const effectiveCartItemCount = sellableVisibleItems.reduce(
    (sum, item) => sum + getCartLineQuantity(item),
    0,
  );
  const effectiveCartTotalAmount = sellableVisibleItems.reduce(
    (sum, item) => sum + item.unitPrice * getCartLineQuantity(item),
    0,
  );
  const effectiveCartSummaryImages = sellableVisibleItems
    .map((item) => item.image)
    .filter(Boolean)
    .slice(0, 3);
  const cartSheetSubtotal = sellableVisibleItems.reduce(
    (sum, item) => sum + item.unitPrice * getCartLineQuantity(item),
    0,
  );
  const checkoutCartSubtotal =
    hasOutOfStockLines
      ? cartSheetSubtotal
      : sessionReady && sessionTotals?.subtotalMinor != null
        ? sessionTotals.subtotalMinor
        : cartSheetSubtotal;
  const checkoutCartTotal =
    hasOutOfStockLines
      ? cartSheetSubtotal
      : sessionReady && sessionTotals?.totalMinor != null
        ? sessionTotals.totalMinor
        : cartSheetSubtotal;
  const isEasebuzzPayLoading = easebuzzPayFetcher.state !== "idle";

  useEffect(() => {
    if (!easebuzzRedirectOverlay) return;
    const onBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = "";
      return "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [easebuzzRedirectOverlay]);

  const handleGatewayPaymentSuccess = async (paymentResult, { silent = false } = {}) => {
    const txnid = easebuzzTxnIdRef.current;
    if (!shop || !txnid) {
      checkoutLog("checkout-modal", "verify skipped: missing shop or txnid", { shop, txnid });
      return;
    }
    if (easebuzzVerifyInFlightRef.current) {
      checkoutLog("checkout-modal", "verify skipped: already in flight", { txnid, silent });
      return;
    }

    if (payProcessorRef.current === "razorpay") {
      // Razorpay verification needs these fields to even attempt an HMAC check server-side —
      // without them there's nothing to verify, so this is a hard requirement, not a guess.
      if (
        !paymentResult ||
        typeof paymentResult !== "object" ||
        !paymentResult.razorpay_payment_id ||
        !paymentResult.razorpay_signature
      ) {
        if (!silent) {
          setEasebuzzOrderMessage("");
          setEasebuzzPayError("Payment was not completed.");
        }
        return;
      }
    } else {
      // Easebuzz: the SDK's postMessage payload is only a hint — it can be missing or wrong
      // (iframe closes before the callback fires) even when Easebuzz actually captured the
      // money. Never let the client be the final judge here: always ask the server, which
      // checks the authoritative Easebuzz status API. Only a genuinely missing shop/txnid
      // (checked above) skips this entirely.
      checkoutLog("checkout-modal", "easebuzz verify request — asking server to confirm", {
        txnid,
        silent,
        hasPayload: Boolean(paymentResult && typeof paymentResult === "object"),
        sdkStatus: paymentResult && typeof paymentResult === "object" ? paymentResult.status : undefined,
      });
    }

    checkoutLog("checkout-modal", "starting verify + order create", {
      shop,
      txnid,
      processor: payProcessorRef.current,
      silent,
      paymentResult,
    });

    easebuzzVerifyInFlightRef.current = true;
    if (!silent) {
      setEasebuzzRedirectOverlay(true);
      setEasebuzzOrderMessage("Confirming your payment…");
      setEasebuzzPayError("");
    }

    try {
      const result =
        payProcessorRef.current === "razorpay"
          ? await completeRazorpayCheckoutOrder({ shop, txnid, paymentResult })
          : await completeEasebuzzCheckoutOrder({ shop, txnid, paymentResult });
      if (easebuzzSilentPollRef.current) {
        window.clearInterval(easebuzzSilentPollRef.current);
        easebuzzSilentPollRef.current = null;
      }
      setEasebuzzRedirectOverlay(true);
      setEasebuzzOrderMessage(
        result.orderName ? `Order ${result.orderName} confirmed. Redirecting…` : "Order confirmed. Redirecting…",
      );
      setEasebuzzPayError("");
      if (result.statusPageUrl) {
        redirectAfterPurchaseTracking(result.statusPageUrl);
      }
    } catch (error) {
      checkoutError("checkout-modal", "verify/order failed", error, { shop, txnid, silent });
      // Silent polls expect "not paid yet" — don't surface those as UI errors.
      if (!silent) {
        setEasebuzzRedirectOverlay(false);
        setEasebuzzOrderMessage("");
        setEasebuzzPayError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      easebuzzVerifyInFlightRef.current = false;
    }
  };

  const getCheckoutValidationError = useCallback(() => {
    if (!shop) {
      return "Store not found. Refresh and try again.";
    }
    if (confirmOrderBlockedByStock) {
      return "Remove out of stock items first.";
    }
    if (checkoutCartTotal <= 0) {
      return "Cart total must be greater than zero.";
    }
    const contactDigits = contactNationalDigits(footerCustPhoneDigits || phone, dialCode);
    if (!isValidNationalNumber(dialCode, contactDigits)) {
      return invalidPhoneMessage(dialCode);
    }
    if (!checkoutPhoneVerified) {
      return "Verify your phone number before paying.";
    }
    const addressId = resolveFooterAddressIdForCheckout({
      footerAddressSelectedId,
      checkoutPhoneVerified,
      addressesFetchDone,
      savedCustomerAddresses,
    });
    if (!addressId || isStaticDemoAddressId(addressId)) {
      return "Add and select a delivery address before paying.";
    }
    return null;
  }, [
    shop,
    confirmOrderBlockedByStock,
    checkoutCartTotal,
    footerCustPhoneDigits,
    phone,
    checkoutPhoneVerified,
    footerAddressSelectedId,
    addressesFetchDone,
    savedCustomerAddresses,
  ]);

  const startGatewayPayment = (paymentMode) => {
    setEasebuzzPayError("");
    setEasebuzzOrderMessage("");
    const validationError = getCheckoutValidationError();
    if (validationError) {
      setEasebuzzPayError(validationError);
      return;
    }

    const addressId = resolveFooterAddressIdForCheckout({
      footerAddressSelectedId,
      checkoutPhoneVerified,
      addressesFetchDone,
      savedCustomerAddresses,
    });
    trackMetaAddPaymentInfo(paymentMode, addressId);

    const selectedAddress =
      savedCustomerAddresses.find((addr) => addr.id === addressId) || null;
    const contact = resolveCheckoutContactForOrder({
      footerCustEmail,
      footerCustName,
      footerCustPhoneDigits,
      phone,
      selectedAddress,
      dialCode,
    });

    const phoneE164 = contact.phoneE164;
    const contactDigits = contact.contactDigits;
    const lineItems = sellableVisibleItems.map((item) => {
      const quantity = getCartLineQuantity(item);
      return {
        variantId: normalizeCartVariantId(item.variantId || item.id),
        quantity,
        title: item.title,
        unitPriceMinor: Math.round(item.unitPrice),
      };
    });

    easebuzzTxnIdRef.current = "";

    const paymentOption = selectedCheckoutPaymentId
      ? getCheckoutPaymentOption(selectedCheckoutPaymentId)
      : null;
    const isPartialCod = paymentOption?.kind === "partial_cod";
    const payAmountMinor = isPartialCod
      ? Number(paymentOption?.prepaidMinor) || partialCodPrepaidMinor
      : checkoutOnlineOrderTotalMinor;
    const gatewayPaymentMode = isPartialCod ? "all" : paymentMode;
    const methodIdForProcessor =
      paymentOption?.id === "pm-partial-cod"
        ? "partial_cod"
        : paymentOption?.id === "pm-emi"
          ? "emi"
          : paymentOption?.id === "pm-bnpl"
            ? "paylater"
            : paymentOption?.id === "pm-cards"
              ? "cards"
              : paymentOption?.id === "pm-wallet"
                ? "wallets"
                : paymentOption?.id === "pm-international"
                  ? "international"
                  : undefined;
    const payProcessor = resolveProcessorForCheckoutOption(
      isPartialCod ? "partial_cod" : gatewayPaymentMode,
      methodIdForProcessor,
    );
    payProcessorRef.current = payProcessor;

    const checkoutPayload = {
      currency: cartCurrency || "INR",
      lineItems,
      addressId,
      phoneE164,
      phone: contact.gatewayPhone,
      email: contact.email,
      customerName: contact.customerName,
      checkoutSessionId: checkoutSessionId || undefined,
      processor: payProcessor,
      deliveryPreferences: buildCheckoutDeliveryPreferencesPayload(),
      ...buildCheckoutOrderPricingPayload(),
      orderTotalMinor: checkoutPrepaidOrderTotalMinor,
    };

    if (isPartialCod) {
      checkoutPayload.paymentKind = "partial_cod";
      checkoutPayload.prepaidMinor = payAmountMinor;
      checkoutPayload.orderTotalMinor = checkoutPrepaidOrderTotalMinor;
      checkoutPayload.balanceDueMinor = Math.max(0, checkoutPrepaidOrderTotalMinor - payAmountMinor);
    }

    const payAction =
      payProcessor === "razorpay" ? "/api/checkout/razorpay/pay" : "/api/checkout/easebuzz/pay";

    easebuzzPayFetcher.submit(
      JSON.stringify({
        shop,
        checkoutSessionId: checkoutSessionId || undefined,
        amountMinor: payAmountMinor,
        paymentMode: gatewayPaymentMode,
        phone: contact.gatewayPhone,
        email: contact.email,
        firstname: contact.customerName,
        productinfo: isPartialCod ? "Acme partial COD" : "Acme checkout",
        checkout: checkoutPayload,
      }),
      {
        method: "POST",
        action: payAction,
        encType: "application/json",
      },
    );
  };

  const configuredLastTimeOfferItem = useMemo(
    () => buildLastTimeOfferCartItem(loaderLastTimeOfferPreference),
    [loaderLastTimeOfferPreference],
  );
  const lastTimeOfferItem = configuredLastTimeOfferItem;
  const lastTimeOfferOriginalUnitPrice =
    configuredLastTimeOfferItem?.originalUnitPrice ?? lastTimeOfferItem?.unitPrice ?? 0;
  const lastTimeOfferShowsDiscount =
    Boolean(configuredLastTimeOfferItem) &&
    Number(configuredLastTimeOfferItem.discountPercent || 0) > 0 &&
    lastTimeOfferOriginalUnitPrice > (lastTimeOfferItem?.unitPrice || 0);
  const mainSummaryBaseItems = visibleCartSheetItems.length > 0 ? visibleCartSheetItems : cartSheetItems;
  const recoveryFreeGiftItem =
    loaderRecovery && isRecoveryFreeGiftEligible(checkoutCartSubtotal)
      ? {
          ...RECOVERY_FREE_GIFT,
        }
      : null;
  const mainSummaryItems = recoveryFreeGiftItem
    ? [...mainSummaryBaseItems.filter((item) => !item?.isRecoveryFreeGift), recoveryFreeGiftItem]
    : mainSummaryBaseItems;
  const mainAddonItems = (() => {
    const collectionItems = Array.isArray(runtimeShowcaseProducts) ? runtimeShowcaseProducts : [];
    return collectionItems.slice(0, 30).map((item, index) => ({
      ...item,
      addonId: `addon-collection-${item.id || index}`,
    }));
  })();
  const mainSummaryPrimaryItems = mainSummaryItems.slice(0, 1);
  const mainSummaryExtraItems = mainSummaryItems.slice(1);
  /** Pre-discount items subtotal — the Discount row is shown separately. */
  const orderSummarySubtotal = checkoutCartSubtotal;
  /** Option 4: non-India (+91) shoppers get only International shipping (when it is turned on). */
  const internationalDeliveryOption = isInternationalPhone
    ? buildInternationalDeliveryOptionForModal(deliveryOptionsPreference, checkoutCartSubtotal)
    : null;
  const checkoutDeliveryOptions = internationalDeliveryOption
    ? [internationalDeliveryOption]
    : mainDeliverySpeedOptions;
  const deliveryOptionsShown = deliveryOptionsEnabled || Boolean(internationalDeliveryOption);
  const selectedMainDeliveryTierOption =
    internationalDeliveryOption ||
    findDeliveryOptionForModal(deliveryOptionsPreference, mainDeliveryTier) ||
    mainDeliverySpeedOptions[0] ||
    null;
  const deliveryShippingMinor =
    deliveryOptionsShown && selectedMainDeliveryTierOption
      ? Math.max(0, Number(selectedMainDeliveryTierOption.priceMinor) || 0)
      : 0;
  const recoveryDiscountOffer = loaderRecovery
    ? parseRecoveryDiscountCode(loaderRecoveryDiscountCode)
    : null;
  const recoveryDiscountMinor = computeRecoveryDiscountMinor(
    checkoutCartSubtotal,
    recoveryDiscountOffer,
  );
  const sessionCouponSavedMinor =
    sessionReady && sessionTotals?.discountMinor != null
      ? Math.max(0, Number(sessionTotals.discountMinor) || 0)
      : 0;
  const checkoutCouponSavedMinor = Math.max(sessionCouponSavedMinor, recoveryDiscountMinor);
  const recoveryDiscountLabel =
    recoveryDiscountOffer?.type === "percent"
      ? `Discount (${recoveryDiscountOffer.value}%)`
      : recoveryDiscountOffer?.type === "fixed"
        ? `Discount (₹${recoveryDiscountOffer.valueMajor})`
        : "Discount";
  const recoveryWaSentAtMs =
    Number(loaderRecoveryWaSentAtMs) > 0 ? Number(loaderRecoveryWaSentAtMs) : 0;
  const recoveryOfferEndsAtMs =
    recoveryWaSentAtMs > 0 ? recoveryWaSentAtMs + RECOVERY_OFFER_WINDOW_MS : 0;
  const recoveryOfferRemainingMs =
    recoveryOfferEndsAtMs > 0 ? Math.max(0, recoveryOfferEndsAtMs - recoveryOfferNowMs) : 0;
  const recoveryOfferCountdown = formatRecoveryOfferCountdown(recoveryOfferRemainingMs);
  const recoveryOfferExpired =
    Boolean(loaderRecovery) && recoveryOfferEndsAtMs > 0 && recoveryOfferRemainingMs <= 0;
  const computeCheckoutOrderTotalMinor = (feesMinor = 0) =>
    Math.max(0, checkoutCartSubtotal + deliveryShippingMinor + feesMinor - checkoutCouponSavedMinor);
  const checkoutPrepaidOrderTotalMinor = computeCheckoutOrderTotalMinor(0);
  const checkoutCodOrderTotalMinor = computeCheckoutOrderTotalMinor(COD_SHIPPING_FEE_MINOR);
  const buildCheckoutOrderPricingPayload = useCallback(
    () => ({
      deliveryShippingMinor,
      deliveryShippingTitle: selectedMainDeliveryTierOption?.label || "Shipping",
      discountMinor: checkoutCouponSavedMinor,
      discountCode:
        loaderRecoveryDiscountCode ||
        checkoutSession?.coupons?.[0]?.code ||
        "SCAYSIS-CHECKOUT",
    }),
    [
      deliveryShippingMinor,
      selectedMainDeliveryTierOption,
      checkoutCouponSavedMinor,
      checkoutSession,
      loaderRecoveryDiscountCode,
    ],
  );
  const partialCodPrepaidMinor = computePartialCodPrepaidMinor(
    checkoutPrepaidOrderTotalMinor,
    loaderPartialCodSettings,
  );
  const partialCodBalanceDueMinor = Math.max(0, checkoutPrepaidOrderTotalMinor - partialCodPrepaidMinor);
  /** Flat "pay online and save" discount: fully prepaid methods only (not COD / partial COD). */
  const prepaidOnlineDiscountMinor = computePrepaidDiscountMinor(
    checkoutPrepaidOrderTotalMinor,
    loaderPrepaidDiscountMinor,
  );
  const checkoutOnlineOrderTotalMinor = Math.max(
    0,
    checkoutPrepaidOrderTotalMinor - prepaidOnlineDiscountMinor,
  );
  const mainDeliveryOptions = [
    {
      key: "customNote",
      label: "Add Custom Note",
      icon: "/Iconex/Two Tone/Document 2.svg",
    },
    {
      key: "officeAddress",
      label: "Mark Office Address",
      icon: "/Iconex/Two Tone/Case.svg",
    },
    {
      key: "alternativeNumber",
      label: "Add Alternative Number",
      icon: "/Iconex/Two Tone/Calling.svg",
    },
    {
      key: "dontRingBell",
      label: "Don't Ring Bell",
      icon: "/Iconex/Two Tone/Volume off 2.svg",
    },
    {
      key: "petAtHome",
      label: "Pet at Home",
      icon: "/Iconex/Two Tone/Home.svg",
    },
  ];
  const mainPolicyCards = loaderPolicyCards.cards;
  const hasAnyDeliveryPrefSelected = Object.values(mainDeliveryPrefs).some(Boolean);
  const mainDeliveryDate = (() => {
    const nowInIST = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
    nowInIST.setDate(nowInIST.getDate() + 4);
    const day = nowInIST.toLocaleDateString("en-IN", { weekday: "short" });
    const date = nowInIST.toLocaleDateString("en-IN", { day: "2-digit" });
    const month = nowInIST.toLocaleDateString("en-IN", { month: "short" });
    return `${day}, ${date} ${month}`;
  })();
  /** Store coupons (e.g. FESTIVE5) — applied as a checkout-session coupon, validated server-side. */
  const appliedStoreCoupon =
    (checkoutSession?.coupons || []).find((c) =>
      loaderStoreCoupons.some((sc) => sc.code === String(c.code || "").toUpperCase()),
    ) || null;
  /** Recovery link discount (SAVE5) blocks store coupons — one discount per order. */
  const activeRecoveryDiscountCode = String(loaderRecoveryDiscountCode || "").trim().toUpperCase();
  const couponSheetDisplayCoupons = loaderStoreCoupons.map((coupon) => {
    const applied = appliedStoreCoupon?.code === coupon.code;
    return {
      id: coupon.code,
      code: coupon.code,
      offerLine: formatStoreCouponOfferLine(coupon),
      terms: coupon.terms,
      validUntil: coupon.validUntil || null,
      applied,
      savingsMinor: computeStoreCouponDiscountMinor(coupon, checkoutCartSubtotal),
      blockedReason: applied
        ? null
        : storeCouponBlockedReason(coupon, {
            subtotalMinor: checkoutCartSubtotal,
            otherDiscountCode: activeRecoveryDiscountCode,
          }),
    };
  });
  const updateStoreCoupon = async (op, rawCode, errorKey = rawCode) => {
    const code = String(rawCode || "").trim().toUpperCase();
    if (!code) return;
    if (!checkoutSessionId || !sessionReady) {
      setCouponErrorByCode((prev) => ({ ...prev, [errorKey]: "Please wait, loading your cart…" }));
      return;
    }
    setCouponBusyCode(code);
    setCouponErrorByCode((prev) => ({ ...prev, [errorKey]: "" }));
    try {
      const session = await patchCheckoutSessionCouponApi(checkoutSessionId, {
        shop,
        op,
        code,
        recoveryDiscountCode: activeRecoveryDiscountCode,
      });
      hydrateCheckoutSession(session);
      if (op === "applyCoupon") {
        setCouponSheetSearchQuery("");
        setIsCartSheetOpen(false);
      }
    } catch (error) {
      setCouponErrorByCode((prev) => ({
        ...prev,
        [errorKey]: error instanceof Error ? error.message : "Could not apply coupon.",
      }));
    } finally {
      setCouponBusyCode("");
    }
  };
  /** Address picker sheet — DB-backed after OTP + fetch completes. */
  const footerAddressSheetSavedAddresses =
    checkoutPhoneVerified && addressesFetchDone ? savedCustomerAddresses : [];
  const selectedFooterAddress = useMemo(() => {
    const list = footerAddressSheetSavedAddresses;
    if (!list.length) return null;
    const currentId = String(footerAddressSelectedId || "").trim();
    if (currentId) {
      const current = list.find((addr) => addr.id === currentId);
      if (current) return current;
    }
    return pickPreferredCheckoutAddress(list);
  }, [footerAddressSheetSavedAddresses, footerAddressSelectedId]);
  const selectedFooterAddressPrimaryName = selectedFooterAddress
    ? String(selectedFooterAddress.title || selectedFooterAddress.fullName || "Address").trim()
    : "";
  const footerAddressDistanceById = useMemo(() => {
    const userLat = Number(footerAddressUserLocation?.lat ?? footerAddressMapCoords?.lat);
    const userLng = Number(footerAddressUserLocation?.lng ?? footerAddressMapCoords?.lng);
    if (!Number.isFinite(userLat) || !Number.isFinite(userLng)) return {};

    const distances = {};
    for (const addr of footerAddressSheetSavedAddresses) {
      const addrLat = Number(addr.latitude);
      const addrLng = Number(addr.longitude);
      if (!Number.isFinite(addrLat) || !Number.isFinite(addrLng)) {
        distances[addr.id] = "—";
        continue;
      }
      distances[addr.id] = formatAddressDistanceLabel(
        haversineDistanceKm(userLat, userLng, addrLat, addrLng),
      );
    }
    return distances;
  }, [
    footerAddressSheetSavedAddresses,
    footerAddressUserLocation,
    footerAddressMapCoords,
  ]);
  const hasDeliveryAddressForCod =
    checkoutPhoneVerified &&
    addressesFetchDone &&
    Boolean(selectedFooterAddress?.id) &&
    !isStaticDemoAddressId(selectedFooterAddress.id);
  const cartVariantIdsForCodRules = useMemo(() => {
    if (sessionReady && checkoutSession?.lineItems?.length) {
      return checkoutSession.lineItems.map((line) => String(line.variantId || "").replace(/\D/g, "")).filter(Boolean);
    }
    return (cartSheetItems || [])
      .map((item) => normalizeCartVariantId(item.variantId || item.id))
      .filter(Boolean);
  }, [sessionReady, checkoutSession, cartSheetItems]);
  const codHideEvaluation = useMemo(
    () =>
      evaluateCodHideRules(loaderCodHideRules, {
        hasDeliveryAddress: hasDeliveryAddressForCod,
        cartTotalMinor: checkoutCartTotal,
        address: hasDeliveryAddressForCod
          ? {
              pincode: selectedFooterAddress?.pincode,
              houseFlatNo: selectedFooterAddress?.houseFlatNo,
              landmark: selectedFooterAddress?.landmark,
              locality: selectedFooterAddress?.locality,
              city: selectedFooterAddress?.city,
              fullAddress: selectedFooterAddress?.fullAddress,
            }
          : null,
        cartVariantIds: cartVariantIdsForCodRules,
      }),
    [
      loaderCodHideRules,
      hasDeliveryAddressForCod,
      checkoutCartTotal,
      selectedFooterAddress,
      cartVariantIdsForCodRules,
    ],
  );
  const shouldHideFullCod = codHideEvaluation.hide;
  const paymentMethodSheetOptions = [
    {
      id: "pm-partial-cod",
      label: "Partial COD",
      description: "Pay part online now, rest on delivery.",
      amountText: null,
      iconSrc: "/Frame%2086.svg",
    },
    {
      id: "pm-cod",
      label: "COD",
      description: "extra ₹100 shipping fees.",
      amountText: null,
      iconSrc: "/Frame%20105.svg",
    },
  ];
  /** UPI quick tiles inside the combined UPI card (payment sheet only). */
  const paymentSheetUpiQuickApps = [
    { id: "uq-gpay", label: "G Pay", iconSrc: "/google-pay-icon.webp" },
    {
      id: "uq-amazon",
      label: "Amazon Pay",
      iconSrc: "/amazon-pay-logo-biggest-online-600nw-2360491029.jpg.webp",
    },
    { id: "uq-phonepe", label: "PhonePe", iconSrc: "/3e8b77fb-3995-4701-bb49-a72b7f2746e1-cover.png" },
    { id: "uq-paytm", label: "Paytm", iconSrc: "/Paytm_logo.png" },
    { id: "uq-bhim", label: "Bhim UPI", iconSrc: "/bhim-app-icon.png" },
    { id: "uq-bharatpe", label: "BharatPe", iconSrc: "/group-24@3x.png" },
  ];
  const footerPaymentMethodSliderOptions = [
    { id: "pay-gpay", label: "Google Pay UPI", iconSrc: "/google-pay-icon.webp" },
    ...(loaderPartialCodSettings?.enabled
      ? [{ id: "pay-partial", label: "Partial COD", iconSrc: "/Frame%2086.svg" }]
      : []),
    { id: "pay-later", label: "Pay Later", iconSrc: "/Frame%2072.svg" },
    ...(!shouldHideFullCod ? [{ id: "pay-cod", label: "COD", iconSrc: "/Frame%20105.svg" }] : []),
  ];
  const visiblePaymentMethodSheetOptions = paymentMethodSheetOptions.filter((opt) => {
    if (opt.id === "pm-partial-cod" && !loaderPartialCodSettings?.enabled) return false;
    if (opt.id === "pm-cod" && shouldHideFullCod) return false;
    return true;
  });

  const getCheckoutPaymentOption = (methodId) => {
    const prepaidMethod = paymentSheetPrepaidMethods.find((entry) => entry.id === methodId);
    if (prepaidMethod) {
      const footerLabel =
        prepaidMethod.id === "pm-cards"
          ? "Debit/Credit Cards"
          : prepaidMethod.id === "pm-wallet"
            ? "Wallets"
            : prepaidMethod.id === "pm-netbanking"
              ? "Netbanking"
              : prepaidMethod.id === "pm-emi"
                ? "EMI"
                : prepaidMethod.id === "pm-bnpl"
                  ? "Pay Later"
                  : prepaidMethod.label;
      return {
        id: prepaidMethod.id,
        footerLabel,
        iconSrc: prepaidMethod.iconSrc,
        paymentMode: prepaidMethod.paymentMode,
        easebuzzMode: prepaidMethod.paymentMode,
      };
    }
    if (methodId === "pm-cod") {
      return {
        id: "pm-cod",
        footerLabel: "COD",
        iconSrc: "/Frame%20105.svg",
        kind: "cod",
        codFeeMinor: COD_SHIPPING_FEE_MINOR,
      };
    }
    if (methodId === "pm-partial-cod") {
      if (!loaderPartialCodSettings?.enabled || partialCodPrepaidMinor <= 0) return null;
      return {
        id: "pm-partial-cod",
        footerLabel: "Partial COD",
        iconSrc: "/Frame%2086.svg",
        kind: "partial_cod",
        paymentMode: "all",
        easebuzzMode: "all",
        prepaidMinor: partialCodPrepaidMinor,
        orderTotalMinor: checkoutPrepaidOrderTotalMinor,
        balanceDueMinor: partialCodBalanceDueMinor,
      };
    }
    const app = paymentSheetUpiQuickApps.find((entry) => entry.id === methodId);
    if (!app) return null;
    const footerLabel =
      app.id === "uq-gpay"
        ? "Google Pay UPI"
        : app.id === "uq-amazon"
          ? "Amazon Pay UPI"
          : app.id === "uq-phonepe"
            ? "PhonePe UPI"
            : app.id === "uq-paytm"
              ? "Paytm UPI"
              : app.id === "uq-bhim"
                ? "Bhim UPI"
                : app.id === "uq-bharatpe"
                  ? "BharatPe UPI"
                  : `${app.label} UPI`;
    return {
      id: app.id,
      footerLabel,
      iconSrc: app.iconSrc,
      paymentMode: "upi",
      easebuzzMode: "upi",
    };
  };

  const selectedCheckoutPayment = selectedCheckoutPaymentId
    ? getCheckoutPaymentOption(selectedCheckoutPaymentId)
    : null;
  const codFeeForSelection =
    selectedCheckoutPayment?.kind === "cod"
      ? Number(selectedCheckoutPayment.codFeeMinor) || COD_SHIPPING_FEE_MINOR
      : 0;
  const orderSummaryFeesMinor = codFeeForSelection;
  /** Prepaid methods (UPI apps and the prepaid list) have no `kind`; COD and partial COD do. */
  const selectedPrepaidDiscountMinor =
    selectedCheckoutPayment && !selectedCheckoutPayment.kind ? prepaidOnlineDiscountMinor : 0;
  const checkoutOrderTotalMinor = Math.max(
    0,
    computeCheckoutOrderTotalMinor(orderSummaryFeesMinor) - selectedPrepaidDiscountMinor,
  );
  const orderSummaryTotal = checkoutOrderTotalMinor;
  const checkoutFooterTotalMinor = checkoutOrderTotalMinor;
  const confirmOrderTotalMinor =
    selectedCheckoutPayment?.kind === "partial_cod"
      ? Number(selectedCheckoutPayment.prepaidMinor) || partialCodPrepaidMinor
      : checkoutOrderTotalMinor;

  const cancelCodConfirm = useCallback(() => {
    codConfirmCancelledRef.current = true;
    if (codConfirmRafRef.current != null) {
      cancelAnimationFrame(codConfirmRafRef.current);
      codConfirmRafRef.current = null;
    }
    setCodConfirmActive(false);
    setCodConfirmProgress(0);
  }, []);

  useEffect(() => {
    if (!shouldHideFullCod) return;
    const payment = selectedCheckoutPaymentId
      ? getCheckoutPaymentOption(selectedCheckoutPaymentId)
      : null;
    if (payment?.kind === "cod") {
      setSelectedCheckoutPaymentId(null);
      cancelCodConfirm();
    }
  }, [shouldHideFullCod, selectedCheckoutPaymentId, cancelCodConfirm]);

  const completeCodOrder = useCallback(async () => {
    if (codConfirmCancelledRef.current) return;

    setCodConfirmActive(false);

    const validationError = getCheckoutValidationError();
    if (validationError) {
      setCodConfirmProgress(0);
      setEasebuzzPayError(validationError);
      return;
    }

    const addressId = resolveFooterAddressIdForCheckout({
      footerAddressSelectedId,
      checkoutPhoneVerified,
      addressesFetchDone,
      savedCustomerAddresses,
    });
    const selectedAddress =
      savedCustomerAddresses.find((addr) => addr.id === addressId) || null;
    const contact = resolveCheckoutContactForOrder({
      footerCustEmail,
      footerCustName,
      footerCustPhoneDigits,
      phone,
      selectedAddress,
      dialCode,
    });
    const phoneE164 = contact.phoneE164;
    const contactDigits = contact.contactDigits;
    const lineItems = sellableVisibleItems.map((item) => {
      const quantity = getCartLineQuantity(item);
      return {
        variantId: normalizeCartVariantId(item.variantId || item.id),
        quantity,
        title: item.title,
        unitPriceMinor: Math.round(item.unitPrice),
      };
    });

    setCodOrderSubmitting(true);
    setEasebuzzPayError("");
    setEasebuzzOrderMessage("Placing your COD order…");

    try {
      const result = await createCodCheckoutOrder({
        shop,
        checkoutSessionId: checkoutSessionId || undefined,
        codFeeMinor: COD_SHIPPING_FEE_MINOR,
        checkout: {
          currency: cartCurrency || "INR",
          lineItems,
          addressId,
          phoneE164,
          phone: contact.gatewayPhone,
          email: contact.email,
          customerName: contact.customerName,
          checkoutSessionId: checkoutSessionId || undefined,
          deliveryPreferences: buildCheckoutDeliveryPreferencesPayload(),
          ...buildCheckoutOrderPricingPayload(),
          orderTotalMinor: checkoutCodOrderTotalMinor,
        },
      });
      setEasebuzzOrderMessage(
        result.orderName ? `Order ${result.orderName} placed. Redirecting…` : "Order placed. Redirecting…",
      );
      if (result.statusPageUrl) {
        redirectAfterPurchaseTracking(result.statusPageUrl);
      }
    } catch (error) {
      checkoutError("checkout-modal", "COD order failed", error, { shop });
      setEasebuzzOrderMessage("");
      setEasebuzzPayError(error instanceof Error ? error.message : String(error));
    } finally {
      setCodOrderSubmitting(false);
      setCodConfirmProgress(0);
    }
  }, [
    shop,
    checkoutSessionId,
    cartCurrency,
    footerCustEmail,
    footerCustName,
    footerCustPhoneDigits,
    phone,
    getCheckoutValidationError,
    footerAddressSelectedId,
    checkoutPhoneVerified,
    addressesFetchDone,
    savedCustomerAddresses,
    visibleCartSheetItems,
    sellableVisibleItems,
    getCartLineQuantity,
    buildCheckoutDeliveryPreferencesPayload,
    buildCheckoutOrderPricingPayload,
    checkoutCodOrderTotalMinor,
  ]);

  completeCodOrderRef.current = completeCodOrder;

  useEffect(() => {
    if (!codConfirmActive) return undefined;

    codConfirmCancelledRef.current = false;
    const startedAt = performance.now();

    const tick = (now) => {
      if (codConfirmCancelledRef.current) return;
      const linear = Math.min(1, (now - startedAt) / COD_CONFIRM_DURATION_MS);
      setCodConfirmProgress(codConfirmEaseOut(linear));
      if (linear < 1) {
        codConfirmRafRef.current = requestAnimationFrame(tick);
      } else {
        void completeCodOrderRef.current?.();
      }
    };

    codConfirmRafRef.current = requestAnimationFrame(tick);

    return () => {
      if (codConfirmRafRef.current != null) {
        cancelAnimationFrame(codConfirmRafRef.current);
        codConfirmRafRef.current = null;
      }
    };
  }, [codConfirmActive]);

  const selectCheckoutPaymentMethod = (methodId) => {
    if (!getCheckoutPaymentOption(methodId)) return;
    if (codConfirmActive) {
      cancelCodConfirm();
    }
    setSelectedCheckoutPaymentId(methodId);
    setEasebuzzPayError("");
    setEasebuzzOrderMessage("");
    setIsCartSheetOpen(false);
  };

  const emiPreselectAppliedRef = useRef(false);
  useEffect(() => {
    if (emiPreselectAppliedRef.current || loaderPreselectPaymentMethod !== "emi") return;
    if (step !== "main") return;
    emiPreselectAppliedRef.current = true;
    if (selectedCheckoutPaymentId) return;
    if (!paymentSheetPrepaidMethods.some((entry) => entry.id === "pm-emi")) return;
    setSelectedCheckoutPaymentId("pm-emi");
  }, [step, loaderPreselectPaymentMethod, selectedCheckoutPaymentId, paymentSheetPrepaidMethods]);

  const handleConfirmOrderClick = () => {
    if (confirmOrderBlockedByStock) {
      setEasebuzzPayError("Remove out of stock items first.");
      setEasebuzzOrderMessage("");
      return;
    }
    if (selectedCheckoutPayment?.kind === "cod") {
      if (codConfirmActive || codOrderSubmitting) return;
      const validationError = getCheckoutValidationError();
      if (validationError) {
        setEasebuzzPayError(validationError);
        setEasebuzzOrderMessage("");
        return;
      }
      setEasebuzzPayError("");
      setEasebuzzOrderMessage("");
      trackMetaAddPaymentInfo(
        "cod",
        resolveFooterAddressIdForCheckout({
          footerAddressSelectedId,
          checkoutPhoneVerified,
          addressesFetchDone,
          savedCustomerAddresses,
        }),
      );
      setCodConfirmProgress(0);
      codConfirmCancelledRef.current = false;
      setCodConfirmActive(true);
      return;
    }
    if (!selectedCheckoutPayment?.paymentMode && !selectedCheckoutPayment?.easebuzzMode) {
      setCartSheetOpenSource("paymentMethod");
      setIsCartSheetOpen(true);
      return;
    }
    startGatewayPayment(selectedCheckoutPayment.paymentMode || selectedCheckoutPayment.easebuzzMode);
  };

  const journeyTimelineSteps = [
    {
      id: "jt-whatsapp",
      timeText: "In 2 minutes",
      title: "WhatsApp confirmation",
      body: "Order summary + tracking link sent instantly. You can reply to cancel, modify, or ask questions.",
      badge: "via WhatsApp",
      addDays: 0,
    },
    {
      id: "jt-packed",
      timeText: "Within 24 hours",
      title: "Packed & dispatched",
      body: "You'll get a tracking number + courier name on WhatsApp the moment it ships.",
      badge: "Shipping update on WhatsApp",
      addDays: 1,
    },
    {
      id: "jt-delivery",
      timeText: "Day 2-4",
      title: "Delivered to your door",
      body: "Day-of-delivery alert sent. If you're not home, we'll try twice before returning.",
      badge: null,
      addDays: 3,
    },
    {
      id: "jt-refund",
      timeText: "If needed",
      title: "7-day easy returns",
      body: "WhatsApp \"RETURN\" -> we pickup -> refund in 3 working days. No lengthy forms.",
      badge: "via WhatsApp",
      addDays: 7,
    },
  ];
  const orderSummaryArrivalDate = formatISTDatePlusDays(selectedMainDeliveryTierOption?.addDays ?? 4);
  const orderSummaryJourneyArrivalText =
    deliveryOptionsShown && selectedMainDeliveryTierOption?.addDays
      ? (() => {
          const days = Math.max(1, Math.round(Number(selectedMainDeliveryTierOption.addDays) || 1));
          return days === 1
            ? "Arrives within 1 day after order is processed"
            : `Arrives within ${days} days after order is processed`;
        })()
      : "Arrives within 4-5 days after order is processed";
  const tierShipmentBadgeStyles = {
    standard: { bg: checkoutTheme.surfaceOffer, color: "#4b5563" },
    express: { bg: "#d1fae5", color: "#065f46" },
    premium: { bg: "#ffedd5", color: "#9a3412" },
  };
  const tierDeliveryPillStyles = {
    standard: { bg: checkoutTheme.surfaceDelivery, color: checkoutTheme.surfaceDeliveryText },
    express: { bg: "#ccfbf1", color: "#0f7669" },
    premium: { bg: "#fef9c3", color: "#854d0e" },
  };
  const brandLeft = String(modalBranding.brandLeftText || "");
  const brandRight = String(modalBranding.brandRightText || "");
  const compactBrandName = `${brandLeft}${brandRight}`.replace(/\s+/g, "");
  const squareTextSize =
    compactBrandName.length > 14 ? "11px" : compactBrandName.length > 10 ? "13px" : "15px";
  const fillHeroColumn = (offset) => {
    if (!heroImages.length) return Array.from({ length: 9 }, () => null);
    return Array.from({ length: 9 }, (_, index) => heroImages[(index + offset) % heroImages.length]);
  };
  const heroColumns = [fillHeroColumn(0), fillHeroColumn(1), fillHeroColumn(2)];
  const heroScale = 1 - heroScrollProgress * 0.14;
  const heroLayerWidthPercent = 128;
  const heroLayerOffsetPercent = (heroLayerWidthPercent - 100) / 2;
  const isAnimatedPrimaryStep = step === "phone" || step === "otp" || step === "main";
  const stepSlideAnimationStyle =
    isAnimatedPrimaryStep && stepPageSlideDirection
      ? {
          animation:
            stepPageSlideDirection === "forward"
              ? "checkoutStepSlideInForward 280ms cubic-bezier(0.22, 1, 0.36, 1) both"
              : "checkoutStepSlideInBackward 280ms cubic-bezier(0.22, 1, 0.36, 1) both",
        }
      : null;
  const openJourneyTimeline = () => {
    if (journeyTimelineCloseTimeoutRef.current) {
      clearTimeout(journeyTimelineCloseTimeoutRef.current);
      journeyTimelineCloseTimeoutRef.current = null;
    }
    setIsJourneyTimelineClosing(false);
    setIsJourneyTimelineOpen(true);
  };
  const closeJourneyTimeline = () => {
    setIsJourneyTimelineClosing(true);
    if (journeyTimelineCloseTimeoutRef.current) {
      clearTimeout(journeyTimelineCloseTimeoutRef.current);
    }
    journeyTimelineCloseTimeoutRef.current = setTimeout(() => {
      setIsJourneyTimelineOpen(false);
      setIsJourneyTimelineClosing(false);
      journeyTimelineCloseTimeoutRef.current = null;
    }, 220);
  };
  const openFooterAddressDetailsPanel = () => {
    if (footerAddressDetailsCloseTimeoutRef.current) {
      clearTimeout(footerAddressDetailsCloseTimeoutRef.current);
      footerAddressDetailsCloseTimeoutRef.current = null;
    }
    setFooterAddressEditingId("");
    setFooterAddressSaveError("");
    setIsFooterAddressDetailsClosing(false);
    setIsFooterAddressDetailsOpen(true);
    // Skip MapMyIndia map step entirely when preference is on (and for non-India numbers: India-only map).
    setFooterAddressDetailsPage(loaderCheckoutSkipMapmyindiaEnabled || isInternationalPhone ? 1 : 0);
    setFooterAddrCountryIso(phoneCountryIso);
    setFooterAddressDetailsPageDirection("forward");
    setFooterAddressDetailsInnerSlideActive(false);
    setFooterAddressMapPinAdjusted(false);
    if (phoneValid) {
      setFooterCustPhoneDigits(phone);
    }
  };
  const openFooterAddressForEdit = (addr) => {
    if (!addr?.id || isStaticDemoAddressId(addr.id)) return;
    if (footerAddressDetailsCloseTimeoutRef.current) {
      clearTimeout(footerAddressDetailsCloseTimeoutRef.current);
      footerAddressDetailsCloseTimeoutRef.current = null;
    }
    setFooterAddressEditingId(addr.id);
    setFooterAddressSaveError("");
    setFooterAddrPincode(String(addr.pincode || ""));
    setFooterAddrPincodeError("");
    setFooterAddrCity(String(addr.city || ""));
    setFooterAddrStateField(normalizeIndianStateCode(addr.state) || String(addr.state || ""));
    setFooterAddrHouseNo(String(addr.houseFlatNo || ""));
    setFooterAddrLandmark(String(addr.landmark || ""));
    setFooterAddrLocality(String(addr.locality || ""));
    setFooterAddrSaveAs(mapAddressTitleToSaveAs(addr.title));
    setFooterCustName(String(addr.fullName || ""));
    setFooterCustEmail(String(addr.email || ""));
    setFooterCustPhoneDigits(
      String(addr.phone || "").trim().startsWith("+")
        ? splitE164(addr.phone).national
        : String(addr.phone || phone || "")
            .replace(/\D/g, "")
            .slice(0, 10),
    );
    setFooterAddrCountryIso(String(addr.countryCode || "IN").toUpperCase());
    if (Number.isFinite(Number(addr.latitude)) && Number.isFinite(Number(addr.longitude))) {
      setFooterAddressMapCoords({ lat: Number(addr.latitude), lng: Number(addr.longitude) });
    } else {
      setFooterAddressMapCoords(null);
    }
    setFooterAddressMapPinAdjusted(false);
    setFooterAddressMapGeocodeStatus("idle");
    setFooterAddressMapGeocodePreview({
      geolocation: "",
      locality: "",
      pincode: "",
      city: "",
      state: "",
    });
    setIsFooterAddressDetailsClosing(false);
    setIsFooterAddressDetailsOpen(true);
    setFooterAddressDetailsPage(1);
    setFooterAddressDetailsPageDirection("forward");
    setFooterAddressDetailsInnerSlideActive(false);
    setFooterAddressActionMenuOpenId(null);
    setFooterAddressSelectedId(addr.id);
  };
  const closeFooterAddressDetailsPanel = () => {
    setIsFooterAddressDetailsClosing(true);
    if (footerAddressDetailsCloseTimeoutRef.current) {
      clearTimeout(footerAddressDetailsCloseTimeoutRef.current);
    }
    footerAddressDetailsCloseTimeoutRef.current = setTimeout(() => {
      setIsFooterAddressDetailsOpen(false);
      setIsFooterAddressDetailsClosing(false);
      footerAddressDetailsCloseTimeoutRef.current = null;
    }, 260);
  };
  const handleFooterAddressDetailsHeaderBack = () => {
    if (footerAddressDetailsPage === 1) {
      if (footerAddressEditingId || loaderCheckoutSkipMapmyindiaEnabled) {
        setFooterAddressEditingId("");
        closeFooterAddressDetailsPanel();
        return;
      }
      setFooterAddressDetailsInnerSlideActive(true);
      setFooterAddressDetailsPageDirection("backward");
      setFooterAddressDetailsPage(0);
      return;
    }
    closeFooterAddressDetailsPanel();
  };
  const applyFooterAddressMapPreviewToForm = useCallback(() => {
    const preview = footerAddressMapGeocodePreview;
    const pin = String(preview.pincode || "").replace(/\D/g, "").slice(0, 6);
    if (pin && pin !== "—") setFooterAddrPincode(pin);
    if (preview.city && preview.city !== "—") setFooterAddrCity(preview.city);
    if (preview.state && preview.state !== "—") {
      setFooterAddrStateField(normalizeIndianStateCode(preview.state) || preview.state);
    }
    if (preview.locality && preview.locality !== "—") setFooterAddrLocality(preview.locality);
  }, [footerAddressMapGeocodePreview]);
  const handleFooterAddrPincodeChange = useCallback(async (rawPincode) => {
    if (!footerAddrIsIndia) {
      // International ZIP / postal codes: letters, digits, space, dash; no Indian pincode lookup.
      setFooterAddrPincode(String(rawPincode || "").toUpperCase().replace(/[^A-Z0-9 -]/g, "").slice(0, 10));
      setFooterAddrPincodeError("");
      return;
    }
    const pin = String(rawPincode || "").replace(/\D/g, "").slice(0, 6);
    setFooterAddrPincode(pin);
    setFooterAddrPincodeError("");

    if (pin.length !== 6) return;

    try {
      const response = await fetch(`/api/pincode/${pin}`);
      const data = await response.json();
      if (response.ok && data.city && data.state) {
        setFooterAddrCity(data.city);
        setFooterAddrStateField(normalizeIndianStateCode(data.state) || data.state);
        setFooterAddrPincodeError("");
      } else {
        setFooterAddrPincodeError(data.error || "Pincode not found");
      }
    } catch {
      setFooterAddrPincodeError("Unable to verify pincode");
    }
  }, [footerAddrIsIndia]);
  const handleFooterAddressMapSkip = () => {
    setFooterAddressDetailsInnerSlideActive(true);
    setFooterAddressDetailsPageDirection("forward");
    setFooterAddressDetailsPage(1);
  };
  const handleFooterAddressMapConfirm = () => {
    if (footerAddressMapGeocodeStatus !== "ready") return;
    applyFooterAddressMapPreviewToForm();
    setFooterAddressDetailsInnerSlideActive(true);
    setFooterAddressDetailsPageDirection("forward");
    setFooterAddressDetailsPage(1);
  };
  const handleFooterAddressSetDefault = async (addr) => {
    if (!addr?.id || !shop || !phoneValid) return;
    setFooterAddressBookmarkedId(addr.id);
    setFooterAddressSelectedId(addr.id);
    try {
      await fetch("/api/customer/address/set-default", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shop,
          phoneE164: loginPhoneE164,
          addressId: addr.id,
        }),
      });
      await refetchSavedCustomerAddresses();
    } catch {
      // Keep local selection even if default sync fails transiently.
    }
  };
  const refetchSavedCustomerAddresses = async () => {
    if (!shop || !phoneValid) return;
    const phoneE164 = loginPhoneE164;
    const qs = new URLSearchParams({ shop, phone: phoneE164 });
    const res = await fetch(`/api/customer/addresses?${qs.toString()}`);
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    const addresses = Array.isArray(data.addresses) ? data.addresses : [];
    setSavedCustomerAddresses(addresses);
    const defaultAddress = addresses.find((addr) => addr.badge === "default");
    if (defaultAddress?.id) {
      setFooterAddressBookmarkedId(defaultAddress.id);
    }
    if (data.deliveryPreferences) {
      applyStoredDeliveryPreferences(data.deliveryPreferences);
    }
  };

  const applyStoredDeliveryPreferences = useCallback((stored) => {
    if (!stored?.saveForFutureOrders) return;
    deliveryPrefsHydratingRef.current = true;
    setMainDeliveryPrefs({
      customNote: Boolean(stored.prefs?.customNote),
      officeAddress: Boolean(stored.prefs?.officeAddress),
      alternativeNumber: Boolean(stored.prefs?.alternativeNumber),
      dontRingBell: Boolean(stored.prefs?.dontRingBell),
      petAtHome: Boolean(stored.prefs?.petAtHome),
    });
    setMainCustomNote(String(stored.customNote || ""));
    setMainAlternativeNumber(String(stored.alternativeNumber || "").replace(/\D/g, "").slice(0, 10));
    setMainDeliveryPrefsSaveAll(true);
    queueMicrotask(() => {
      deliveryPrefsHydratingRef.current = false;
    });
  }, []);

  const hydrateCustomerAddressesForPhone = useCallback(
    async (phoneDigits, phoneDial = DEFAULT_DIAL_CODE) => {
      const dial = phoneDial || DEFAULT_DIAL_CODE;
      const digits = contactNationalDigits(phoneDigits, dial);
      if (!shop || (dial === DEFAULT_DIAL_CODE ? digits.length !== 10 : !isValidNationalNumber(dial, digits))) return;
      setAddressesFetchDone(false);
      const phoneE164 = toE164(dial, digits);
      try {
        const qs = new URLSearchParams({ shop, phone: phoneE164 });
        const res = await fetch(`/api/customer/addresses?${qs.toString()}`);
        const rawText = await res.text();
        let data = {};
        try {
          data = rawText ? JSON.parse(rawText) : {};
        } catch {
          data = {};
        }
        const addresses = Array.isArray(data.addresses) ? data.addresses : [];
        setSavedCustomerAddresses(addresses);
        const preferredAddress = pickPreferredCheckoutAddress(addresses);
        if (preferredAddress?.id) {
          setFooterAddressSelectedId(preferredAddress.id);
          if (preferredAddress.badge === "default") {
            setFooterAddressBookmarkedId(preferredAddress.id);
          }
          syncedDbAddressSelectionRef.current = true;
        }
        if (data.deliveryPreferences) {
          applyStoredDeliveryPreferences(data.deliveryPreferences);
        }
      } catch {
        setSavedCustomerAddresses([]);
      } finally {
        setAddressesFetchDone(true);
      }
    },
    [shop, applyStoredDeliveryPreferences],
  );

  const persistCustomerDeliveryPreferences = useCallback(
    async (overrides = {}) => {
      if (!shop || !phoneValid) return;
      const payload = {
        saveForFutureOrders:
          overrides.saveForFutureOrders !== undefined
            ? overrides.saveForFutureOrders
            : mainDeliveryPrefsSaveAll,
        prefs: overrides.prefs ?? mainDeliveryPrefs,
        customNote: overrides.customNote ?? mainCustomNote,
        alternativeNumber: overrides.alternativeNumber ?? mainAlternativeNumber,
      };
      try {
        await fetch("/api/customer/delivery-preferences/save", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            shop,
            phoneE164: loginPhoneE164,
            ...payload,
          }),
        });
      } catch {
        // Background sync — ignore transient network errors.
      }
    },
    [shop, phone, phoneValid, loginPhoneE164, mainDeliveryPrefsSaveAll, mainDeliveryPrefs, mainCustomNote, mainAlternativeNumber],
  );

  const handleMainDeliveryPrefsSaveAllToggle = () => {
    const next = !mainDeliveryPrefsSaveAll;
    setMainDeliveryPrefsSaveAll(next);
    void persistCustomerDeliveryPreferences({
      saveForFutureOrders: next,
      prefs: mainDeliveryPrefs,
      customNote: mainCustomNote,
      alternativeNumber: mainAlternativeNumber,
    });
  };

  const handleFooterAddressFormSaveNext = async () => {
    setFooterAddressSaveError("");
    if (!shop || !phoneValid) {
      setFooterAddressSaveError("Missing store or phone. Refresh and try again.");
      return;
    }
    const pin = String(footerAddrPincode || "").trim();
    if (footerAddrIsIndia ? pin.length !== 6 : pin.length < 3) {
      setFooterAddressSaveError(footerAddrIsIndia ? "Enter a valid 6-digit pincode." : "Enter a valid ZIP / postal code.");
      return;
    }
    const city = String(footerAddrCity || "").trim();
    const stateField = String(footerAddrStateField || "").trim();
    const house = String(footerAddrHouseNo || "").trim();
    const land = String(footerAddrLandmark || "").trim();
    const loc = String(footerAddrLocality || "").trim();
    const name = String(footerCustName || "").trim();
    const em = String(footerCustEmail || "").trim();
    if (!city || !stateField || !house || !land || !loc) {
      setFooterAddressSaveError("Fill all required address fields.");
      return;
    }
    if (!name || !em) {
      setFooterAddressSaveError("Enter full name and email.");
      return;
    }
    if (!hasFirstAndLastName(name)) {
      setFooterCustNameError(FULL_NAME_HINT);
      setFooterAddressSaveError(FULL_NAME_HINT);
      return;
    }
    setFooterCustNameError("");
    const contactDigits = String(footerCustPhoneDigits || "").replace(/\D/g, "") || phone;
    if (!isValidNationalNumber(dialCode, contactDigits)) {
      setFooterAddressSaveError(invalidPhoneMessage(dialCode));
      return;
    }
    const simpleEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!simpleEmail.test(em)) {
      setFooterAddressSaveError("Enter a valid email address.");
      return;
    }

    const phoneE164 = loginPhoneE164;
    const lat = footerAddressMapCoords?.lat;
    const lng = footerAddressMapCoords?.lng;
    const editingAddressId = String(footerAddressEditingId || "").trim();

    setFooterAddressSaveSubmitting(true);
    try {
      const res = await fetch("/api/customer/address/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shop,
          phoneE164,
          ...(editingAddressId ? { addressId: editingAddressId } : {}),
          saveAs: footerAddrSaveAs,
          fullName: name,
          email: em,
          contactPhoneDigits: contactDigits,
          ...(isInternationalPhone ? { contactPhoneE164: toE164(dialCode, contactDigits) } : {}),
          ...(footerAddrIsIndia ? {} : { countryCode: footerAddrCountryIso }),
          pincode: pin,
          city,
          state: stateField,
          houseFlatNo: house,
          landmark: land,
          locality: loc,
          latitude: typeof lat === "number" ? lat : null,
          longitude: typeof lng === "number" ? lng : null,
        }),
      });
      const raw = await res.text();
      let data = {};
      try {
        data = raw ? JSON.parse(raw) : {};
      } catch {
        data = {};
      }
      if (!res.ok) {
        setFooterAddressSaveError(data.error || "Could not save address. Try again.");
        return;
      }
      if (data.address?.id) {
        setFooterAddressSelectedId(data.address.id);
        setFooterAddressBookmarkedId(data.address.id);
      }
      syncedDbAddressSelectionRef.current = true;
      await refetchSavedCustomerAddresses();
      setFooterAddrPincode("");
      setFooterAddrPincodeError("");
      setFooterAddrCity("");
      setFooterAddrStateField("");
      setFooterAddrHouseNo("");
      setFooterAddrLandmark("");
      setFooterAddrLocality("");
      setFooterAddrSaveAs("home");
      setFooterCustName("");
      setFooterCustNameError("");
      setFooterCustEmail("");
      setFooterCustPhoneDigits(phoneValid ? phone : "");
      setFooterAddressEditingId("");
      closeFooterAddressDetailsPanel();
    } catch {
      setFooterAddressSaveError("Network error. Try again.");
    } finally {
      setFooterAddressSaveSubmitting(false);
    }
  };
  const goToStep = (nextStep) => {
    if (loaderCheckoutSkipOtpEnabled && nextStep === "otp") {
      nextStep = "phone";
    }
    const order = { phone: 0, otp: 1, main: 2 };
    if (Object.prototype.hasOwnProperty.call(order, step) && Object.prototype.hasOwnProperty.call(order, nextStep)) {
      setStepPageSlideDirection(order[nextStep] > order[step] ? "forward" : "backward");
    } else {
      setStepPageSlideDirection(null);
    }
    stepTransitionPrevRef.current = nextStep;
    setStep(nextStep);
  };

  const completeCheckoutLogin = useCallback(() => {
    setOtpError("");
    setOtpInfo("");
    setCheckoutPhoneVerified(true);
    setFooterAddressSelectedId("");
    setFooterAddressBookmarkedId("");
    syncedDbAddressSelectionRef.current = false;
    autoOpenedZeroAddressSheetRef.current = false;
    persistCheckoutLogin(shop, phone, dialCode);
    void hydrateCustomerAddressesForPhone(phone, dialCode);
    goToStep("main");
  }, [shop, phone, dialCode, hydrateCustomerAddressesForPhone]);

  const goBackFromMain = useCallback(() => {
    if (loaderCheckoutSkipOtpEnabled) {
      clearCheckoutLogin(shop);
      setCheckoutPhoneVerified(false);
      setAddressesFetchDone(false);
      goToStep("phone");
      return;
    }
    goToStep("otp");
  }, [loaderCheckoutSkipOtpEnabled, shop]);

  useEffect(() => {
    if (!loaderCheckoutSkipOtpEnabled || step !== "otp") return;
    goToStep("phone");
  }, [loaderCheckoutSkipOtpEnabled, step]);

  useEffect(() => {
    if (!initialCheckoutLogin?.phone || !shop || restoredCheckoutAddressesRef.current) return;
    restoredCheckoutAddressesRef.current = true;
    setFooterCustPhoneDigits(initialCheckoutLogin.phone);
    void hydrateCustomerAddressesForPhone(initialCheckoutLogin.phone, initialCheckoutLogin.dial);
  }, [initialCheckoutLogin, shop, hydrateCustomerAddressesForPhone]);

  useEffect(() => {
    if (!checkoutPhoneVerified || !phoneValid || !checkoutSessionId) return;
    const linkKey = `${checkoutSessionId}:${loginPhoneE164}`;
    if (linkedPhoneSessionRef.current === linkKey) return;
    linkedPhoneSessionRef.current = linkKey;
    void linkCheckoutSessionPhoneApi(checkoutSessionId, loginPhoneE164);
  }, [checkoutPhoneVerified, phoneValid, loginPhoneE164, checkoutSessionId]);

  useEffect(() => {
    if (step !== "main" || !checkoutPhoneVerified || !addressesFetchDone) return;
    if (savedCustomerAddresses.length > 0) return;
    if (!shop || !phoneValid) return;
    if (autoOpenedZeroAddressSheetRef.current) return;
    autoOpenedZeroAddressSheetRef.current = true;
    setFooterAddressSaveError("");
    setIsCartSheetOpen(true);
    setCartSheetOpenSource("footerAddress");
    if (footerAddressDetailsCloseTimeoutRef.current) {
      clearTimeout(footerAddressDetailsCloseTimeoutRef.current);
      footerAddressDetailsCloseTimeoutRef.current = null;
    }
    setIsFooterAddressDetailsClosing(false);
    setIsFooterAddressDetailsOpen(true);
    // New shoppers start on the MapmyIndia "Confirm your location" step (it fetches and fills
    // pincode/city/state/locality); the form follows. Skipped when the store turns the map off
    // or for non-India numbers, same as the manual "Add address" path.
    setFooterAddressDetailsPage(loaderCheckoutSkipMapmyindiaEnabled || isInternationalPhone ? 1 : 0);
    setFooterAddressMapPinAdjusted(false);
    setFooterAddressDetailsPageDirection("forward");
    setFooterAddressDetailsInnerSlideActive(false);
    setFooterCustPhoneDigits(phone);
    setFooterAddrCountryIso(phoneCountryIso);
  }, [step, checkoutPhoneVerified, addressesFetchDone, savedCustomerAddresses.length, shop, phone, phoneValid, phoneCountryIso, loaderCheckoutSkipMapmyindiaEnabled, isInternationalPhone]);

  useEffect(() => {
    if (!checkoutPhoneVerified || !addressesFetchDone || savedCustomerAddresses.length === 0) return;
    const currentId = String(footerAddressSelectedId || "").trim();
    if (currentId && savedCustomerAddresses.some((addr) => addr.id === currentId)) return;

    const preferredAddress = pickPreferredCheckoutAddress(savedCustomerAddresses);
    if (!preferredAddress?.id) return;

    setFooterAddressSelectedId(preferredAddress.id);
    if (preferredAddress.badge === "default") {
      setFooterAddressBookmarkedId(preferredAddress.id);
    }
    syncedDbAddressSelectionRef.current = true;
  }, [
    checkoutPhoneVerified,
    addressesFetchDone,
    savedCustomerAddresses,
    footerAddressSelectedId,
  ]);

  useEffect(() => {
    if (!isCartSheetOpen || cartSheetOpenSource !== "footerAddress") return;

    let cancelled = false;
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setFooterAddressUserLocation(null);
      return () => {
        cancelled = true;
      };
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (cancelled) return;
        const lat = Number(position?.coords?.latitude);
        const lng = Number(position?.coords?.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          setFooterAddressUserLocation({ lat, lng });
        } else {
          setFooterAddressUserLocation(null);
        }
      },
      () => {
        if (!cancelled) setFooterAddressUserLocation(null);
      },
      {
        enableHighAccuracy: false,
        timeout: 10000,
        maximumAge: 120000,
      },
    );

    return () => {
      cancelled = true;
    };
  }, [isCartSheetOpen, cartSheetOpenSource]);

  useEffect(() => {
    if (step !== "phone") {
      setIsCartSheetOpen(false);
    }
  }, [step]);

  useEffect(() => {
    if (step !== "phone") {
      setHeroScrollProgress(0);
    }
  }, [step]);

  useEffect(() => {
    const nextQuantities = {};
    cartSheetItems.forEach((item) => {
      nextQuantities[item.id] = item.defaultQuantity;
    });
    setCartSheetQuantities(nextQuantities);
  }, [cartItems]);

  useEffect(() => {
    cartSheetPullPxRef.current = cartSheetPullPx;
  }, [cartSheetPullPx]);

  useEffect(() => {
    if (isCartSheetOpen) return;
    cartSheetPullPxRef.current = 0;
    setCartSheetPullPx(0);
    setCartSheetPointerDragging(false);
    cartSheetPointerSessionRef.current = null;
  }, [isCartSheetOpen]);

  useEffect(() => {
    if (!isCartSheetOpen) return;
    setCartSheetSuppressFooterTransition(false);
    setCartSheetDragCollapsedReveal(null);
  }, [isCartSheetOpen]);

  useEffect(() => {
    if (!isCartSheetOpen) setCartSheetOpenSource(null);
  }, [isCartSheetOpen]);

  useEffect(() => {
    if (!isCartSheetOpen || cartSheetOpenSource !== "coupons") {
      setCouponSheetSearchQuery("");
    }
  }, [isCartSheetOpen, cartSheetOpenSource]);

  useEffect(() => {
    if (!isCartSheetOpen || cartSheetOpenSource !== "coupons") {
      setCouponSheetReadExpandedById({});
    }
  }, [isCartSheetOpen, cartSheetOpenSource]);

  useEffect(() => {
    if (!isCartSheetOpen || cartSheetOpenSource !== "footerAddress") {
      setFooterAddressActionMenuOpenId(null);
      setIsFooterAddressDetailsOpen(false);
      setIsFooterAddressDetailsClosing(false);
      setFooterAddressDetailsPage(0);
      setFooterAddressDetailsPageDirection("forward");
      setFooterAddressDetailsInnerSlideActive(false);
      setFooterAddressMapStatus("idle");
      setFooterAddressMapCoords(null);
      setFooterAddressMapError("");
      setFooterAddressMapLocateAttempt(0);
      setFooterAddressMapGeocodeStatus("idle");
      setFooterAddressMapGeocodePreview({
        geolocation: "",
        locality: "",
        pincode: "",
        city: "",
        state: "",
      });
      setFooterAddressMapPinAdjusted(false);
      setFooterAddressUserLocation(null);
      setFooterAddressEditingId("");
      if (footerAddressDetailsCloseTimeoutRef.current) {
        clearTimeout(footerAddressDetailsCloseTimeoutRef.current);
        footerAddressDetailsCloseTimeoutRef.current = null;
      }
      if (footerAddressMapInstanceRef.current?.remove) {
        footerAddressMapInstanceRef.current.remove();
      }
      footerAddressMapInstanceRef.current = null;
      footerAddressMapMarkerRef.current = null;
      setFooterAddrPincode("");
      setFooterAddrPincodeError("");
      setFooterAddrCity("");
      setFooterAddrStateField("");
      setFooterAddrHouseNo("");
      setFooterAddrLandmark("");
      setFooterAddrLocality("");
      setFooterAddrSaveAs("home");
      setFooterCustName("");
      setFooterCustNameError("");
      setFooterCustEmail("");
      setFooterCustPhoneDigits("");
    }
  }, [isCartSheetOpen, cartSheetOpenSource]);

  useEffect(() => {
    if (footerAddressDetailsPage !== 1 || !isFooterAddressDetailsOpen || isFooterAddressDetailsClosing) return;
    if (phoneValid) {
      setFooterCustPhoneDigits(phone);
    }
  }, [footerAddressDetailsPage, phone, phoneValid, isFooterAddressDetailsOpen, isFooterAddressDetailsClosing]);

  // When MapMyIndia is skipped: capture device GPS for coords + on-screen hint (no map SDK).
  useEffect(() => {
    if (!loaderCheckoutSkipMapmyindiaEnabled) return;
    if (
      cartSheetOpenSource !== "footerAddress" ||
      !isFooterAddressDetailsOpen ||
      isFooterAddressDetailsClosing ||
      footerAddressDetailsPage !== 1
    ) {
      return;
    }
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setFooterAddressDeviceLocationHint({
        status: "unavailable",
        label: loaderApproxClientLocation?.label
          ? `Approx. area from network: ${loaderApproxClientLocation.label}`
          : "Device location unavailable — enter address manually.",
      });
      if (
        loaderApproxClientLocation &&
        Number.isFinite(loaderApproxClientLocation.lat) &&
        Number.isFinite(loaderApproxClientLocation.lng)
      ) {
        setFooterAddressMapCoords((prev) =>
          prev || {
            lat: loaderApproxClientLocation.lat,
            lng: loaderApproxClientLocation.lng,
          },
        );
      }
      return;
    }

    let cancelled = false;
    setFooterAddressDeviceLocationHint({ status: "loading", label: "Detecting device location…" });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (cancelled) return;
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        setFooterAddressMapCoords({ lat, lng });
        setFooterAddressDeviceLocationHint({
          status: "ready",
          label: `Device location: ${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        });
      },
      () => {
        if (cancelled) return;
        if (
          loaderApproxClientLocation &&
          Number.isFinite(loaderApproxClientLocation.lat) &&
          Number.isFinite(loaderApproxClientLocation.lng)
        ) {
          setFooterAddressMapCoords((prev) =>
            prev || {
              lat: loaderApproxClientLocation.lat,
              lng: loaderApproxClientLocation.lng,
            },
          );
          setFooterAddressDeviceLocationHint({
            status: "ready",
            label: `Approx. area from network: ${loaderApproxClientLocation.label}`,
          });
        } else {
          setFooterAddressDeviceLocationHint({
            status: "unavailable",
            label: loaderApproxClientLocation?.label
              ? `Approx. area from network: ${loaderApproxClientLocation.label}`
              : "Location permission denied — enter address manually.",
          });
        }
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 },
    );

    return () => {
      cancelled = true;
    };
  }, [
    loaderCheckoutSkipMapmyindiaEnabled,
    loaderApproxClientLocation,
    cartSheetOpenSource,
    isFooterAddressDetailsOpen,
    isFooterAddressDetailsClosing,
    footerAddressDetailsPage,
  ]);

  useEffect(() => {
    if (
      cartSheetOpenSource !== "footerAddress" ||
      !isFooterAddressDetailsOpen ||
      isFooterAddressDetailsClosing ||
      footerAddressDetailsPage !== 0
    ) {
      return;
    }

    if (loaderCheckoutSkipMapmyindiaEnabled) {
      setFooterAddressDetailsPage(1);
      return;
    }

    checkoutLog("address-map", "effect started", {
      tokenSource: mapmyindiaTokenSource,
      tokenLen: mapmyindiaApiKey?.length || 0,
      locateAttempt: footerAddressMapLocateAttempt,
    });

    if (!mapmyindiaApiKey) {
      checkoutError("address-map", "missing map token", null, { tokenSource: mapmyindiaTokenSource });
      setFooterAddressMapStatus("error");
      setFooterAddressMapError("Missing Mappls API credentials");
      return;
    }

    let cancelled = false;
    const fallbackCoords = { lat: 28.6139, lng: 77.209 };

    const onWindowError = (event) => {
      const filename = String(event?.filename || "");
      if (!filename.includes("mappls") && !filename.includes("mapmyindia")) return;
      checkoutError("address-map", "external script error", event?.message || "unknown", {
        filename,
        lineno: event?.lineno,
        colno: event?.colno,
      });
    };
    window.addEventListener("error", onWindowError);

    const mountMap = async (coords, locationErrorMessage = "") => {
      const lat = Number(coords?.lat);
      const lng = Number(coords?.lng);
      const safeLat = Number.isFinite(lat) ? lat : fallbackCoords.lat;
      const safeLng = Number.isFinite(lng) ? lng : fallbackCoords.lng;

      checkoutLog("address-map", "mountMap called", {
        lat: safeLat,
        lng: safeLng,
        locationErrorMessage: locationErrorMessage || null,
      });

      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        setFooterAddressMapCoords({ lat: safeLat, lng: safeLng });
      } else {
        setFooterAddressMapCoords(null);
      }

      setFooterAddressMapError(locationErrorMessage);
      setFooterAddressMapStatus("loading");

      try {
        checkoutLog("address-map", "importing mappls-web-maps");
        const { mappls } = await import("mappls-web-maps");
        if (cancelled) return;

        await new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(resolve));
        });

        const container = footerAddressMapContainerRef.current;
        if (cancelled || !container) {
          checkoutError("address-map", "map container missing after rAF", null);
          setFooterAddressMapStatus("error");
          setFooterAddressMapError("Map container not ready. Close and reopen address details.");
          return;
        }

        const rect = container.getBoundingClientRect();
        checkoutLog("address-map", "container ready", {
          width: rect.width,
          height: rect.height,
          display: window.getComputedStyle(container).display,
        });

        if (footerAddressMapInstanceRef.current?.remove) {
          footerAddressMapInstanceRef.current.remove();
        }
        footerAddressMapInstanceRef.current = null;
        footerAddressMapMarkerRef.current = null;

        const mapplsClassObject = new mappls();
        footerAddressMapSdkRef.current = mapplsClassObject;

        // Raster tiles work reliably on iOS Safari inside Shopify iframes; vector/WebGL often shows gray map.
        const mapLoadObject = { map: true, version: "3.0", auth: "legacy", layer: "raster" };
        checkoutLog("address-map", "calling mappls.initialize", {
          tokenSource: mapmyindiaTokenSource,
          tokenLen: mapmyindiaApiKey.length,
          windowMappls: Boolean(window.mappls),
          loadObject: mapLoadObject,
          isMobileViewport: typeof window !== "undefined" ? window.innerWidth < 768 : null,
          userAgent: typeof navigator !== "undefined" ? navigator.userAgent : null,
        });

        await new Promise((resolve, reject) => {
          const timeout = window.setTimeout(() => {
            checkoutError("address-map", "initialize timed out (25s)", null, {
              tokenSource: mapmyindiaTokenSource,
              mapplsScripts: Array.from(document.querySelectorAll("script[src*='mappls']")).map(
                (node) => node.src,
              ),
              windowMappls: Boolean(window.mappls),
            });
            reject(new Error("Map SDK init timed out — check console for [Acme/Checkout] [address-map] logs"));
          }, 25000);

          mapplsClassObject.initialize(
            mapmyindiaApiKey,
            mapLoadObject,
            () => {
              window.clearTimeout(timeout);
              checkoutLog("address-map", "initialize callback fired", {
                windowMappls: Boolean(window.mappls),
              });
              resolve();
            },
          );
        });

        if (cancelled || !footerAddressMapContainerRef.current) return;

        checkoutLog("address-map", "creating Map instance");
        const mapInstance = mapplsClassObject.Map({
          id: "footer-address-live-map",
          properties: {
            center: [safeLat, safeLng],
            zoom: Number.isFinite(lat) && Number.isFinite(lng) ? 15 : 12,
            geolocation: false,
            fullscreenControl: false,
            zoomControl: true,
            traffic: false,
          },
        });
        footerAddressMapInstanceRef.current = mapInstance;
        checkoutLog("address-map", "Map instance created", {
          hasOn: typeof mapInstance?.on === "function",
          loaded: mapInstance?.loaded,
        });

        const refreshMapLayout = (reason) => {
          const map = footerAddressMapInstanceRef.current;
          if (!map || cancelled) return;
          try {
            if (typeof map.resize === "function") map.resize();
            else if (typeof map.invalidateSize === "function") map.invalidateSize();
            checkoutLog("address-map", "map layout refresh", { reason });
          } catch (layoutError) {
            checkoutError("address-map", "map layout refresh failed", layoutError, { reason });
          }
        };

        const markReady = () => {
          if (cancelled) return;
          checkoutLog("address-map", "map ready");

          const updatePinCoords = (lat, lng, { fromUser = false } = {}) => {
            if (cancelled || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
            if (fromUser) setFooterAddressMapPinAdjusted(true);
            const marker = footerAddressMapMarkerRef.current;
            if (marker?.setPosition) {
              try {
                marker.setPosition({ lat, lng });
              } catch (positionError) {
                checkoutError("address-map", "marker setPosition failed", positionError);
              }
            }
            setFooterAddressMapCoords({ lat, lng });
          };

          try {
            const MarkerCtor = mappls?.Marker || window.mappls?.Marker;
            if (MarkerCtor) {
              const marker = new MarkerCtor({
                map: mapInstance,
                position: { lat: safeLat, lng: safeLng },
                draggable: true,
              });
              footerAddressMapMarkerRef.current = marker;

              if (typeof marker?.addListener === "function") {
                marker.addListener("dragend", () => {
                  const pos = marker.getPosition?.();
                  const next = readMapplsLatLng(pos);
                  if (next) updatePinCoords(next.lat, next.lng, { fromUser: true });
                });
              }
            } else {
              checkoutLog("address-map", "Marker constructor not found — map only");
            }
          } catch (markerError) {
            checkoutError("address-map", "marker failed", markerError);
          }

          if (typeof mapInstance?.addListener === "function") {
            mapInstance.addListener("click", (event) => {
              const next = readMapplsLatLng(event?.lngLat ?? event?.latlng ?? event?.position);
              if (next) updatePinCoords(next.lat, next.lng, { fromUser: true });
            });
          }

          setFooterAddressMapStatus("ready");
          requestAnimationFrame(() => {
            refreshMapLayout("ready-raf");
            [150, 500, 1200].forEach((delayMs) => {
              window.setTimeout(() => refreshMapLayout(`ready+${delayMs}ms`), delayMs);
            });
          });
        };

        let readyMarked = false;
        const markReadyOnce = () => {
          if (readyMarked) return;
          readyMarked = true;
          markReady();
        };

        if (typeof mapInstance?.on === "function") {
          mapInstance.on("load", () => {
            checkoutLog("address-map", "map load event");
            markReadyOnce();
          });
          mapInstance.on("error", (event) => {
            checkoutError("address-map", "map error event", event);
          });
          window.setTimeout(() => {
            if (!cancelled) {
              checkoutLog("address-map", "map load fallback (4s)");
              markReadyOnce();
            }
          }, 4000);
        } else {
          markReadyOnce();
        }
      } catch (error) {
        checkoutError("address-map", "mountMap failed", error, { tokenSource: mapmyindiaTokenSource });
        if (!cancelled) {
          setFooterAddressMapStatus("error");
          setFooterAddressMapError(error instanceof Error ? error.message : "Map failed to load");
        }
      }
    };

    setFooterAddressMapStatus("locating");
    checkoutLog("address-map", "requesting geolocation");

    if (typeof navigator === "undefined" || !navigator.geolocation) {
      void mountMap(fallbackCoords, "Live location is not available in this browser");
      return () => {
        cancelled = true;
        window.removeEventListener("error", onWindowError);
      };
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (cancelled) return;
        const lat = Number(position?.coords?.latitude);
        const lng = Number(position?.coords?.longitude);
        checkoutLog("address-map", "geolocation success", { lat, lng, accuracy: position?.coords?.accuracy });
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          void mountMap(fallbackCoords, "Could not read your current location");
          return;
        }
        void mountMap({ lat, lng });
      },
      (error) => {
        if (cancelled) return;
        checkoutError("address-map", "geolocation denied/failed", error?.message, { code: error?.code });
        void mountMap(
          fallbackCoords,
          error?.message || "Live location blocked. Showing default map.",
        );
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 0,
      },
    );

    return () => {
      cancelled = true;
      window.removeEventListener("error", onWindowError);
      if (footerAddressMapInstanceRef.current?.remove) {
        footerAddressMapInstanceRef.current.remove();
      }
      footerAddressMapInstanceRef.current = null;
      footerAddressMapMarkerRef.current = null;
      footerAddressMapSdkRef.current = null;
    };
  }, [
    cartSheetOpenSource,
    isFooterAddressDetailsOpen,
    isFooterAddressDetailsClosing,
    footerAddressDetailsPage,
    mapmyindiaApiKey,
    mapmyindiaTokenSource,
    footerAddressMapLocateAttempt,
    loaderCheckoutSkipMapmyindiaEnabled,
  ]);

  useEffect(() => {
    if (footerAddressMapStatus !== "ready" || footerAddressDetailsPage !== 0) return;
    const map = footerAddressMapInstanceRef.current;
    if (!map) return;

    const refresh = () => {
      try {
        if (typeof map.resize === "function") map.resize();
        else if (typeof map.invalidateSize === "function") map.invalidateSize();
      } catch {
        // ignore resize errors during orientation changes
      }
    };

    refresh();
    window.addEventListener("resize", refresh);
    window.addEventListener("orientationchange", refresh);
    window.visualViewport?.addEventListener("resize", refresh);

    return () => {
      window.removeEventListener("resize", refresh);
      window.removeEventListener("orientationchange", refresh);
      window.visualViewport?.removeEventListener("resize", refresh);
    };
  }, [footerAddressMapStatus, footerAddressDetailsPage]);

  useEffect(() => {
    if (loaderCheckoutSkipMapmyindiaEnabled) return;
    if (!footerAddressMapCoords || footerAddressDetailsPage !== 0) return;

    let cancelled = false;
    const { lat, lng } = footerAddressMapCoords;

    const applyReverseGeocode = (result) => {
      const row = Array.isArray(result?.results) ? result.results[0] : result?.result?.[0] ?? result;
      const parsed = parseMapplsReverseGeocodeRow(row);
      if (!parsed) return;
      setFooterAddressMapGeocodePreview(parsed);
    };

    setFooterAddressMapGeocodeStatus("loading");
    checkoutLog("address-map", "reverse geocode started", { lat, lng });
    void (async () => {
      try {
        const qs = new URLSearchParams({
          lat: String(lat),
          lng: String(lng),
        });
        const res = await fetch(`/api/mappls/reverse-geocode?${qs.toString()}`);
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          checkoutError("address-map", "reverse geocode failed", data?.error || res.status, {
            status: res.status,
            mapplsStatus: data?.mapplsStatus,
            source: data?.source,
          });
          setFooterAddressMapGeocodeStatus("error");
          return;
        }
        checkoutLog("address-map", "reverse geocode success", {
          hasResults: Array.isArray(data?.results) ? data.results.length : 0,
        });
        applyReverseGeocode(data);
        setFooterAddressMapGeocodeStatus("ready");
      } catch (error) {
        checkoutError("address-map", "reverse geocode network error", error);
        if (!cancelled) setFooterAddressMapGeocodeStatus("error");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [footerAddressMapCoords, footerAddressDetailsPage, footerAddressMapLocateAttempt]);

  useEffect(() => {
    if (!isCartSheetOpen || cartSheetOpenSource !== "paymentMethod") {
      setPaymentSheetUpiIdDraft("");
    }
  }, [isCartSheetOpen, cartSheetOpenSource]);

  useEffect(() => {
    if (step !== "otp") return;
    setOtpResendTimer(30);
  }, [step]);

  useEffect(() => {
    if (step !== "otp" || otpResendTimer <= 0) return;
    const interval = setInterval(() => {
      setOtpResendTimer((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [step, otpResendTimer]);

  useEffect(() => {
    if (step !== "main") return;
    setMainOfferTimer(154);
    // Recovery carts include a free gift → keep product list expanded (don't flash "View all").
    setMainShowMoreProducts(Boolean(loaderRecovery));
    const confettiDelay = setTimeout(() => {
      setMainOfferConfettiActive(true);
    }, 1200);
    return () => clearTimeout(confettiDelay);
  }, [step, loaderRecovery]);

  useEffect(() => {
    if (step !== "main" || isCartSheetOpen || selectedCheckoutPaymentId) return;
    const cycleMs = 2200;
    const interval = setInterval(() => {
      setFooterPaymentMethodSlideIndex((prev) => (prev + 1) % footerPaymentMethodSliderOptions.length);
    }, cycleMs);
    return () => clearInterval(interval);
  }, [step, isCartSheetOpen, selectedCheckoutPaymentId, footerPaymentMethodSliderOptions.length]);

  useEffect(() => {
    if (step === "main") return;
    setIsJourneyTimelineOpen(false);
    setIsJourneyTimelineClosing(false);
  }, [step]);

  useEffect(() => {
    if (!mainOfferConfettiActive) return;
    const timeout = setTimeout(() => {
      setMainOfferConfettiActive(false);
    }, 5200);
    return () => clearTimeout(timeout);
  }, [mainOfferConfettiActive]);

  useEffect(() => {
    const nextLiked = {};
    const nextImageIdx = {};
    mainAddonItems.forEach((item) => {
      nextLiked[item.addonId] = mainAddonLiked[item.addonId] ?? false;
      nextImageIdx[item.addonId] = 0;
    });
    setMainAddonLiked(nextLiked);
    setMainAddonImageIndex(nextImageIdx);
  }, [step, cartItems]);

  useEffect(() => {
    if (step !== "main") {
      setMainAddonRevealOnce(false);
    }
  }, [step]);

  useEffect(() => {
    return () => {
      if (footerAddressDetailsCloseTimeoutRef.current) {
        clearTimeout(footerAddressDetailsCloseTimeoutRef.current);
      }
      if (footerAddressMapInstanceRef.current?.remove) {
        footerAddressMapInstanceRef.current.remove();
      }
      if (journeyTimelineCloseTimeoutRef.current) {
        clearTimeout(journeyTimelineCloseTimeoutRef.current);
      }
      if (mainWhatsappSavedFlashTimeoutRef.current) {
        clearTimeout(mainWhatsappSavedFlashTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setMainDeliveryTier(defaultDeliveryTierId);
  }, [defaultDeliveryTierId]);

  useEffect(() => {
    if (!checkoutDeliveryOptions.some((option) => option.id === mainDeliveryTier)) {
      setMainDeliveryTier(
        internationalDeliveryOption ? "international" : mainDeliverySpeedOptions[0]?.id || defaultDeliveryTierId,
      );
    }
  }, [checkoutDeliveryOptions, internationalDeliveryOption, mainDeliverySpeedOptions, mainDeliveryTier, defaultDeliveryTierId]);

  useEffect(() => {
    if (step !== "main") {
      setMainWhatsappSavedFlash(false);
      if (mainWhatsappSavedFlashTimeoutRef.current) {
        clearTimeout(mainWhatsappSavedFlashTimeoutRef.current);
        mainWhatsappSavedFlashTimeoutRef.current = null;
      }
    }
  }, [step]);

  useEffect(() => {
    const target = mainAddonSectionRef.current;
    if (!target || step !== "main") return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setMainAddonRevealOnce(true);
          observer.disconnect();
        }
      },
      {
        threshold: 0.12,
        rootMargin: "0px 0px -6% 0px",
      },
    );

    observer.observe(target);

    return () => observer.disconnect();
  }, [step]);

  useEffect(() => {
    if (step !== "main" || mainOfferTimer <= 0) return;
    const interval = setInterval(() => {
      setMainOfferTimer((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [step, mainOfferTimer]);

  useEffect(() => {
    const data = easebuzzPayFetcher.data;
    if (!data) return;
    if (data.error) {
      checkoutError("checkout-modal", "pay API error", data.error, { shop });
      setEasebuzzPayError(data.error);
      return;
    }
    if (data.success && data.txnid) {
      easebuzzTxnIdRef.current = data.txnid;
      checkoutLog("checkout-modal", "pay initiated", {
        txnid: data.txnid,
        shop,
        processor: payProcessorRef.current,
      });
    }
    if (payProcessorRef.current === "razorpay" && data.success && data.checkoutOptions) {
      openRazorpayCheckoutIframe({
        checkoutOptions: data.checkoutOptions,
        onComplete: ({ status, message, data: paymentData }) => {
          checkoutLog("checkout-modal", "razorpay onComplete", { status, message, paymentData });
          if (status === "error") {
            setEasebuzzOrderMessage("");
            setEasebuzzPayError(message || "Could not open payment. Try again.");
            return;
          }
          if (!paymentData) {
            checkoutLog("checkout-modal", "razorpay closed without payment data");
            setEasebuzzOrderMessage("");
            return;
          }
          void handleGatewayPaymentSuccess(paymentData);
        },
        onClose: () => {
          checkoutLog("checkout-modal", "razorpay closed without payment response");
          setEasebuzzOrderMessage("");
        },
      });
      return;
    }
    if (data.success && data.accessKey && data.merchantKey) {
      if (easebuzzSilentPollRef.current) {
        window.clearInterval(easebuzzSilentPollRef.current);
        easebuzzSilentPollRef.current = null;
      }
      openEasebuzzCheckoutIframe({
        accessKey: data.accessKey,
        merchantKey: data.merchantKey,
        environment: data.environment,
        onComplete: ({ status, message, data: paymentData }) => {
          checkoutLog("checkout-modal", "easebuzz onComplete", { status, message, paymentData });
          if (status === "error") {
            setEasebuzzOrderMessage("");
            setEasebuzzPayError(message || "Could not open payment. Try again.");
            return;
          }
          // Even with empty payload, ask the server — retrieve API is source of truth (5 OR 6).
          void handleGatewayPaymentSuccess(paymentData || null);
        },
        onClose: () => {
          checkoutLog("checkout-modal", "easebuzz closed without payment response");
          setEasebuzzOrderMessage("");
        },
      });
      // Silent client fallback: keep hitting /complete without needing SDK success payload.
      // Server orphan reconcile also runs; this covers the case where the tab stays open.
      let silentTicks = 0;
      easebuzzSilentPollRef.current = window.setInterval(() => {
        silentTicks += 1;
        if (silentTicks > 20) {
          window.clearInterval(easebuzzSilentPollRef.current);
          easebuzzSilentPollRef.current = null;
          return;
        }
        void handleGatewayPaymentSuccess(null, { silent: true });
      }, 12_000);
    }
  }, [easebuzzPayFetcher.data]);

  // Return-URL path (6): Easebuzz may postMessage when surl loads — accept without SDK onResponse (5).
  useEffect(() => {
    const onMessage = (event) => {
      const data = event?.data;
      if (!data || data.type !== "easebuzz-payment-complete") return;
      if (data.status !== "success") return;
      if (data.txnid && !easebuzzTxnIdRef.current) {
        easebuzzTxnIdRef.current = String(data.txnid);
      }
      if (data.statusPageUrl) {
        if (easebuzzSilentPollRef.current) {
          window.clearInterval(easebuzzSilentPollRef.current);
          easebuzzSilentPollRef.current = null;
        }
        setEasebuzzRedirectOverlay(true);
        setEasebuzzOrderMessage(
          data.orderName ? `Order ${data.orderName} confirmed. Redirecting…` : "Order confirmed. Redirecting…",
        );
        setEasebuzzPayError("");
        redirectAfterPurchaseTracking(data.statusPageUrl);
        return;
      }
      void handleGatewayPaymentSuccess(null, { silent: false });
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      if (easebuzzSilentPollRef.current) {
        window.clearInterval(easebuzzSilentPollRef.current);
        easebuzzSilentPollRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!loaderCheckoutSession) return;
    if (loaderSessionHydratedIdRef.current === loaderCheckoutSession.id) return;

    const incomingFingerprint =
      String(cartFingerprint || "").trim() || computeCartFingerprint(cartItems);
    const storedFingerprint = String(loaderCheckoutSession.shopifyCartFingerprint || "").trim();
    const fingerprintMatch =
      Boolean(incomingFingerprint) &&
      Boolean(storedFingerprint) &&
      storedFingerprint === incomingFingerprint;
    const linesMatch = sessionLinesMatchCartItems(loaderCheckoutSession.lineItems, cartItems);

    if (fingerprintMatch || linesMatch || !incomingFingerprint) {
      loaderSessionHydratedIdRef.current = loaderCheckoutSession.id;
      hydrateCheckoutSession(loaderCheckoutSession);
      checkoutSessionInitRef.current = true;
    }
  }, [loaderCheckoutSession, hydrateCheckoutSession, cartFingerprint, cartItems]);

  useEffect(() => {
    if (!shop || checkoutSessionInitRef.current || cartItems.length === 0) return;
    checkoutSessionInitRef.current = true;

    void (async () => {
      try {
        const storageKey = checkoutSessionStorageKey(shop);
        const incomingFingerprint =
          String(cartFingerprint || "").trim() ||
          computeCartFingerprint(cartSheetItemsRef.current);

        const clearStoredSession = () => {
          try {
            sessionStorage.removeItem(storageKey);
            localStorage.removeItem(storageKey);
          } catch {
            // ignore
          }
        };

        const storedId =
          sessionStorage.getItem(storageKey) || localStorage.getItem(storageKey);
        if (storedId) {
          try {
            const existing = await fetchCheckoutSessionApi(storedId);
            const storedFingerprint = String(existing?.shopifyCartFingerprint || "").trim();
            const linesMatch = sessionLinesMatchCartItems(existing?.lineItems, cartItems);
            const fingerprintMatch =
              Boolean(incomingFingerprint) &&
              Boolean(storedFingerprint) &&
              storedFingerprint === incomingFingerprint;

            if (
              existing?.status === "active" &&
              (fingerprintMatch || linesMatch)
            ) {
              hydrateCheckoutSession(existing);
              return;
            }

            clearStoredSession();
          } catch {
            clearStoredSession();
          }
        }

        const session = await createCheckoutSessionApi({
          shop,
          currency: cartCurrency,
          browserToken: getOrCreateCheckoutBrowserToken(),
          shopifyCartFingerprint: incomingFingerprint || undefined,
          items: cartSheetItemsRef.current.map((item) => ({
            variantId: normalizeCartVariantId(item.id),
            quantity: item.defaultQuantity,
            title: item.title,
            variantTitle: item.variant,
            imageUrl: item.image,
            unitPriceMinor: Math.round(item.unitPrice),
          })),
        });

        hydrateCheckoutSession(session);
        checkoutLog("checkout-modal", "checkout session ready", { sessionId: session.id, shop });
      } catch (error) {
        checkoutError("checkout-modal", "checkout session init failed", error, { shop });
        checkoutSessionInitRef.current = false;
      }
    })();
  }, [shop, cartCurrency, cartFingerprint, cartItems, hydrateCheckoutSession]);

  // Indian states list
  const indianStates = INDIAN_STATE_OPTIONS;

  // Handle pincode change and autofill
  const handlePincodeChange = async (pincode) => {
    const cleanPincode = pincode.replace(/\D/g, "").slice(0, 6);
    setAddress({ ...address, zip: cleanPincode });
    setPincodeError("");

    if (cleanPincode.length === 6) {
      // Validate and autofill city/state based on pincode
      try {
        if (/^\d{6}$/.test(cleanPincode)) {
          // Call API to lookup pincode
          const response = await fetch(`/api/pincode/${cleanPincode}`);
          const data = await response.json();
          
          if (response.ok && data.city && data.state) {
            // Autofill city, state, and officeName (if available) to address2
            setAddress({
              ...address,
              zip: cleanPincode,
              city: data.city,
              state: data.state,
              address2: data.officeName || address.address2, // Autofill officeName to address2, keep existing if no officeName
            });
            setPincodeError("");
          } else {
            // Pincode not found or invalid
            setPincodeError(data.error || "Pincode not found");
          }
        } else {
          setPincodeError("Invalid pincode format");
        }
      } catch (error) {
        console.error("Error fetching pincode data:", error);
        setPincodeError("Unable to verify pincode");
      }
    }
  };

  // Check if all required address fields are filled
  const isAddressFormValid = address.firstName.trim() !== "" && 
                             address.lastName.trim() !== "" && 
                             address.address1.trim() !== "" && 
                             address.city.trim() !== "" && 
                             address.state.trim() !== "" && 
                             address.zip.trim() !== "";
  
  const addressFetcher = useFetcher();
  const checkoutFetcher = useFetcher();
  const otpSendFetcher = useFetcher();
  const otpVerifyFetcher = useFetcher();

  // Handle phone input (national number for the selected country code)
  const handlePhoneChange = (e) => {
    // Autofill / paste often brings +91, 91 or a leading 0 ("09876543210").
    // Normalize to the national number for the selected country instead of truncating it.
    setPhone(normalizeNationalInput(dialCode, e.target.value));
  };

  const handlePhoneCountryChange = (iso) => {
    const next = countryByIso(iso);
    if (!next) return;
    setPhoneCountryIso(next.iso);
    setPhone((prev) => normalizeNationalInput(next.dial, prev));
  };

  // Handle OTP input change for individual boxes
  const handleOtpChange = (index, value) => {
    const newOtp = [...otp];
    // Only allow single digit
    if (value.length <= 1 && /^\d*$/.test(value)) {
      newOtp[index] = value;
      setOtp(newOtp);
      
      // Auto-focus next box if value entered
      if (value && index < OTP_DIGITS - 1) {
        const nextInput = document.getElementById(`otp-input-${index + 1}`);
        if (nextInput) nextInput.focus();
      }
    }
  };

  // Handle OTP key events (backspace, paste, etc.)
  const handleOtpKeyDown = (index, e) => {
    if (e.key === "Backspace" && !otp[index] && index > 0) {
      const prevInput = document.getElementById(`otp-input-${index - 1}`);
      if (prevInput) prevInput.focus();
    }
    
    // Handle paste
    if (e.key === "v" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      navigator.clipboard.readText().then(text => {
        const digits = text.replace(/\D/g, "").slice(0, OTP_DIGITS).split("");
        const newOtp = [...otp];
        digits.forEach((digit, i) => {
          if (index + i < OTP_DIGITS) {
            newOtp[index + i] = digit;
          }
        });
        setOtp(newOtp);
        // Focus last filled box
        const lastIndex = Math.min(index + digits.length - 1, OTP_DIGITS - 1);
        const lastInput = document.getElementById(`otp-input-${lastIndex}`);
        if (lastInput) lastInput.focus();
      });
    }
  };


  // Animate loading dots
  useEffect(() => {
    if (
      isTransitioning ||
      addressFetcher.state === "submitting" ||
      checkoutFetcher.state === "submitting" ||
      otpSendFetcher.state === "submitting" ||
      otpVerifyFetcher.state === "submitting"
    ) {
      const interval = setInterval(() => {
        setLoadingDots(prev => {
          if (prev === ".") return "..";
          if (prev === "..") return "...";
          return ".";
        });
      }, 500);
      return () => clearInterval(interval);
    }
  }, [isTransitioning, addressFetcher.state, checkoutFetcher.state, otpSendFetcher.state, otpVerifyFetcher.state]);

  const submitOtpSend = () => {
    if (!phoneValid) return;
    clearCheckoutLogin(shop);
    autoOpenedZeroAddressSheetRef.current = false;
    syncedDbAddressSelectionRef.current = false;
    setCheckoutPhoneVerified(false);
    setAddressesFetchDone(false);
    setSavedCustomerAddresses([]);
    const formData = new FormData();
    formData.append("phone", loginPhoneE164);
    otpSendFetcher.submit(formData, { method: "POST", action: "/api/otp/send" });
  };

  // Handle OTP verification via 2Factor SMS (server-side)
  const handleOtpSubmit = (e) => {
    e.preventDefault();
    if (otpVerifyFetcher.state === "submitting") return;
    if (!otp.every((digit) => digit !== "") || !otpVerificationId) return;
    const formData = new FormData();
    formData.append("verificationId", otpVerificationId);
    formData.append("otp", otp.join(""));
    otpVerifyFetcher.submit(formData, { method: "POST", action: "/api/otp/verify" });
  };

  useEffect(() => {
    if (otpSendFetcher.state !== "idle" || !otpSendFetcher.data) return;
    if (otpSendFetcher.data?.success && otpSendFetcher.data?.verificationId) {
      setOtpVerificationId(otpSendFetcher.data.verificationId);
      setOtp(emptyOtpDigits());
      setOtpError("");
      setOtpInfo(
        checkoutSkipOtpService
          ? "Dev mode: no SMS sent. Enter any 6-digit code."
          : "SMS sent. Enter the code.",
      );
      setOtpResendTimer(30);
      goToStep(loaderCheckoutSkipOtpEnabled ? "main" : "otp");
      return;
    }
    if (otpSendFetcher.data?.error) {
      setOtpError(otpSendFetcher.data.error);
      setOtpInfo("");
    }
  }, [otpSendFetcher.state, otpSendFetcher.data, checkoutSkipOtpService]);

  useEffect(() => {
    if (otpVerifyFetcher.state !== "idle" || !otpVerifyFetcher.data) return;
    if (otpVerifyFetcher.data?.success) {
      completeCheckoutLogin();
      return;
    }
    if (otpVerifyFetcher.data?.error) {
      setOtpError(otpVerifyFetcher.data.error);
    }
  }, [otpVerifyFetcher.state, otpVerifyFetcher.data, completeCheckoutLogin]);

  useEffect(() => {
    if (!mainDeliveryPrefsSaveAll || !checkoutPhoneVerified || deliveryPrefsHydratingRef.current) {
      return undefined;
    }
    if (deliveryPrefsPersistTimeoutRef.current) {
      clearTimeout(deliveryPrefsPersistTimeoutRef.current);
    }
    deliveryPrefsPersistTimeoutRef.current = setTimeout(() => {
      void persistCustomerDeliveryPreferences();
    }, 450);
    return () => {
      if (deliveryPrefsPersistTimeoutRef.current) {
        clearTimeout(deliveryPrefsPersistTimeoutRef.current);
      }
    };
  }, [
    mainDeliveryPrefsSaveAll,
    mainDeliveryPrefs,
    mainCustomNote,
    mainAlternativeNumber,
    checkoutPhoneVerified,
    persistCustomerDeliveryPreferences,
  ]);

  useEffect(() => {
    if (step !== "otp" || typeof window === "undefined" || !("OTPCredential" in window)) {
      return undefined;
    }
    const ac = new AbortController();
    navigator.credentials
      .get({
        otp: { transport: ["sms"] },
        signal: ac.signal,
      })
      .then((credential) => {
        const incoming = String(credential?.code || "").replace(/\D/g, "");
        if (incoming.length < 4 || incoming.length > OTP_DIGITS) return;
        const cells = [...incoming.split(""), ...Array(OTP_DIGITS).fill("")].slice(0, OTP_DIGITS);
        setOtp(cells);
      })
      .catch(() => {});
    return () => ac.abort();
  }, [step, otpVerificationId]);

  // Handle address submission
  const handleAddressSubmit = async (e) => {
    e.preventDefault();
    
    const formData = new FormData();
    formData.append("phone", loginPhoneE164);
    formData.append("firstName", address.firstName);
    formData.append("lastName", address.lastName);
    formData.append("address1", address.address1);
    formData.append("address2", address.address2 || "");
    formData.append("city", address.city);
    formData.append("state", address.state);
    formData.append("zip", address.zip);
    
    addressFetcher.submit(formData, {
      method: "POST",
      action: "/api/checkout/address",
    });
  };

  // When address is saved, create checkout
  if (addressFetcher.data?.sessionId && !checkoutFetcher.data && checkoutFetcher.state === "idle") {
    const formData = new FormData();
    formData.append("sessionId", addressFetcher.data.sessionId);
    formData.append("shop", shop);
    
    checkoutFetcher.submit(formData, {
      method: "POST",
      action: "/api/checkout/create",
    });
  }

  // Redirect to Shopify checkout when ready
  if (checkoutFetcher.data?.checkoutUrl) {
    window.parent.postMessage(
      {
        type: "acme-redirect-checkout",
        checkoutUrl: checkoutFetcher.data.checkoutUrl,
      },
      "*"
    );
  }
  const isPrimaryStep = step === "phone" || step === "otp" || step === "main";
  /** Must be a fixed length when closed so height can animate to 76% (auto → % does not interpolate). */
  const mainCheckoutFooterCollapsedHeightPx = 122;
  const mainFooterCodConfirmExtraPx = codConfirmActive ? 28 : 0;
  const MAIN_PAGE_BACKGROUND = "var(--ck-bg-canvas)";
  const footerSheetHeight = isCartSheetOpen
    ? "76%"
    : step === "phone" || step === "otp"
      ? "134px"
      : step === "main"
        ? `${mainCheckoutFooterCollapsedHeightPx + mainFooterCodConfirmExtraPx}px`
        : "auto";
  /**
   * Main checkout drawer chrome (sticky header area + MAIN_PAGE_BACKGROUND footer tint).
   * `standard` — order-summary tier pill; `coupons` — coupons UI;
   * `footerAddress` and `paymentMethod` — same delivery picker shell for now, opened from footer controls.
   */
  const cartSheetMainStickyDeliveryHeader =
    step === "main" &&
    isCartSheetOpen &&
    (cartSheetOpenSource === "standard" ||
      cartSheetOpenSource === "coupons" ||
      cartSheetOpenSource === "footerAddress" ||
      cartSheetOpenSource === "paymentMethod");

  const cartSheetMotionTransition =
    "transform 280ms cubic-bezier(0.32, 0.72, 0, 1), height 340ms ease, border-radius 340ms ease, padding 340ms ease, box-shadow 340ms ease, background 340ms ease";
  const cartSheetDragDismissSnapTransition =
    "transform 400ms cubic-bezier(0.34, 1.14, 0.42, 1)";
  const cartSheetBackdropFadeRangePx = 520;
  const cartSheetBackdropTintAlpha =
    isPrimaryStep && isCartSheetOpen
      ? Math.max(0, 0.32 * (1 - Math.min(cartSheetPullPx / cartSheetBackdropFadeRangePx, 1)))
      : 0;

  function handleCartSheetFooterPointerDownCapture(e) {
    if (!isPrimaryStep || !isCartSheetOpen) return;
    if (cartSheetPointerSessionRef.current) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const target = e.target;
    if (typeof target.closest === "function") {
      if (target.closest("button, a, input, textarea, select")) return;
      // Map pan/zoom must not trigger cart-sheet pull-to-dismiss.
      if (target.closest("[data-checkout-map-zone]")) return;
      // Full-screen address details overlay handles its own scroll/map gestures.
      if (
        isFooterAddressDetailsOpen &&
        !isFooterAddressDetailsClosing &&
        target.closest("[data-footer-address-details-panel]")
      ) {
        return;
      }
    }

    const scrollEl = cartSheetScrollRef.current;
    const footerEl = cartSheetFooterRef.current;
    const fromScroller = !!(scrollEl && scrollEl.contains(target));

    const session = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startX: e.clientX,
      dragging: false,
      fromScroller,
      footerEl,
      velocityY: 0,
      lastMoveY: e.clientY,
      lastMoveT: typeof performance !== "undefined" ? performance.now() : Date.now(),
    };
    cartSheetPointerSessionRef.current = session;

    function detachListeners() {
      window.removeEventListener("pointermove", onMove, listenerOpts);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      cartSheetPointerSessionRef.current = null;
    }

    const listenerOpts = { passive: false };

    function onMove(ev) {
      const sess = cartSheetPointerSessionRef.current;
      if (!sess || ev.pointerId !== sess.pointerId) return;

      const dy = ev.clientY - sess.startY;
      const dx = ev.clientX - sess.startX;

      if (!sess.dragging) {
        if (sess.fromScroller) {
          const st = scrollEl?.scrollTop ?? 0;
          if (st > 0) return;
        }
        if (Math.abs(dy) < 12 || dy <= 0) return;
        if (Math.abs(dy) < Math.abs(dx)) return;

        sess.dragging = true;
        try {
          sess.footerEl?.setPointerCapture?.(ev.pointerId);
        } catch (_err) {
          /* ignore */
        }
        setCartSheetPointerDragging(true);
      }

      if (!sess.dragging) return;
      ev.preventDefault();

      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      const dt = Math.max(12, now - sess.lastMoveT);
      sess.velocityY = (ev.clientY - sess.lastMoveY) / dt;
      sess.lastMoveY = ev.clientY;
      sess.lastMoveT = now;

      const fingerPull = Math.max(0, ev.clientY - sess.startY);
      const pull = rubberBandCartSheetPull(fingerPull);
      cartSheetPullPxRef.current = pull;
      setCartSheetPullPx(pull);
    }

    function onEnd(ev) {
      const sess = cartSheetPointerSessionRef.current;
      if (!sess || ev.pointerId !== sess.pointerId) return;

      detachListeners();

      try {
        sess.footerEl?.releasePointerCapture?.(ev.pointerId);
      } catch (_err) {
        /* ignore */
      }

      if (!sess.dragging) {
        setCartSheetPointerDragging(false);
        return;
      }

      const pull = cartSheetPullPxRef.current;
      const sheetEl = cartSheetFooterRef.current;
      const sh = sheetEl?.getBoundingClientRect?.()?.height ?? 460;
      const threshold = Math.max(104, Math.min(188, sh * 0.2));

      setCartSheetPointerDragging(false);

      const flickDismiss = sess.velocityY > 0.55 && pull > 42;

      if (pull > threshold || flickDismiss) {
        const settle = sh + 32;
        setCartSheetPullPx(settle);
        cartSheetPullPxRef.current = settle;
        window.setTimeout(() => {
          setCartSheetSuppressFooterTransition(true);
          setIsCartSheetOpen(false);
          setCartSheetPullPx(0);
          cartSheetPullPxRef.current = 0;
          setCartSheetDragCollapsedReveal("primed");
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              setCartSheetSuppressFooterTransition(false);
              setCartSheetDragCollapsedReveal("snap");
              window.setTimeout(() => setCartSheetDragCollapsedReveal(null), 420);
            });
          });
        }, 280);
      } else {
        setCartSheetPullPx(0);
        cartSheetPullPxRef.current = 0;
      }
    }

    window.addEventListener("pointermove", onMove, listenerOpts);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  }

  const bgLastPhoneKey = `bg-last-phone:${shop || ""}`;
  const [bgLastPhone, setBgLastPhone] = useState(null);
  const [bgPhoneFocused, setBgPhoneFocused] = useState(false);
  const [bgUpiOpen, setBgUpiOpen] = useState(true);
  const [bgPrefsOpen, setBgPrefsOpen] = useState(false);
  const [bgCouponDraft, setBgCouponDraft] = useState("");
  const [bgBanner, setBgBanner] = useState({ cur: 0, prev: -1, tick: 0 });
  useEffect(() => {
    const id = setInterval(
      () => setBgBanner((b) => ({ cur: (b.cur + 1) % BG_BANNER_LINES.length, prev: b.cur, tick: b.tick + 1 })),
      4000,
    );
    return () => clearInterval(id);
  }, []);
  const bgAutoSubmittedPhoneRef = useRef("");
  const bgOtpSubmittedRef = useRef("");
  const bgPendingPayRef = useRef("");
  const bgAddressSaveWasSubmittingRef = useRef(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(bgLastPhoneKey);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed?.phone) setBgLastPhone(parsed);
    } catch {
      // ignore
    }
  }, [bgLastPhoneKey]);

  const bgSubmitPhone = () => {
    if (!phoneValid) return;
    try {
      localStorage.setItem(bgLastPhoneKey, JSON.stringify({ iso: phoneCountryIso, dial: dialCode, phone }));
    } catch {
      // ignore
    }
    setOtpError("");
    setOtpInfo("");
    if (loaderCheckoutSkipOtpEnabled) {
      completeCheckoutLogin();
      return;
    }
    if (otpSendFetcher.state === "submitting") return;
    submitOtpSend();
  };

  useEffect(() => {
    if (step !== "phone" || isInternationalPhone || !phoneValid || phone.length !== 10) return;
    if (bgAutoSubmittedPhoneRef.current === phone) return;
    bgAutoSubmittedPhoneRef.current = phone;
    bgSubmitPhone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, phone, phoneValid, isInternationalPhone]);

  useEffect(() => {
    if (step !== "otp" || !otp.every((digit) => digit !== "")) return;
    const code = otp.join("");
    if (bgOtpSubmittedRef.current === code) return;
    bgOtpSubmittedRef.current = code;
    handleOtpSubmit({ preventDefault() {} });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, otp]);

  useEffect(() => {
    if (step === "otp") bgOtpSubmittedRef.current = "";
  }, [step, otpVerificationId]);

  const bgSignOut = (keepPhone) => {
    clearCheckoutLogin(shop);
    setCheckoutPhoneVerified(false);
    setAddressesFetchDone(false);
    setSavedCustomerAddresses([]);
    setFooterAddressSelectedId("");
    setIsCartSheetOpen(false);
    bgAutoSubmittedPhoneRef.current = keepPhone ? phone : "";
    if (!keepPhone) setPhone("");
    goToStep("phone");
  };

  const bgOpenSheet = (source) => {
    setCartSheetOpenSource(source);
    setIsCartSheetOpen(true);
  };
  const bgCloseSheet = () => setIsCartSheetOpen(false);

  const bgOpenAddress = () => {
    setFooterAddressSaveError("");
    bgOpenSheet("footerAddress");
    if (footerAddressSheetSavedAddresses.length === 0) openFooterAddressDetailsPanel();
  };

  useEffect(() => {
    if (footerAddressSaveSubmitting) {
      bgAddressSaveWasSubmittingRef.current = true;
      return;
    }
    if (!bgAddressSaveWasSubmittingRef.current) return;
    bgAddressSaveWasSubmittingRef.current = false;
    if (!footerAddressSaveError && cartSheetOpenSource === "footerAddress") setIsCartSheetOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [footerAddressSaveSubmitting]);

  const bgBusy =
    isEasebuzzPayLoading || codOrderSubmitting || codConfirmActive || easebuzzRedirectOverlay;

  const bgPay = (methodId) => {
    if (bgBusy) return;
    setEasebuzzPayError("");
    if (!selectedFooterAddress?.id) {
      setEasebuzzPayError("Add a delivery address to continue.");
      bgOpenAddress();
      return;
    }
    if (selectedCheckoutPaymentId === methodId) {
      handleConfirmOrderClick();
      return;
    }
    bgPendingPayRef.current = methodId;
    selectCheckoutPaymentMethod(methodId);
  };

  useEffect(() => {
    if (!bgPendingPayRef.current || bgPendingPayRef.current !== selectedCheckoutPaymentId) return;
    bgPendingPayRef.current = "";
    handleConfirmOrderClick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCheckoutPaymentId]);

  const bgAppliedCoupon = checkoutSession?.coupons?.[0] || null;
  const bgAppliedCouponCount = checkoutSession?.coupons?.length || 0;
  useEffect(() => {
    if (bgAppliedCouponCount > 0) setBgCouponDraft("");
  }, [bgAppliedCouponCount]);

  const bgStateLabel = (code) =>
    INDIAN_STATE_OPTIONS.find((o) => o.value === code)?.label || String(code || "");
  const bgAddressLine = (addr) =>
    [addr.houseFlatNo, addr.landmark, addr.locality, addr.city, bgStateLabel(addr.state), addr.pincode]
      .map((part) => String(part || "").trim())
      .filter(Boolean)
      .join(", ");
  const bgDeliveryDate = (addDays) => {
    const d = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
    d.setDate(d.getDate() + Math.max(0, Math.round(Number(addDays) || 0)));
    return d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
  };
  const bgFormatPhone = (digits) => {
    const d = String(digits || "").replace(/\D/g, "");
    if (dialCode === DEFAULT_DIAL_CODE && d.length === 10) return `+91 ${d.slice(0, 5)} ${d.slice(5)}`;
    return `+${dialCode} ${d}`;
  };

  const bgItemCount =
    effectiveCartItemCount ||
    mainSummaryItems.reduce((sum, item) => sum + (getCartLineQuantity(item) || 0), 0);
  const bgSummaryStrikeMinor = orderSummarySubtotal + deliveryShippingMinor;
  const bgPrepaidSaveMinor = prepaidOnlineDiscountMinor;
  const bgPartialCodOption = getCheckoutPaymentOption("pm-partial-cod");
  const bgMethodMeta = {
    "pm-cards": { label: "Credit/Debit Card", icon: "card", order: 1 },
    "pm-netbanking": { label: "Net Banking", icon: "bank", order: 2 },
    "pm-wallet": { label: "Wallets", icon: "wallet", order: 3 },
    "pm-bnpl": { label: "Pay Later", icon: "paylater", order: 4 },
    "pm-emi": { label: "Pay with EMI", icon: "paylater", order: 5 },
    "pm-international": { label: "International Cards", icon: "globe", order: 6 },
  };
  const bgPrepaidRows = paymentSheetPrepaidMethods
    .map((method) => ({
      id: method.id,
      label: bgMethodMeta[method.id]?.label || method.label,
      icon: bgMethodMeta[method.id]?.icon || "card",
      order: bgMethodMeta[method.id]?.order ?? 99,
    }))
    .sort((a, b) => a.order - b.order);
  const bgUpiApps = [
    { id: "uq-gpay", label: "Google Pay", iconSrc: "/google-pay-icon.webp" },
    { id: "uq-paytm", label: "Paytm", iconSrc: "/Paytm_logo.png" },
    { id: "uq-phonepe", label: "PhonePe", iconSrc: "/3e8b77fb-3995-4701-bb49-a72b7f2746e1-cover.png" },
    { id: "uq-bhim", label: "BHIM", iconSrc: "/bhim-app-icon.png" },
    { id: "uq-bharatpe", label: "Others", iconSrc: "/1280px-UPI-Logo-vector.svg.png", more: true },
  ];
  const bgTermsUrl = shop ? `https://${shop}/policies/terms-of-service` : "#";
  const bgPrivacyUrl = shop ? `https://${shop}/policies/privacy-policy` : "#";
  const bgRef = String(checkoutSessionId || "").replace(/[^a-z0-9]/gi, "").slice(-8).toLowerCase();
  const bgLoggedInName =
    String(selectedFooterAddress?.fullName || "").trim().split(/\s+/)[0] || "you";
  const bgSheet = isCartSheetOpen ? cartSheetOpenSource : null;
  const bgAddressFormOpen = bgSheet === "footerAddress" && isFooterAddressDetailsOpen;

  const bgBack = () => {
    if (isCartSheetOpen) {
      if (bgAddressFormOpen) handleFooterAddressDetailsHeaderBack();
      else bgCloseSheet();
      return;
    }
    if (step === "otp") {
      goToStep("phone");
      return;
    }
    if (step === "main") {
      bgSignOut(true);
      return;
    }
    window.parent.postMessage({ type: "acme-close-modal" }, "*");
  };

  const bgDivider = <div style={{ borderTop: "1px dashed #d1d5db", margin: "0" }} />;

  const bgOrderSummaryCard = (
    <Card
      role="button"
      tabIndex={0}
      onClick={() => bgOpenSheet("standard")}
      style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer", padding: "14px 16px" }}
    >
      <span style={{ fontSize: "15px", fontWeight: 600, color: BG.text }}>Order summary</span>
      <span style={{ fontSize: "13px", color: BG.muted }}>
        ({bgItemCount || 1} {bgItemCount === 1 || !bgItemCount ? "Item" : "Items"})
      </span>
      <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: "4px" }}>
        <PriceStack strikeMinor={bgSummaryStrikeMinor} priceMinor={checkoutPrepaidOrderTotalMinor} />
        <Icon name="chevron-right" size={18} color={BG.muted} />
      </span>
    </Card>
  );

  const bgCouponCard = loaderCouponsEnabled ? (
    <Card style={{ padding: "14px 16px" }}>
      {bgAppliedCoupon ? (
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <OfferBadge size={22} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: "13px", fontWeight: 600, color: BG.text }}>
              {String(bgAppliedCoupon.code || "").toUpperCase()} applied
            </div>
            {checkoutCouponSavedMinor > 0 ? (
              <div style={{ fontSize: "12px", color: BG.green }}>You saved {formatRupees(checkoutCouponSavedMinor)}</div>
            ) : null}
          </div>
          <button
            type="button"
            disabled={Boolean(couponBusyCode)}
            onClick={() => void updateStoreCoupon("removeCoupon", bgAppliedCoupon.code)}
            style={{ border: "none", background: "none", color: BG.red, fontSize: "13px", fontWeight: 500, cursor: "pointer", padding: 0 }}
          >
            Remove
          </button>
        </div>
      ) : (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void updateStoreCoupon("applyCoupon", bgCouponDraft, "__typed");
            }}
            style={{ display: "flex", alignItems: "center", gap: "12px" }}
          >
            <label
              style={{
                flex: 1,
                display: "flex",
                alignItems: "center",
                gap: "10px",
                border: "1px solid #cbd5e1",
                borderRadius: "10px",
                padding: "0 12px",
                height: "40px",
                background: "#fff",
              }}
            >
              <OfferBadge size={22} />
              <input
                value={bgCouponDraft}
                onChange={(e) => setBgCouponDraft(e.target.value.toUpperCase())}
                placeholder="Enter coupon code"
                autoCapitalize="characters"
                style={{ flex: 1, minWidth: 0, border: "none", outline: "none", fontSize: "16px", color: BG.text, background: "transparent", fontFamily: "inherit" }}
              />
            </label>
            <button
              type="submit"
              disabled={!bgCouponDraft.trim() || Boolean(couponBusyCode)}
              style={{
                border: "none",
                background: "none",
                color: BG.blue,
                fontSize: "15px",
                fontWeight: 500,
                cursor: "pointer",
                padding: 0,
                opacity: bgCouponDraft.trim() ? 1 : 0.85,
              }}
            >
              {couponBusyCode ? "…" : "Apply"}
            </button>
          </form>
          {couponErrorByCode.__typed ? (
            <p style={{ margin: "8px 2px 0", fontSize: "12px", color: BG.red }}>{couponErrorByCode.__typed}</p>
          ) : null}
          {couponSheetDisplayCoupons.length > 0 ? (
            <button
              type="button"
              onClick={() => bgOpenSheet("coupons")}
              style={{ border: "none", background: "none", color: BG.blue, fontSize: "13px", fontWeight: 500, padding: "10px 2px 0", cursor: "pointer" }}
            >
              View available coupons
            </button>
          ) : null}
        </>
      )}
      {loaderRecovery && loaderRecoveryDiscountCode && checkoutCouponSavedMinor > 0 && !bgAppliedCoupon ? (
        <p style={{ margin: "8px 2px 0", fontSize: "12px", color: BG.green }}>
          {recoveryDiscountLabel} applied · {recoveryOfferExpired ? "Offer expired" : `Ends in ${recoveryOfferCountdown}`}
        </p>
      ) : null}
    </Card>
  ) : null;

  const bgFooterLinks = (
    <div style={{ display: "flex", alignItems: "center", gap: "8px", padding: "4px 20px 16px", fontSize: "11px", color: "#374151" }}>
      <a href={bgTermsUrl} target="_blank" rel="noreferrer" style={{ color: "inherit", textDecoration: "none" }}>T&amp;C</a>
      <span style={{ color: "#9ca3af" }}>|</span>
      <a href={bgPrivacyUrl} target="_blank" rel="noreferrer" style={{ color: "inherit", textDecoration: "none" }}>Privacy Policy</a>
      {bgRef ? (
        <>
          <span style={{ color: "#9ca3af" }}>|</span>
          <span>{bgRef}</span>
        </>
      ) : null}
    </div>
  );

  const bgPayRow = ({ key, icon, label, sub, strikeMinor, priceMinor, savePill, feePill, onClick }) => (
    <div key={key}>
      {bgDivider}
      <button
        type="button"
        onClick={onClick}
        disabled={bgBusy}
        style={{
          width: "100%",
          display: "flex",
          alignItems: "flex-start",
          gap: "12px",
          padding: "16px 0",
          border: "none",
          background: "none",
          textAlign: "left",
          cursor: bgBusy ? "default" : "pointer",
          fontFamily: "inherit",
        }}
      >
        <IconTile name={icon} />
        <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "6px" }}>
          <span style={{ fontSize: "14px", fontWeight: 600, color: BG.text, lineHeight: 1.3 }}>{label}</span>
          {sub ? <span style={{ fontSize: "13px", color: "#374151" }}>{sub}</span> : null}
          {savePill ? <SavePill style={{ alignSelf: "flex-start" }}>{savePill}</SavePill> : null}
          {feePill ? (
            <span style={{ alignSelf: "flex-start", background: "#fde8d7", color: "#e07a2f", fontSize: "11.5px", fontWeight: 500, lineHeight: 1.3, padding: "3px 8px", borderRadius: "6px" }}>
              {feePill}
            </span>
          ) : null}
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", paddingTop: "2px" }}>
          <PriceStack strikeMinor={strikeMinor} priceMinor={priceMinor} />
          <Icon name="chevron-right" size={18} color={BG.muted} />
        </span>
      </button>
    </div>
  );

  return (
    <>
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      <link rel="preconnect" href="https://cdn.shopify.com" crossOrigin="anonymous" />
      <link
        href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap"
        rel="stylesheet"
      />
      <style>{`
        html, body { margin: 0; padding: 0; width: 100%; height: 100%; min-height: 100dvh; overflow: hidden; }
        .bg-checkout * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
        .bg-checkout input::placeholder, .bg-checkout textarea::placeholder { color: #9ca3af; }
        .bg-checkout button:disabled { cursor: default; }
        @keyframes bgSpin { to { transform: rotate(360deg); } }
        @keyframes bgFadeUp { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
        @keyframes bgSlideIn { from { transform: translateX(100%); } to { transform: none; } }
        @keyframes bgBannerIn { from { opacity: 0; transform: translateX(-28px); } to { opacity: 1; transform: none; } }
        @keyframes bgBannerOut { from { opacity: 1; transform: none; } to { opacity: 0; transform: translateX(28px); } }
        @keyframes footerAddressSkeletonPulse { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
      `}</style>
      <div
        className="bg-checkout"
        style={{
          height: "100dvh",
          width: "100%",
          background: BG.canvas,
          fontFamily: "'Poppins', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif",
          color: BG.text,
          display: "flex",
          justifyContent: "center",
          overflow: "hidden",
          ...checkoutThemeCssVars,
        }}
      >
        <div
          style={{
            width: "100%",
            maxWidth: "600px",
            height: "100%",
            display: "flex",
            flexDirection: "column",
            position: "relative",
            background: BG.canvas,
            overflow: "hidden",
          }}
        >
          {/* Header */}
          <header
            style={{
              position: "relative",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              height: "46px",
              background: "#fff",
              flexShrink: 0,
            }}
          >
            <button
              type="button"
              aria-label="Back"
              onClick={bgBack}
              style={{ position: "absolute", left: "8px", top: "50%", transform: "translateY(-50%)", width: "40px", height: "40px", border: "none", background: "none", color: "#4b5563", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
            >
              <Icon name="back" size={22} />
            </button>
            <img
              src="/brand-logo.svg"
              alt="Store logo"
              style={{ height: "34px", width: "auto", maxWidth: "50%", objectFit: "contain" }}
            />
          </header>
          <div
            style={{
              position: "relative",
              flexShrink: 0,
              height: "34px",
              background: "#000",
              color: "#fff",
              fontSize: "min(13px, 2.85vw)",
              fontWeight: 500,
              overflow: "hidden",
            }}
          >
            {[
              bgBanner.prev >= 0 ? { idx: bgBanner.prev, key: `out-${bgBanner.tick}`, anim: "bgBannerOut 900ms cubic-bezier(0.22, 1, 0.36, 1) both" } : null,
              { idx: bgBanner.cur, key: `in-${bgBanner.tick}`, anim: bgBanner.tick > 0 ? "bgBannerIn 900ms cubic-bezier(0.22, 1, 0.36, 1) both" : "none" },
            ]
              .filter(Boolean)
              .map((slot) => (
                <div
                  key={slot.key}
                  aria-hidden={slot.idx !== bgBanner.cur}
                  style={{
                    position: "absolute",
                    inset: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: "0 12px",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    animation: slot.anim,
                  }}
                >
                  {BG_BANNER_LINES[slot.idx]}
                </div>
              ))}
          </div>

          {/* Scroll body */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: "auto",
              overflowX: "hidden",
              WebkitOverflowScrolling: "touch",
              display: "flex",
              flexDirection: "column",
              paddingTop: "12px",
            }}
          >
            {bgOrderSummaryCard}
            {bgCouponCard}

            {step === "phone" ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  bgSubmitPhone();
                }}
                style={{ padding: "14px 16px 0", display: "flex", flexDirection: "column", alignItems: "center", animation: "bgFadeUp 220ms ease both" }}
              >
                <h1 style={{ margin: 0, fontSize: "16px", fontWeight: 600, color: BG.text }}>Enter mobile number</h1>
                <p style={{ margin: "6px 0 14px", fontSize: "13px", color: BG.muted }}>Provide your mobile number to continue</p>
                <div style={{ position: "relative", width: "100%" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "stretch",
                      height: "46px",
                      width: "100%",
                      border: `1.5px solid ${bgPhoneFocused ? BG.blue : "#cbd5e1"}`,
                      borderRadius: "10px",
                      background: "#fff",
                      overflow: "hidden",
                    }}
                  >
                    <div style={{ position: "relative", display: "flex", alignItems: "center", gap: "8px", padding: "0 12px", borderRight: "1px solid #d1d5db", fontSize: "16px", color: BG.text }}>
                      <span style={{ fontSize: "15px" }}>{flagEmoji(phoneCountryIso)}</span>
                      <span>+{dialCode}</span>
                      <DialCodeSelect iso={phoneCountryIso} onChange={handlePhoneCountryChange} />
                    </div>
                    <input
                      id="bg-phone-input"
                      type="tel"
                      inputMode="numeric"
                      autoComplete="tel-national"
                      autoFocus
                      value={phone}
                      onChange={(e) => {
                        setOtpError("");
                        handlePhoneChange(e);
                      }}
                      onFocus={() => setBgPhoneFocused(true)}
                      onBlur={() => setBgPhoneFocused(false)}
                      placeholder={isInternationalPhone ? "Mobile number" : "10-digit mobile number"}
                      style={{ flex: 1, minWidth: 0, border: "none", outline: "none", padding: "0 12px", fontSize: "16px", color: BG.text, background: "transparent", fontFamily: "inherit" }}
                    />
                    {otpSendFetcher.state === "submitting" ? (
                      <span style={{ display: "flex", alignItems: "center", paddingRight: "14px" }}>
                        <Spinner size={20} />
                      </span>
                    ) : null}
                  </div>
                  {bgPhoneFocused && !phone && bgLastPhone?.phone ? (
                    <div
                      style={{
                        position: "absolute",
                        top: "calc(100% + 14px)",
                        left: 0,
                        right: 0,
                        background: "#f3f4f6",
                        borderRadius: "6px",
                        boxShadow: "0 6px 18px rgba(17,24,39,.12)",
                        padding: "12px 16px",
                        zIndex: 10,
                        animation: "bgFadeUp 160ms ease both",
                      }}
                    >
                      <div style={{ fontSize: "13px", color: BG.muted, marginBottom: "4px" }}>Continue with</div>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          if (bgLastPhone.iso) handlePhoneCountryChange(bgLastPhone.iso);
                          setPhone(String(bgLastPhone.phone));
                        }}
                        style={{ display: "inline-flex", alignItems: "center", gap: "6px", border: "none", background: "none", padding: 0, fontSize: "13px", color: BG.text, textDecoration: "underline", cursor: "pointer", fontFamily: "inherit" }}
                      >
                        <Icon name="phone" size={15} color={BG.muted} />
                        +{bgLastPhone.dial || dialCode} {bgLastPhone.phone}
                      </button>
                    </div>
                  ) : null}
                </div>
                {otpError ? <p style={{ margin: "10px 0 0", fontSize: "12px", color: BG.red, alignSelf: "flex-start" }}>{otpError}</p> : null}
                <button
                  type="submit"
                  disabled={!phoneValid || otpSendFetcher.state === "submitting"}
                  style={{ marginTop: "16px", width: "100%", height: "44px", borderRadius: "10px", border: "none", background: phoneValid ? BG.blue : "#93c5fd", color: "#fff", fontSize: "14px", fontWeight: 600, cursor: phoneValid ? "pointer" : "default", fontFamily: "inherit", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "8px" }}
                >
                  {otpSendFetcher.state === "submitting" ? <Spinner size={18} color="#fff" /> : null}
                  Continue
                </button>
                <PoweredByEasebuzz />
              </form>
            ) : null}

            {step === "otp" ? (
              <form
                onSubmit={handleOtpSubmit}
                style={{ padding: "14px 16px 0", display: "flex", flexDirection: "column", alignItems: "center", animation: "bgFadeUp 220ms ease both" }}
              >
                <h1 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Enter OTP</h1>
                <p style={{ margin: "6px 0 16px", fontSize: "13px", color: BG.muted, display: "flex", gap: "6px", alignItems: "center" }}>
                  Sent to {bgFormatPhone(phone)}
                  <button
                    type="button"
                    onClick={() => goToStep("phone")}
                    style={{ border: "none", background: "none", color: BG.blue, fontSize: "13px", padding: 0, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    Edit
                  </button>
                </p>
                <div style={{ display: "flex", gap: "8px", justifyContent: "center" }}>
                  {otp.map((digit, index) => (
                    <input
                      key={index}
                      id={`otp-input-${index}`}
                      type="tel"
                      inputMode="numeric"
                      autoComplete={index === 0 ? "one-time-code" : "off"}
                      autoFocus={index === 0}
                      maxLength={index === 0 ? OTP_DIGITS : 1}
                      value={digit}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/\D/g, "");
                        if (raw.length > 1) {
                          const cells = [...raw.slice(0, OTP_DIGITS).split(""), ...Array(OTP_DIGITS).fill("")].slice(0, OTP_DIGITS);
                          setOtp(cells);
                          return;
                        }
                        handleOtpChange(index, raw);
                      }}
                      onKeyDown={(e) => handleOtpKeyDown(index, e)}
                      style={{
                        width: "46px",
                        height: "46px",
                        borderRadius: "10px",
                        border: `1.5px solid ${digit ? BG.blue : "#cbd5e1"}`,
                        textAlign: "center",
                        fontSize: "19px",
                        fontWeight: 600,
                        outline: "none",
                        background: "#fff",
                        color: BG.text,
                        fontFamily: "inherit",
                      }}
                    />
                  ))}
                </div>
                {otpError ? <p style={{ margin: "12px 0 0", fontSize: "12px", color: BG.red }}>{otpError}</p> : null}
                {!otpError && otpInfo ? <p style={{ margin: "12px 0 0", fontSize: "12px", color: BG.muted }}>{otpInfo}</p> : null}
                <div style={{ marginTop: "14px", fontSize: "13px", color: BG.muted, display: "flex", alignItems: "center", gap: "8px" }}>
                  {otpVerifyFetcher.state === "submitting" ? (
                    <>
                      <Spinner size={16} /> Verifying…
                    </>
                  ) : otpResendTimer > 0 ? (
                    `Resend OTP in ${otpResendTimer}s`
                  ) : (
                    <button
                      type="button"
                      onClick={submitOtpSend}
                      disabled={otpSendFetcher.state === "submitting"}
                      style={{ border: "none", background: "none", color: BG.blue, fontSize: "13px", padding: 0, cursor: "pointer", fontFamily: "inherit" }}
                    >
                      Resend OTP
                    </button>
                  )}
                </div>
              </form>
            ) : null}

            {step === "main" ? (
              <div style={{ animation: "bgFadeUp 220ms ease both" }}>
                {/* Delivery details */}
                <Card style={{ position: "relative" }}>
                  {!addressesFetchDone && checkoutPhoneVerified ? (
                    <div style={{ display: "grid", gap: "10px" }}>
                      {[60, 90, 75].map((w) => (
                        <span key={w} style={{ height: "14px", width: `${w}%`, borderRadius: "6px", background: "linear-gradient(90deg,#eef0f5 0%,#f8fafc 50%,#eef0f5 100%)", backgroundSize: "200% 100%", animation: "footerAddressSkeletonPulse 1.2s ease-in-out infinite" }} />
                      ))}
                    </div>
                  ) : selectedFooterAddress ? (
                    <>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
                        <span style={{ fontSize: "15px", fontWeight: 600 }}>Delivery details</span>
                        <span style={{ position: "relative" }}>
                          <span
                            style={{
                              position: "absolute",
                              right: 0,
                              bottom: "calc(100% + 8px)",
                              whiteSpace: "nowrap",
                              background: "#e5e7eb",
                              color: "#4b5563",
                              fontSize: "12px",
                              padding: "4px 10px",
                              borderRadius: "4px",
                              pointerEvents: "none",
                            }}
                          >
                            Click To Edit Address
                          </span>
                          <button
                            type="button"
                            onClick={bgOpenAddress}
                            style={{ border: "none", background: "none", color: BG.blue, fontSize: "15px", fontWeight: 500, padding: 0, cursor: "pointer", fontFamily: "inherit" }}
                          >
                            Change
                          </button>
                        </span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px" }}>
                        <span style={{ fontSize: "15px", fontWeight: 500 }}>{selectedFooterAddress.fullName}</span>
                        {selectedFooterAddress.title ? (
                          <span style={{ fontSize: "11px", padding: "2px 10px", borderRadius: "999px", background: "#e0e7ff", color: "#1e3a8a" }}>
                            {selectedFooterAddress.title}
                          </span>
                        ) : null}
                      </div>
                      <p style={{ margin: "0 0 8px", fontSize: "13px", lineHeight: 1.45, color: "#1f2937" }}>
                        {bgAddressLine(selectedFooterAddress)}
                      </p>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", fontSize: "13px", color: "#4b5563" }}>
                        {selectedFooterAddress.phone ? (
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                            <Icon name="phone" size={15} color={BG.faint} />
                            {selectedFooterAddress.phone}
                          </span>
                        ) : null}
                        {selectedFooterAddress.email ? (
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", minWidth: 0, wordBreak: "break-all" }}>
                            <Icon name="mail" size={15} color={BG.faint} />
                            {selectedFooterAddress.email}
                          </span>
                        ) : null}
                      </div>
                      <div style={{ margin: "14px -16px -16px", padding: "14px 16px", borderTop: "1px solid #f1f2f5" }}>
                        {checkoutDeliveryOptions.length > 1 ? (
                          <div style={{ display: "grid", gap: "10px" }}>
                            {checkoutDeliveryOptions.map((opt) => {
                              const active = mainDeliveryTier === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => setMainDeliveryTier(opt.id)}
                                  style={{ display: "flex", alignItems: "center", gap: "10px", border: `1px solid ${active ? BG.blue : BG.line}`, borderRadius: "10px", background: active ? "#eff6ff" : "#fff", padding: "10px 12px", textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}
                                >
                                  <Icon name="truck" size={18} color={BG.text} />
                                  <span style={{ flex: 1 }}>
                                    <span style={{ display: "block", fontSize: "13px", fontWeight: 600 }}>
                                      {opt.label}: {bgDeliveryDate(opt.addDays)}
                                    </span>
                                    <span style={{ fontSize: "12px", color: Number(opt.priceMinor) > 0 ? BG.muted : BG.green }}>
                                      {Number(opt.priceMinor) > 0 ? formatRupees(opt.priceMinor) : "Free shipping for you"}
                                    </span>
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <>
                            <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
                              <Icon name="truck" size={18} color={BG.text} />
                              <span>
                                <b style={{ fontWeight: 600 }}>
                                  {deliveryOptionsShown && selectedMainDeliveryTierOption?.label
                                    ? selectedMainDeliveryTierOption.label
                                    : "Standard delivery"}
                                  :
                                </b>{" "}
                                {bgDeliveryDate(selectedMainDeliveryTierOption?.addDays ?? 4)}
                              </span>
                            </div>
                            <div style={{ marginTop: "4px", paddingLeft: "26px", fontSize: "13px", color: deliveryShippingMinor > 0 ? BG.muted : BG.green }}>
                              {deliveryShippingMinor > 0 ? `Shipping ${formatRupees(deliveryShippingMinor)}` : "Free shipping for you"}
                            </div>
                          </>
                        )}
                      </div>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={bgOpenAddress}
                      style={{ width: "100%", display: "flex", alignItems: "center", gap: "12px", border: "none", background: "none", padding: 0, textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}
                    >
                      <IconTile name="pin" />
                      <span style={{ flex: 1 }}>
                        <span style={{ display: "block", fontSize: "15px", fontWeight: 600 }}>Add delivery address</span>
                        <span style={{ fontSize: "13px", color: BG.muted }}>Where should we deliver your order?</span>
                      </span>
                      <Icon name="chevron-right" size={18} color={BG.muted} />
                    </button>
                  )}
                </Card>

                {hasOutOfStockLines ? (
                  <Card style={{ background: "#fef2f2", color: "#991b1b", fontSize: "13px", padding: "12px 16px" }}>
                    Some items are out of stock.{" "}
                    <button
                      type="button"
                      onClick={() => bgOpenSheet("standard")}
                      style={{ border: "none", background: "none", color: "#991b1b", textDecoration: "underline", padding: 0, cursor: "pointer", fontFamily: "inherit", fontSize: "13px" }}
                    >
                      Review cart
                    </button>
                  </Card>
                ) : null}

                {/* Pay via */}
                <Card style={{ paddingBottom: "4px" }}>
                  <div style={{ fontSize: "15px", fontWeight: 600, marginBottom: "12px" }}>Pay via</div>
                  <button
                    type="button"
                    onClick={() => setBgUpiOpen((v) => !v)}
                    style={{ width: "100%", display: "flex", alignItems: "center", gap: "12px", border: "none", background: "none", padding: "0 0 12px", textAlign: "left", cursor: "pointer", fontFamily: "inherit" }}
                  >
                    <IconTile name="upi" />
                    <span style={{ flex: 1, fontSize: "14px", fontWeight: 600 }}>UPI payment</span>
                    <PriceStack strikeMinor={checkoutPrepaidOrderTotalMinor} priceMinor={checkoutOnlineOrderTotalMinor} />
                    <Icon
                      name="chevron-down"
                      size={18}
                      color={BG.muted}
                      style={{ transform: bgUpiOpen ? "none" : "rotate(-90deg)", transition: "transform 150ms ease" }}
                    />
                  </button>
                  {bgUpiOpen ? (
                    <div style={{ paddingBottom: "14px" }}>
                      {bgPrepaidSaveMinor > 0 ? (
                        <div style={{ display: "flex", justifyContent: "center", marginBottom: "16px" }}>
                          <SavePill style={{ fontSize: "13px", padding: "7px 14px 7px 10px" }}>
                            Pay online and save {formatRupeesShort(bgPrepaidSaveMinor)}
                          </SavePill>
                        </div>
                      ) : null}
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: "10px" }}>
                        {bgUpiApps.map((app) => (
                          <button
                            key={app.id}
                            type="button"
                            disabled={bgBusy}
                            onClick={() => bgPay(app.id)}
                            style={{ border: "none", background: "none", padding: 0, display: "flex", flexDirection: "column", alignItems: "center", gap: "8px", cursor: "pointer", fontFamily: "inherit", minWidth: 0 }}
                          >
                            <span
                              style={{
                                width: "100%",
                                aspectRatio: "1 / 1",
                                maxWidth: "66px",
                                borderRadius: "12px",
                                border: "1px solid #e5e7eb",
                                boxShadow: "0 1px 3px rgba(17,24,39,.06)",
                                background: "#fff",
                                display: "flex",
                                flexDirection: "column",
                                alignItems: "center",
                                justifyContent: "center",
                                gap: "2px",
                                overflow: "hidden",
                              }}
                            >
                              <img src={app.iconSrc} alt="" loading="lazy" style={{ width: app.more ? "50%" : "64%", height: app.more ? "auto" : "64%", objectFit: "contain" }} />
                              {app.more ? <span style={{ fontSize: "10px", color: BG.muted }}>+more</span> : null}
                            </span>
                            <span style={{ fontSize: "11px", color: "#4b5563", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" }}>
                              {app.label}
                            </span>
                          </button>
                        ))}
                      </div>
                      <div style={{ textAlign: "center", marginTop: "18px" }}>
                        <button
                          type="button"
                          disabled={bgBusy}
                          onClick={() => bgPay("uq-bhim")}
                          style={{ border: "none", background: "none", color: BG.blue, fontSize: "15px", fontWeight: 600, padding: 0, cursor: "pointer", fontFamily: "inherit" }}
                        >
                          Add UPI ID
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {bgPrepaidRows.map((row) =>
                    bgPayRow({
                      key: row.id,
                      icon: row.icon,
                      label: row.label,
                      strikeMinor: checkoutPrepaidOrderTotalMinor,
                      priceMinor: checkoutOnlineOrderTotalMinor,
                      savePill: bgPrepaidSaveMinor > 0 ? `Save ${formatRupeesShort(bgPrepaidSaveMinor)}` : null,
                      onClick: () => bgPay(row.id),
                    }),
                  )}

                  {bgPartialCodOption
                    ? bgPayRow({
                        key: "pm-partial-cod",
                        icon: "partial",
                        label: "Partial COD",
                        sub: (
                          <>
                            Pay Balance <b style={{ fontWeight: 600, color: BG.text }}>{formatRupees(partialCodBalanceDueMinor)}</b> at Delivery
                          </>
                        ),
                        priceMinor: partialCodPrepaidMinor,
                        onClick: () => bgPay("pm-partial-cod"),
                      })
                    : null}

                  {!shouldHideFullCod
                    ? bgPayRow({
                        key: "pm-cod",
                        icon: "cod",
                        label: "Cash on Delivery",
                        feePill: COD_SHIPPING_FEE_MINOR > 0 ? `(Inc. ${formatRupees(COD_SHIPPING_FEE_MINOR)} COD Charges)` : null,
                        priceMinor: checkoutCodOrderTotalMinor,
                        onClick: () => bgPay("pm-cod"),
                      })
                    : null}
                  {bgDivider}
                  <div style={{ height: "14px" }} />
                </Card>

                {/* Account */}
                <Card
                  role="button"
                  tabIndex={0}
                  onClick={() => bgOpenSheet("account")}
                  style={{ display: "flex", alignItems: "center", gap: "12px", cursor: "pointer", padding: "16px" }}
                >
                  <IconTile name="user" />
                  <span style={{ flex: 1, fontSize: "15px" }}>Account</span>
                  <Icon name="chevron-down" size={20} color={BG.muted} />
                </Card>
              </div>
            ) : null}

            {/* Footer */}
            <div style={{ marginTop: "auto", paddingTop: "20px" }}>
              {step !== "main" ? (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "8px", padding: "0 16px 18px" }}>
                  {[
                    { icon: "pci", label: "PCI DSS certified" },
                    { icon: "trust-secure", label: "Secure payments" },
                    { icon: "trust-delivery", label: "Assured delivery" },
                    { icon: "trust-verified", label: "Verified seller" },
                  ].map((b) => (
                    <div key={b.label} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "8px", textAlign: "center" }}>
                      <Icon name={b.icon} size={24} color="#8b9099" />
                      <span style={{ fontSize: "10px", fontWeight: 500, color: "#6b7280", lineHeight: 1.2, whiteSpace: "nowrap" }}>{b.label}</span>
                    </div>
                  ))}
                </div>
              ) : null}
              {bgFooterLinks}
            </div>
          </div>

          {/* Order summary sheet */}
          <BottomSheet
            open={bgSheet === "standard"}
            onClose={bgCloseSheet}
            title={
              <>
                Order Summary <span style={{ fontSize: "13px", color: BG.muted }}>({bgItemCount || 1} {bgItemCount === 1 || !bgItemCount ? "Item" : "Items"})</span>
              </>
            }
          >
            <div style={{ padding: "10px" }}>
              <div style={{ background: "#fff", borderRadius: "10px", padding: "12px", border: "1px solid #eef0f5", display: "grid", gap: "14px" }}>
                {mainSummaryItems.map((item) => {
                  const qty = item.isRecoveryFreeGift ? 1 : getCartLineQuantity(item);
                  const oos = isLineOutOfStock(item);
                  const lineMinor = item.isRecoveryFreeGift ? 0 : Math.round(item.unitPrice * qty);
                  const multiLine = visibleCartSheetItems.length > 1 || mainSummaryItems.length > 1;
                  const showTrash = (multiLine && qty === 1) || oos;
                  const disableMinus = !sessionReady || (!oos && !multiLine && qty === 1);
                  const disablePlus = !sessionReady || oos;
                  const stepBtn = (disabled) => ({
                    width: "32px",
                    height: "30px",
                    border: "none",
                    background: "none",
                    padding: 0,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: disabled ? "#cbd5e1" : BG.text,
                    fontSize: "15px",
                    lineHeight: 1,
                    cursor: disabled ? "default" : "pointer",
                    fontFamily: "inherit",
                  });
                  return (
                    <div key={item.id || item.variantId} style={{ display: "flex", gap: "16px", alignItems: "center", opacity: oos ? 0.6 : 1 }}>
                      <span style={{ width: "80px", height: "80px", borderRadius: "8px", background: "#f3f4f6", overflow: "hidden", flexShrink: 0 }}>
                        {item.image ? <CheckoutImage src={item.image} cdnWidth={200} eager alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : null}
                      </span>
                      <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "3px" }}>
                        <span style={{ fontSize: "13px", color: "#374151" }}>
                          {item.title}
                          {item.variant && item.variant !== "Standard variant" && item.variant !== "Default Title" ? ` - ${item.variant}` : ""}
                        </span>
                        <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", marginTop: "2px" }}>
                          <span style={{ fontSize: "13px", fontWeight: 600 }}>{item.isRecoveryFreeGift ? "FREE" : formatRupees(lineMinor)}</span>
                          {item.isRecoveryFreeGift ? (
                            <span style={{ fontSize: "13px", fontWeight: 600 }}>Qty: 1</span>
                          ) : (
                            <span style={{ display: "inline-flex", alignItems: "center", border: "1px solid #d1d5db", borderRadius: "8px", background: "#fff" }}>
                              {showTrash ? (
                                <button
                                  type="button"
                                  aria-label="Remove item"
                                  disabled={!sessionReady}
                                  onClick={() => updateSessionLineQuantity(item, 0)}
                                  style={stepBtn(!sessionReady)}
                                >
                                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
                                  </svg>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  aria-label="Decrease quantity"
                                  disabled={disableMinus}
                                  onClick={() => updateSessionLineQuantity(item, Math.max(1, qty - 1))}
                                  style={stepBtn(disableMinus)}
                                >
                                  −
                                </button>
                              )}
                              <span style={{ minWidth: "22px", textAlign: "center", fontSize: "13px", fontWeight: 600 }}>{qty}</span>
                              <button
                                type="button"
                                aria-label="Increase quantity"
                                disabled={disablePlus}
                                onClick={() => updateSessionLineQuantity(item, qty + 1)}
                                style={stepBtn(disablePlus)}
                              >
                                +
                              </button>
                            </span>
                          )}
                        </span>
                        {oos ? (
                          <span style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "12px", color: BG.red }}>
                            Out of stock
                            <button
                              type="button"
                              onClick={() => addToCheckoutLine(item, -qty)}
                              style={{ border: "none", background: "none", color: BG.blue, padding: 0, fontSize: "12px", cursor: "pointer", fontFamily: "inherit" }}
                            >
                              Remove
                            </button>
                          </span>
                        ) : null}
                      </span>
                    </div>
                  );
                })}
              </div>
              <div style={{ padding: "16px 4px 6px", display: "grid", gap: "10px", fontSize: "13px" }}>
                <div style={{ fontSize: "14px", fontWeight: 600 }}>Bill summary</div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Sub total</span>
                  <span>{formatRupees(orderSummarySubtotal)}</span>
                </div>
                {checkoutCouponSavedMinor > 0 ? (
                  <div style={{ display: "flex", justifyContent: "space-between", color: BG.green }}>
                    <span>{bgAppliedCoupon ? `Coupon (${String(bgAppliedCoupon.code || "").toUpperCase()})` : recoveryDiscountLabel}</span>
                    <span>- {formatRupees(checkoutCouponSavedMinor)}</span>
                  </div>
                ) : null}
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Shipping</span>
                  <span style={{ color: deliveryShippingMinor > 0 ? BG.text : BG.green }}>
                    {deliveryShippingMinor > 0 ? formatRupees(deliveryShippingMinor) : "Free"}
                  </span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "15px", fontWeight: 700, paddingTop: "4px" }}>
                  <span>Total amount</span>
                  <span>{formatRupees(checkoutPrepaidOrderTotalMinor)}</span>
                </div>
                {bgPrepaidSaveMinor > 0 ? (
                  <SavePill style={{ alignSelf: "flex-start", marginTop: "4px" }}>
                    Pay online and save {formatRupeesShort(bgPrepaidSaveMinor)}
                  </SavePill>
                ) : null}
              </div>
            </div>
          </BottomSheet>

          {/* Coupons sheet */}
          <BottomSheet open={bgSheet === "coupons"} onClose={bgCloseSheet} title="Available coupons">
            <div style={{ padding: "10px", display: "grid", gap: "10px" }}>
              {couponSheetDisplayCoupons.map((cpn) => (
                <div key={cpn.id} style={{ background: "#fff", borderRadius: "12px", padding: "14px", display: "grid", gap: "6px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <OfferBadge size={20} />
                    <span style={{ flex: 1, fontSize: "14px", fontWeight: 600, letterSpacing: "0.04em" }}>{cpn.code}</span>
                    <button
                      type="button"
                      disabled={Boolean(couponBusyCode) || Boolean(cpn.blockedReason)}
                      onClick={() => void updateStoreCoupon(cpn.applied ? "removeCoupon" : "applyCoupon", cpn.code)}
                      style={{ border: "none", background: "none", color: cpn.blockedReason ? BG.faint : cpn.applied ? BG.red : BG.blue, fontSize: "13px", fontWeight: 600, padding: 0, cursor: "pointer", fontFamily: "inherit" }}
                    >
                      {couponBusyCode === cpn.code ? "…" : cpn.applied ? "Remove" : "Apply"}
                    </button>
                  </div>
                  <span style={{ fontSize: "13px", color: "#374151" }}>{cpn.offerLine}</span>
                  {cpn.savingsMinor > 0 && !cpn.blockedReason ? (
                    <span style={{ fontSize: "12px", color: BG.green }}>Save {formatRupees(cpn.savingsMinor)} on this order</span>
                  ) : null}
                  {cpn.blockedReason ? <span style={{ fontSize: "12px", color: BG.muted }}>{cpn.blockedReason}</span> : null}
                  {cpn.validUntil ? <StoreCouponCountdown validUntil={cpn.validUntil} /> : null}
                  {couponErrorByCode[cpn.code] ? <span style={{ fontSize: "12px", color: BG.red }}>{couponErrorByCode[cpn.code]}</span> : null}
                </div>
              ))}
            </div>
          </BottomSheet>

          {/* Account & Terms sheet */}
          <BottomSheet open={bgSheet === "account"} onClose={bgCloseSheet} title="Account & Terms">
            <div style={{ padding: "10px" }}>
              <div style={{ background: "#fff", borderRadius: "12px", padding: "14px", display: "grid", gap: "14px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                  <span style={{ width: "36px", height: "36px", borderRadius: "50%", border: "1px solid #e5e7eb", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <Icon name="phone" size={16} color="#4b5563" />
                  </span>
                  <span style={{ fontSize: "14px" }}>Logged in as {bgLoggedInName}</span>
                </div>
                <div style={{ background: "#f3f4f6", borderRadius: "10px", padding: "12px 14px" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <span style={{ fontSize: "15px", fontWeight: 500 }}>{bgFormatPhone(phone)}</span>
                    <button
                      type="button"
                      onClick={() => bgSignOut(true)}
                      style={{ display: "inline-flex", alignItems: "center", gap: "4px", border: "none", background: "none", color: BG.blue, fontSize: "13px", padding: 0, cursor: "pointer", fontFamily: "inherit" }}
                    >
                      <Icon name="edit" size={16} color="#4b5563" /> Edit
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => bgSignOut(false)}
                    style={{ marginTop: "6px", border: "none", background: "none", color: "#4b5563", fontSize: "13px", textDecoration: "underline", padding: 0, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    Logout
                  </button>
                </div>
                {selectedFooterAddress?.email ? (
                  <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                    <span style={{ width: "36px", height: "36px", borderRadius: "50%", border: "1px solid #e5e7eb", display: "flex", alignItems: "center", justifyContent: "center" }}>
                      <Icon name="receipt" size={16} color="#4b5563" />
                    </span>
                    <span style={{ fontSize: "13px", color: "#374151", wordBreak: "break-all" }}>{selectedFooterAddress.email}</span>
                  </div>
                ) : null}
                <div style={{ background: "#f3f4f6", borderRadius: "10px", padding: "4px 14px" }}>
                  {[
                    { label: "Terms & conditions", href: bgTermsUrl },
                    { label: "Privacy policy", href: bgPrivacyUrl },
                  ].map((link) => (
                    <a
                      key={link.label}
                      href={link.href}
                      target="_blank"
                      rel="noreferrer"
                      style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 0", color: BG.text, textDecoration: "none", fontSize: "13px", fontWeight: 500 }}
                    >
                      {link.label}
                      <span style={{ width: "30px", height: "30px", borderRadius: "6px", border: "1px solid #d1d5db", background: "#fff", display: "flex", alignItems: "center", justifyContent: "center" }}>
                        <Icon name="external" size={15} color="#4b5563" />
                      </span>
                    </a>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setBgPrefsOpen((v) => !v)}
                  style={{ display: "flex", alignItems: "center", gap: "8px", border: "none", background: "none", padding: "2px 0", fontSize: "13px", color: "#374151", cursor: "pointer", fontFamily: "inherit" }}
                >
                  <Icon name="gear" size={16} color="#4b5563" />
                  <span style={{ flex: 1, textAlign: "left" }}>Edit preference</span>
                  <Icon name="chevron-down" size={18} color={BG.muted} style={{ transform: bgPrefsOpen ? "rotate(180deg)" : "none", transition: "transform 150ms ease" }} />
                </button>
                {bgPrefsOpen ? (
                  <div style={{ display: "grid", gap: "12px", animation: "bgFadeUp 160ms ease both" }}>
                    {mainDeliveryOptions.map((opt) => (
                      <div key={opt.key} style={{ display: "grid", gap: "8px" }}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
                          <span style={{ fontSize: "13px" }}>{opt.label}</span>
                          <Toggle
                            label={opt.label}
                            checked={Boolean(mainDeliveryPrefs[opt.key])}
                            onChange={(next) => setMainDeliveryPrefs((prev) => ({ ...prev, [opt.key]: next }))}
                          />
                        </div>
                        {opt.key === "customNote" && mainDeliveryPrefs.customNote ? (
                          <textarea
                            rows={2}
                            value={mainCustomNote}
                            onChange={(e) => setMainCustomNote(e.target.value)}
                            placeholder="Note for the delivery partner"
                            style={{ border: "1px solid #cbd5e1", borderRadius: "10px", padding: "10px", fontSize: "16px", fontFamily: "inherit", resize: "vertical" }}
                          />
                        ) : null}
                        {opt.key === "alternativeNumber" && mainDeliveryPrefs.alternativeNumber ? (
                          <input
                            type="tel"
                            inputMode="numeric"
                            value={mainAlternativeNumber}
                            onChange={(e) => setMainAlternativeNumber(e.target.value.replace(/\D/g, "").slice(0, 10))}
                            placeholder="1234567890"
                            style={{ border: "1px solid #cbd5e1", borderRadius: "10px", padding: "10px", fontSize: "16px", fontFamily: "inherit" }}
                          />
                        ) : null}
                      </div>
                    ))}
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", paddingTop: "8px", borderTop: "1px solid #f1f2f5" }}>
                      <span style={{ fontSize: "13px", fontWeight: 500 }}>Save for future orders</span>
                      <Toggle label="Save for future orders" checked={mainDeliveryPrefsSaveAll} onChange={() => handleMainDeliveryPrefsSaveAllToggle()} />
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </BottomSheet>

          {/* Address picker sheet */}
          <BottomSheet open={bgSheet === "footerAddress" && !isFooterAddressDetailsOpen} onClose={bgCloseSheet} title="Select delivery address">
            <div style={{ padding: "10px", display: "grid", gap: "10px" }}>
              <button
                type="button"
                onClick={openFooterAddressDetailsPanel}
                style={{ display: "flex", alignItems: "center", gap: "10px", background: "#fff", border: "none", borderRadius: "12px", padding: "14px", color: BG.blue, fontSize: "14px", fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
              >
                <Icon name="plus" size={18} /> Add new address
              </button>
              {footerAddressSheetSavedAddresses.map((addr) => {
                const active = selectedFooterAddress?.id === addr.id;
                return (
                  <div
                    key={addr.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setFooterAddressSelectedId(addr.id);
                      bgCloseSheet();
                    }}
                    style={{ background: "#fff", borderRadius: "12px", padding: "14px", border: `1.5px solid ${active ? BG.blue : "transparent"}`, display: "flex", gap: "12px", cursor: "pointer" }}
                  >
                    <span style={{ width: "20px", height: "20px", borderRadius: "50%", border: `2px solid ${active ? BG.blue : "#cbd5e1"}`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, marginTop: "2px" }}>
                      {active ? <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: BG.blue }} /> : null}
                    </span>
                    <span style={{ flex: 1, minWidth: 0, display: "grid", gap: "4px" }}>
                      <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <span style={{ fontSize: "14px", fontWeight: 600 }}>{addr.fullName}</span>
                        {addr.title ? (
                          <span style={{ fontSize: "11px", padding: "2px 10px", borderRadius: "999px", background: "#e0e7ff", color: "#1e3a8a" }}>{addr.title}</span>
                        ) : null}
                      </span>
                      <span style={{ fontSize: "13px", color: "#374151", lineHeight: 1.45 }}>{bgAddressLine(addr)}</span>
                      {addr.phone ? <span style={{ fontSize: "13px", color: BG.muted }}>{addr.phone}</span> : null}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openFooterAddressForEdit(addr);
                      }}
                      style={{ alignSelf: "flex-start", border: "none", background: "none", color: BG.blue, fontSize: "13px", fontWeight: 500, padding: 0, cursor: "pointer", fontFamily: "inherit" }}
                    >
                      Edit
                    </button>
                  </div>
                );
              })}
            </div>
          </BottomSheet>

          {/* Address form (full screen) */}
          {bgAddressFormOpen ? (
            <div
              data-footer-address-details-panel
              style={{
                position: "absolute",
                inset: 0,
                zIndex: 3500,
                background: BG.canvas,
                display: "flex",
                flexDirection: "column",
                animation: isFooterAddressDetailsClosing ? undefined : "bgSlideIn 260ms cubic-bezier(0.22, 1, 0.36, 1) both",
                transform: isFooterAddressDetailsClosing ? "translateX(100%)" : undefined,
                transition: "transform 240ms ease",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "8px", height: "60px", padding: "0 8px", background: "#fff", flexShrink: 0 }}>
                <button
                  type="button"
                  aria-label="Back"
                  onClick={handleFooterAddressDetailsHeaderBack}
                  style={{ width: "40px", height: "40px", border: "none", background: "none", color: "#4b5563", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}
                >
                  <Icon name="back" size={22} />
                </button>
                <span style={{ fontSize: "15px", fontWeight: 600 }}>
                  {footerAddressDetailsPage === 0
                    ? "Confirm your location"
                    : footerAddressEditingId
                      ? "Edit address"
                      : "Add delivery address"}
                </span>
              </div>

              {footerAddressDetailsPage === 0 ? (
                <>
                  <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "12px" }}>
                    <div style={{ background: "#fff", borderRadius: "14px", padding: "12px" }}>
                      <p style={{ margin: "0 0 10px", fontSize: "12px", color: BG.muted }}>
                        {footerAddressMapPinAdjusted
                          ? "Pin moved. The address below updates for this spot."
                          : "Drag the pin or tap the map to adjust your location."}
                      </p>
                      <div
                        data-checkout-map-zone
                        style={{ width: "100%", height: "240px", borderRadius: "12px", overflow: "hidden", background: "#e5e7eb", position: "relative", touchAction: "none" }}
                      >
                        <div
                          id="footer-address-live-map"
                          ref={footerAddressMapContainerRef}
                          style={{ width: "100%", height: "100%", minHeight: "240px", touchAction: "none", transform: "translateZ(0)" }}
                        />
                        {footerAddressMapStatus !== "ready" ? (
                          <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "10px", padding: "12px", textAlign: "center", fontSize: "12px", color: "#4b5563" }}>
                            {footerAddressMapStatus !== "error" ? <Spinner size={24} /> : null}
                            {footerAddressMapStatus === "locating"
                              ? "Requesting location permission…"
                              : footerAddressMapStatus === "loading"
                                ? "Loading map…"
                                : footerAddressMapStatus === "error"
                                  ? footerAddressMapError || "Unable to load map"
                                  : "Preparing map…"}
                          </div>
                        ) : null}
                      </div>
                      {footerAddressMapError ? (
                        <div style={{ marginTop: "8px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                          <span style={{ fontSize: "11px", color: BG.muted }}>{footerAddressMapError}</span>
                          <button
                            type="button"
                            onClick={() => {
                              setFooterAddressMapPinAdjusted(false);
                              setFooterAddressMapLocateAttempt((prev) => prev + 1);
                            }}
                            style={{ border: "none", background: "none", color: BG.blue, fontSize: "12px", fontWeight: 600, padding: 0, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}
                          >
                            Retry location
                          </button>
                        </div>
                      ) : null}
                      <div style={{ marginTop: "12px", display: "grid", gap: "8px" }}>
                        {[
                          { label: "Locality", key: "locality" },
                          { label: "Pincode", key: "pincode" },
                          { label: "City", key: "city" },
                          { label: "State", key: "state" },
                        ].map(({ label, key }) => (
                          <div key={key} style={{ display: "flex", justifyContent: "space-between", gap: "12px", fontSize: "13px" }}>
                            <span style={{ color: BG.muted }}>{label}</span>
                            {footerAddressMapGeocodeStatus === "ready" && footerAddressMapGeocodePreview[key] ? (
                              <span style={{ textAlign: "right", fontWeight: 500 }}>{footerAddressMapGeocodePreview[key]}</span>
                            ) : (
                              <span style={{ height: "12px", width: "50%", borderRadius: "6px", alignSelf: "center", background: "linear-gradient(90deg,#e5e7eb 0%,#f3f4f6 50%,#e5e7eb 100%)", backgroundSize: "200% 100%", animation: "footerAddressSkeletonPulse 1.2s ease-in-out infinite" }} />
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: "10px", padding: "12px 12px calc(12px + env(safe-area-inset-bottom, 0px))", background: "#fff", flexShrink: 0 }}>
                    <button
                      type="button"
                      onClick={handleFooterAddressMapSkip}
                      style={{ flex: 1, height: "42px", borderRadius: "10px", border: "1px solid #cbd5e1", background: "#fff", color: "#374151", fontSize: "14px", fontWeight: 500, cursor: "pointer", fontFamily: "inherit" }}
                    >
                      Skip
                    </button>
                    <button
                      type="button"
                      onClick={handleFooterAddressMapConfirm}
                      disabled={footerAddressMapGeocodeStatus !== "ready"}
                      style={{ flex: 1.4, height: "42px", borderRadius: "10px", border: "none", background: footerAddressMapGeocodeStatus === "ready" ? BG.blue : "#93c5fd", color: "#fff", fontSize: "14px", fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
                    >
                      {footerAddressMapGeocodeStatus === "loading" ? "Updating…" : "Confirm location"}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "12px", display: "grid", gap: "10px", alignContent: "start" }}>
                    {loaderCheckoutSkipMapmyindiaEnabled && footerAddressDeviceLocationHint?.label ? (
                      <p style={{ margin: 0, fontSize: "12px", color: BG.muted, padding: "0 4px" }}>{footerAddressDeviceLocationHint.label}</p>
                    ) : null}
                    <div style={{ background: "#fff", borderRadius: "14px", padding: "16px 14px 4px" }}>
                      <p style={{ margin: "0 0 14px", fontSize: "14px", fontWeight: 600 }}>Address</p>
                      {isInternationalPhone || !footerAddrIsIndia ? (
                        <FloatingOutlinedSelect
                          id="footer-addr-country"
                          label="Country*"
                          value={footerAddrCountryIso}
                          onChange={(e) => {
                            setFooterAddrCountryIso(e.target.value);
                            setFooterAddrStateField("");
                            setFooterAddrPincode("");
                            setFooterAddrPincodeError("");
                          }}
                          options={PHONE_COUNTRIES_SORTED.map((c) => ({ value: c.iso, label: `${flagEmoji(c.iso)} ${c.name}` }))}
                        />
                      ) : null}
                      <FloatingOutlinedField
                        id="footer-addr-pincode"
                        label={footerAddrIsIndia ? "Pincode*" : "ZIP / Postal code*"}
                        value={footerAddrPincode}
                        onChange={(e) => void handleFooterAddrPincodeChange(e.target.value)}
                        inputMode={footerAddrIsIndia ? "numeric" : "text"}
                        maxLength={footerAddrIsIndia ? 6 : 10}
                        autoComplete="postal-code"
                        error={footerAddrPincodeError}
                      />
                      <div style={{ display: "flex", gap: "8px" }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <FloatingOutlinedField id="footer-addr-city" label="City*" value={footerAddrCity} onChange={(e) => setFooterAddrCity(e.target.value)} autoComplete="address-level2" />
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          {footerAddrIsIndia ? (
                            <FloatingOutlinedSelect id="footer-addr-state" label="State*" value={footerAddrStateField} onChange={(e) => setFooterAddrStateField(e.target.value)} options={INDIAN_STATE_OPTIONS} />
                          ) : (
                            <FloatingOutlinedField id="footer-addr-state" label="State / Region*" value={footerAddrStateField} onChange={(e) => setFooterAddrStateField(e.target.value)} autoComplete="address-level1" />
                          )}
                        </div>
                      </div>
                      <FloatingOutlinedField id="footer-addr-hno" label="House / flat no.*" value={footerAddrHouseNo} onChange={(e) => setFooterAddrHouseNo(e.target.value)} autoComplete="address-line1" />
                      <FloatingOutlinedField id="footer-addr-landmark" label="Nearby landmark*" value={footerAddrLandmark} onChange={(e) => setFooterAddrLandmark(e.target.value)} />
                      <FloatingOutlinedField id="footer-addr-locality" label="Locality, village, area*" value={footerAddrLocality} onChange={(e) => setFooterAddrLocality(e.target.value)} multiline autoComplete="address-line2" />
                      <p style={{ margin: "2px 0 8px", fontSize: "12px", color: BG.muted }}>Save address as</p>
                      <div style={{ display: "flex", gap: "8px", paddingBottom: "12px" }}>
                        {[
                          { key: "home", label: "Home" },
                          { key: "work", label: "Work" },
                          { key: "other", label: "Others" },
                        ].map((chip) => {
                          const on = footerAddrSaveAs === chip.key;
                          return (
                            <button
                              key={chip.key}
                              type="button"
                              onClick={() => setFooterAddrSaveAs(chip.key)}
                              style={{ flex: 1, height: "34px", borderRadius: "999px", border: `1px solid ${on ? BG.blue : "#d1d5db"}`, background: on ? "#eff6ff" : "#fff", color: on ? BG.blue : "#374151", fontSize: "13px", fontWeight: 500, cursor: "pointer", fontFamily: "inherit" }}
                            >
                              {chip.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div style={{ background: "#fff", borderRadius: "14px", padding: "16px 14px 4px" }}>
                      <p style={{ margin: "0 0 14px", fontSize: "14px", fontWeight: 600 }}>Contact</p>
                      <FloatingOutlinedField
                        id="footer-cust-name"
                        label="Full name*"
                        value={footerCustName}
                        onChange={(e) => {
                          setFooterCustName(e.target.value);
                          if (footerCustNameError) setFooterCustNameError("");
                        }}
                        onBlur={() => {
                          const n = String(footerCustName || "").trim();
                          setFooterCustNameError(n && !hasFirstAndLastName(n) ? FULL_NAME_HINT : "");
                        }}
                        error={footerCustNameError}
                        autoComplete="name"
                      />
                      <FloatingOutlinedField id="footer-cust-email" label="Email*" type="email" value={footerCustEmail} onChange={(e) => setFooterCustEmail(e.target.value)} autoComplete="email" />
                      <FooterOutlinedPhoneRow id="footer-cust-phone" label="Mobile number*" digits={footerCustPhoneDigits} onDigitsChange={setFooterCustPhoneDigits} dialCode={dialCode} />
                    </div>
                  </div>
                  <div style={{ padding: "12px 12px calc(12px + env(safe-area-inset-bottom, 0px))", background: "#fff", flexShrink: 0 }}>
                    {footerAddressSaveError ? (
                      <p style={{ margin: "0 0 10px", fontSize: "12px", color: BG.red, textAlign: "center" }}>{footerAddressSaveError}</p>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => void handleFooterAddressFormSaveNext()}
                      disabled={footerAddressSaveSubmitting}
                      style={{ width: "100%", height: "44px", borderRadius: "10px", border: "none", background: footerAddressSaveSubmitting ? "#93c5fd" : BG.blue, color: "#fff", fontSize: "14px", fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
                    >
                      {footerAddressSaveSubmitting ? "Saving…" : footerAddressEditingId ? "Save changes" : "Save & continue"}
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : null}

          {/* COD confirm */}
          <BottomSheet open={codConfirmActive || codOrderSubmitting} onClose={cancelCodConfirm} hideClose title="Confirm Cash on Delivery">
            <div style={{ padding: "16px", display: "grid", gap: "14px", background: "#fff" }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: "14px" }}>
                <span>Pay on delivery</span>
                <b>{formatRupees(checkoutCodOrderTotalMinor)}</b>
              </div>
              <div style={{ height: "6px", borderRadius: "999px", background: "#e5e7eb", overflow: "hidden" }}>
                <div style={{ height: "100%", width: `${Math.round((codOrderSubmitting ? 1 : codConfirmProgress) * 100)}%`, background: BG.blue }} />
              </div>
              <span style={{ fontSize: "13px", color: BG.muted, display: "flex", alignItems: "center", gap: "8px" }}>
                {codOrderSubmitting ? (
                  <>
                    <Spinner size={16} /> Placing your order…
                  </>
                ) : (
                  "Placing your order in a moment"
                )}
              </span>
              {codConfirmActive && !codOrderSubmitting ? (
                <button
                  type="button"
                  onClick={cancelCodConfirm}
                  style={{ height: "40px", borderRadius: "10px", border: "1px solid #cbd5e1", background: "#fff", color: "#374151", fontSize: "14px", fontWeight: 500, cursor: "pointer", fontFamily: "inherit" }}
                >
                  Cancel
                </button>
              ) : null}
            </div>
          </BottomSheet>

          {/* Opening gateway */}
          {isEasebuzzPayLoading && !easebuzzRedirectOverlay ? (
            <div style={{ position: "absolute", inset: 0, zIndex: 4500, background: "rgba(255,255,255,.82)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "14px", fontSize: "13px", color: "#374151" }}>
              <Spinner />
              Opening secure payment…
            </div>
          ) : null}

          {/* Payment confirmation */}
          {easebuzzRedirectOverlay ? (
            <div style={{ position: "absolute", inset: 0, zIndex: 5000, background: "#fff", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "16px", padding: "24px", textAlign: "center" }}>
              <Spinner size={44} />
              <h2 style={{ margin: 0, fontSize: "15px", fontWeight: 600 }}>{easebuzzOrderMessage || "Confirming your payment…"}</h2>
              <p style={{ margin: 0, fontSize: "12px", color: BG.muted, maxWidth: "280px", lineHeight: 1.5 }}>
                Please don&apos;t refresh or close this window. This can take a few seconds.
              </p>
            </div>
          ) : null}

          {/* Error toast */}
          {easebuzzPayError && !bgAddressFormOpen ? (
            <div
              role="alert"
              style={{ position: "absolute", left: "12px", right: "12px", bottom: "calc(16px + env(safe-area-inset-bottom, 0px))", zIndex: 4800, background: "#1f2937", color: "#fff", borderRadius: "12px", padding: "12px 14px", display: "flex", alignItems: "center", gap: "10px", fontSize: "13px", animation: "bgFadeUp 180ms ease both" }}
            >
              <span style={{ flex: 1 }}>{easebuzzPayError}</span>
              <button
                type="button"
                aria-label="Dismiss"
                onClick={() => setEasebuzzPayError("")}
                style={{ border: "none", background: "none", color: "#fff", padding: 0, display: "flex", cursor: "pointer" }}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}

// Error boundary for the modal
export function ErrorBoundary() {
  const error = useRouteError();
  console.error("Checkout modal error:", error);
  
  return (
    <div style={{ 
      minHeight: "100vh", 
      background: "#ffffff",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      fontFamily: "'Poppins', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
      padding: "20px"
    }}>
      <div style={{ textAlign: "center", maxWidth: "400px" }}>
        <div style={{ fontSize: "48px", marginBottom: "16px" }}>⚠️</div>
        <h2 style={{ fontSize: "20px", fontWeight: "600", color: "#1f2937", marginBottom: "8px" }}>
          Something went wrong
        </h2>
        <p style={{ fontSize: "14px", color: "#6b7280", marginBottom: "24px" }}>
          {error?.message || "An error occurred while loading the checkout"}
        </p>
        <button
          onClick={() => window.parent.postMessage({ type: "acme-close-modal" }, "*")}
          style={{
            padding: "12px 24px",
            fontSize: "14px",
            fontWeight: "600",
            background: "#1f2937",
            color: "white",
            border: "none",
            borderRadius: "8px",
            cursor: "pointer"
          }}
        >
          Close
        </button>
      </div>
    </div>
  );
}
