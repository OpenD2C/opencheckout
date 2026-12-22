import { Form, useActionData, useLoaderData, useNavigation } from "react-router";
import { useMemo, useState } from "react";
import { Buffer } from "buffer";
import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { CHECKOUT_PALETTES, CHECKOUT_PALETTE_IDS } from "../themes/checkout-palettes.js";
import { DEFAULT_CHECKOUT_PALETTE_ID } from "../utils/checkout-theme.js";
import { isCheckoutCollectionProductOutOfStock } from "../utils/checkout-collection-products.js";
import {
  DEFAULT_TRUST_MARQUEE_ITEMS,
  TRUST_MARQUEE_ICON_OPTIONS,
  buildTrustMarqueeItemsFromForm,
  parseTrustMarqueePreference,
  serializeTrustMarqueePreference,
} from "../utils/checkout-trust-marquee.js";
import {
  computeLastTimeOfferDiscountedMinor,
  formatLastTimeOfferFromForm,
  parseLastTimeOfferPreference,
  serializeLastTimeOfferPreference,
} from "../utils/checkout-last-time-offer.js";
import {
  fetchLastTimeOfferProductById,
  fetchLastTimeOfferProductCatalog,
  resolveLastTimeOfferProductForSave,
} from "../services/last-time-offer.server.js";
import {
  DELIVERY_OPTION_SLOT_IDS,
  buildDeliveryOptionsFromForm,
  buildVisibleDeliveryOptionsForModal,
  computeInternationalShippingMinor,
  formatDeliveryOptionDayCaption,
  formatDeliveryOptionPriceText,
  parseDeliveryOptionsPreference,
  serializeDeliveryOptionsPreference,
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
  DEFAULT_CHECKOUT_REVIEW_CARD,
  formatReviewCountLabel,
  formatReviewRatingLabel,
  buildCheckoutReviewCardFromForm,
  parseCheckoutReviewCardPreference,
  serializeCheckoutReviewCardPreference,
} from "../utils/checkout-review-card.js";
import {
  CHECKOUT_POLICY_CARD_TITLE_MAX_CHARS,
  CHECKOUT_POLICY_CARD_ICON_POSITIONS,
  DEFAULT_CHECKOUT_POLICY_CARDS,
  buildCheckoutPolicyCardsFromForm,
  formatPolicyCardDescriptionWordCount,
  limitPolicyCardDescription,
  parseCheckoutPolicyCardsPreference,
  serializeCheckoutPolicyCardsPreference,
} from "../utils/checkout-policy-cards.js";
import {
  parseCheckoutCollectionProducts,
  serializeCheckoutCollectionProducts,
} from "../utils/checkout-collection-products.js";
import { fetchCollectionProductsForCheckout } from "../services/checkout-collection.server.js";

function splitDefaultStoreName(storeDomain) {
  const baseName = (storeDomain || "").replace(".myshopify.com", "").trim();
  if (!baseName) return { left: "your", right: "store" };
  if (baseName.length < 2) return { left: baseName, right: "" };
  const midpoint = Math.ceil(baseName.length / 2);
  return {
    left: baseName.slice(0, midpoint),
    right: baseName.slice(midpoint),
  };
}

async function fileToDataUrl(file) {
  const bytes = Buffer.from(await file.arrayBuffer());
  return `data:${file.type};base64,${bytes.toString("base64")}`;
}

function formatInrFromMinor(amountMinor) {
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
    }).format(Math.max(0, Number(amountMinor) || 0) / 100);
  } catch {
    return `₹${(Math.max(0, Number(amountMinor) || 0) / 100).toFixed(2)}`;
  }
}

function formatArrivalPreview(addDays) {
  const daysToAdd = Math.max(1, Math.round(Number(addDays) || 1));
  const nowInIST = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
  nowInIST.setDate(nowInIST.getDate() + daysToAdd);
  const day = nowInIST.toLocaleDateString("en-IN", { weekday: "short" });
  const date = nowInIST.toLocaleDateString("en-IN", { day: "2-digit" });
  const month = nowInIST.toLocaleDateString("en-IN", { month: "short" });
  return `${day}, ${date} ${month}`;
}

function CollapsibleSection({ title, summary, expanded, onToggle, children }) {
  return (
    <div
      style={{
        border: "1px solid #e5e7eb",
        borderRadius: "12px",
        overflow: "hidden",
        background: "#fff",
      }}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
          padding: "14px 16px",
          border: "none",
          background: expanded ? "#f9fafb" : "#fff",
          cursor: "pointer",
          textAlign: "left",
        }}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <p style={{ margin: 0, fontSize: "14px", fontWeight: 700, color: "#111827" }}>{title}</p>
          {summary ? (
            <p
              style={{
                margin: "4px 0 0",
                fontSize: "12px",
                color: "#6b7280",
                lineHeight: 1.4,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {summary}
            </p>
          ) : null}
        </div>
        <span
          aria-hidden="true"
          style={{
            flexShrink: 0,
            fontSize: "11px",
            fontWeight: 700,
            color: "#6b7280",
            transform: expanded ? "rotate(180deg)" : "none",
            transition: "transform 0.15s ease",
          }}
        >
          ▼
        </span>
      </button>
      <div
        hidden={!expanded}
        style={{
          padding: expanded ? "16px" : 0,
          borderTop: expanded ? "1px solid #e5e7eb" : "none",
          display: expanded ? "flex" : "none",
          flexDirection: "column",
          gap: "16px",
        }}
      >
        {children}
      </div>
    </div>
  );
}

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);

  const collectionsResponse = await admin.graphql(
    `#graphql
      query CheckoutCustomisationCollections {
        collections(first: 100, sortKey: UPDATED_AT, reverse: true) {
          nodes {
            id
            title
          }
        }
      }
    `,
  );
  const collectionsJson = await collectionsResponse.json();
  const collections = collectionsJson?.data?.collections?.nodes ?? [];

  let storedPreference = null;
  try {
    const preferenceRows = await prisma.$queryRaw`
      SELECT
        "collectionId",
        "collectionTitle",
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
        "checkoutCollectionProductsJson",
        "checkoutPolicyCardsJson"
      FROM "Session"
      WHERE "shop" = ${session.shop} AND "isOnline" = false
      LIMIT 1
    `;
    storedPreference = Array.isArray(preferenceRows) ? preferenceRows[0] ?? null : null;
  } catch (error) {
    console.error("Failed to read saved collection preference:", error);
  }

  let collectionProducts = [];
  if (storedPreference?.collectionId) {
    try {
      const { getCheckoutCollectionProductsForShop } = await import(
        "../services/checkout-collection-products.server.js"
      );
      const live = await getCheckoutCollectionProductsForShop(session.shop, admin, {
        forceRefresh: true,
      });
      collectionProducts = Array.isArray(live.products) ? live.products : [];
    } catch (error) {
      console.error("Failed to backfill checkout collection cache:", error);
      try {
        const { parseCheckoutCollectionProducts } = await import(
          "../utils/checkout-collection-products.js"
        );
        collectionProducts = parseCheckoutCollectionProducts(
          storedPreference?.checkoutCollectionProductsJson,
        );
      } catch {
        collectionProducts = [];
      }
    }
  } else {
    try {
      const { parseCheckoutCollectionProducts } = await import(
        "../utils/checkout-collection-products.js"
      );
      collectionProducts = parseCheckoutCollectionProducts(
        storedPreference?.checkoutCollectionProductsJson,
      );
    } catch {
      collectionProducts = [];
    }
  }

  const lastTimeOffer = parseLastTimeOfferPreference(storedPreference?.checkoutLastTimeOfferJson);
  let productCatalog = [];
  try {
    productCatalog = await fetchLastTimeOfferProductCatalog(admin, 50);
    if (
      lastTimeOffer?.productId &&
      !productCatalog.some((product) => product.productId === lastTimeOffer.productId)
    ) {
      const savedProduct = await fetchLastTimeOfferProductById(admin, lastTimeOffer.productId);
      if (savedProduct) {
        productCatalog = [savedProduct, ...productCatalog];
      }
    }
  } catch (error) {
    console.error("Failed to load products for last time offer:", error);
  }

  const defaultName = splitDefaultStoreName(session.shop);

  return {
    collections,
    selectedCollectionId: storedPreference?.collectionId ?? "",
    selectedCollectionTitle: storedPreference?.collectionTitle ?? "",
    collectionProducts,
    heroSquareColor: storedPreference?.heroSquareColor ?? "#3B82F6",
    brandLeftText: storedPreference?.brandLeftText ?? defaultName.left,
    brandRightText: storedPreference?.brandRightText ?? defaultName.right,
    brandLeftColor: storedPreference?.brandLeftColor ?? "#111827",
    brandRightColor: storedPreference?.brandRightColor ?? "#1D4ED8",
    brandLeftWeight: String(storedPreference?.brandLeftWeight ?? 700),
    brandRightWeight: String(storedPreference?.brandRightWeight ?? 700),
    brandLogoMode: storedPreference?.brandLogoMode ?? "text",
    brandLogoDataUrl: storedPreference?.brandLogoDataUrl ?? "",
    checkoutPalette: storedPreference?.checkoutPalette ?? DEFAULT_CHECKOUT_PALETTE_ID,
    paletteOptions: CHECKOUT_PALETTE_IDS.map((id) => ({
      id,
      ...CHECKOUT_PALETTES[id],
    })),
    trustMarqueeItems: parseTrustMarqueePreference(storedPreference?.checkoutTrustMarqueeJson),
    trustMarqueeIconOptions: TRUST_MARQUEE_ICON_OPTIONS,
    lastTimeOffer,
    productCatalog,
    deliveryOptions: parseDeliveryOptionsPreference(storedPreference?.checkoutDeliveryOptionsJson),
    checkoutJourneyEnabled: parseCheckoutJourneyEnabled(storedPreference?.checkoutJourneyEnabled),
    reviewCard: parseCheckoutReviewCardPreference(storedPreference?.checkoutReviewCardJson),
    whatsappUpdatesEnabled: parseCheckoutWhatsappUpdatesEnabled(
      storedPreference?.checkoutWhatsappUpdatesEnabled,
    ),
    couponsEnabled: parseCheckoutCouponsEnabled(storedPreference?.checkoutCouponsEnabled),
    billingExtrasEnabled: parseCheckoutBillingExtrasEnabled(
      storedPreference?.checkoutBillingExtrasEnabled,
    ),
    skipOtpEnabled: parseCheckoutSkipOtpEnabled(storedPreference?.checkoutSkipOtpEnabled),
    skipMapmyindiaEnabled: parseCheckoutSkipMapmyindiaEnabled(
      storedPreference?.checkoutSkipMapmyindiaEnabled,
    ),
    policyCards: parseCheckoutPolicyCardsPreference(storedPreference?.checkoutPolicyCardsJson),
  };
};

export const action = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const formData = await request.formData();

  let existingPreference = null;
  try {
    const existingRows = await prisma.$queryRaw`
      SELECT
        "collectionId",
        "collectionTitle",
        "checkoutCollectionProductsJson",
        "checkoutLastTimeOfferJson",
        "brandLogoDataUrl"
      FROM "Session"
      WHERE "shop" = ${session.shop} AND "isOnline" = false
      LIMIT 1
    `;
    existingPreference = Array.isArray(existingRows) ? existingRows[0] ?? null : null;
  } catch (error) {
    console.error("Failed to read existing checkout preferences:", error);
  }

  const collectionIdFromForm = String(formData.get("collectionId") ?? "").trim();
  let selectedCollectionId = collectionIdFromForm || String(existingPreference?.collectionId ?? "").trim();
  let selectedCollectionTitle =
    String(formData.get("collectionTitle") ?? "").trim() ||
    String(existingPreference?.collectionTitle ?? "").trim();
  const heroSquareColor = String(formData.get("heroSquareColor") ?? "").trim() || "#3B82F6";
  const brandLeftText = String(formData.get("brandLeftText") ?? "").trim();
  const brandRightText = String(formData.get("brandRightText") ?? "").trim();
  const brandLeftColor = String(formData.get("brandLeftColor") ?? "").trim() || "#111827";
  const brandRightColor = String(formData.get("brandRightColor") ?? "").trim() || "#1D4ED8";
  const brandLeftWeight = Number(formData.get("brandLeftWeight") ?? 700);
  const brandRightWeight = Number(formData.get("brandRightWeight") ?? 700);
  const brandLogoMode = String(formData.get("brandLogoMode") ?? "text").trim() || "text";
  const checkoutPaletteRaw = String(formData.get("checkoutPalette") ?? DEFAULT_CHECKOUT_PALETTE_ID)
    .trim()
    .toLowerCase();
  const checkoutPalette = CHECKOUT_PALETTE_IDS.includes(checkoutPaletteRaw)
    ? checkoutPaletteRaw
    : DEFAULT_CHECKOUT_PALETTE_ID;
  const checkoutTrustMarqueeJson = serializeTrustMarqueePreference(
    buildTrustMarqueeItemsFromForm(formData),
  );

  let checkoutLastTimeOfferJson = existingPreference?.checkoutLastTimeOfferJson ?? null;
  const lastTimeOfferFromForm = formatLastTimeOfferFromForm(formData);
  if (lastTimeOfferFromForm?.productId) {
    try {
      const resolved = await resolveLastTimeOfferProductForSave(
        admin,
        lastTimeOfferFromForm.productId,
      );
      if (resolved) {
        checkoutLastTimeOfferJson = serializeLastTimeOfferPreference({
          ...resolved,
          discountPercent: lastTimeOfferFromForm.discountPercent,
        });
      }
    } catch (error) {
      console.error("Failed to resolve last time offer product:", error);
      return {
        success: false,
        error: "Could not load the selected offer product. Try again.",
      };
    }
  }

  let checkoutCollectionProductsJson = existingPreference?.checkoutCollectionProductsJson ?? null;
  const collectionChanged =
    Boolean(collectionIdFromForm) && collectionIdFromForm !== String(existingPreference?.collectionId ?? "");
  const cachedCollectionProducts = parseCheckoutCollectionProducts(checkoutCollectionProductsJson);
  const shouldRefreshCollectionCache =
    Boolean(selectedCollectionId) &&
    (collectionChanged || cachedCollectionProducts.length === 0 || Boolean(collectionIdFromForm));

  if (shouldRefreshCollectionCache) {
    try {
      const collectionProducts = await fetchCollectionProductsForCheckout(admin, selectedCollectionId);
      if (collectionProducts.length === 0) {
        return {
          success: false,
          error:
            "The selected collection has no products with images. Add products to the collection, then save again.",
        };
      }
      checkoutCollectionProductsJson = serializeCheckoutCollectionProducts(collectionProducts);
    } catch (error) {
      console.error("Failed to cache collection products:", error);
      const message = error instanceof Error ? error.message : String(error);
      return {
        success: false,
        error: `Could not load the selected collection products: ${message}`,
      };
    }
  } else if (!selectedCollectionId) {
    checkoutCollectionProductsJson = null;
  }

  const checkoutDeliveryOptionsJson = serializeDeliveryOptionsPreference(
    buildDeliveryOptionsFromForm(formData),
  );
  const checkoutJourneyEnabled = formData.get("checkoutJourneyEnabled") === "true";
  const checkoutWhatsappUpdatesEnabled =
    formData.get("checkoutWhatsappUpdatesEnabled") === "true";
  const checkoutCouponsEnabled = formData.get("checkoutCouponsEnabled") === "true";
  const checkoutBillingExtrasEnabled = formData.get("checkoutBillingExtrasEnabled") === "true";
  const checkoutSkipOtpEnabled = formData.get("checkoutSkipOtpEnabled") === "true";
  const checkoutSkipMapmyindiaEnabled =
    formData.get("checkoutSkipMapmyindiaEnabled") === "true";

  let reviewCardProfileImage = String(formData.get("reviewCardProfileImage") ?? "").trim();
  const uploadedReviewCardPfp = formData.get("reviewCardProfileFile");
  if (uploadedReviewCardPfp instanceof File && uploadedReviewCardPfp.size > 0) {
    if (!uploadedReviewCardPfp.type.startsWith("image/")) {
      return { success: false, error: "Please upload a valid profile photo." };
    }
    if (uploadedReviewCardPfp.size > 2 * 1024 * 1024) {
      return { success: false, error: "Profile photo should be less than 2MB." };
    }
    reviewCardProfileImage = await fileToDataUrl(uploadedReviewCardPfp);
  }

  const checkoutReviewCardJson = serializeCheckoutReviewCardPreference({
    ...buildCheckoutReviewCardFromForm(formData),
    profileImage: reviewCardProfileImage,
  });
  const checkoutPolicyCardsJson = serializeCheckoutPolicyCardsPreference(
    buildCheckoutPolicyCardsFromForm(formData),
  );

  const uploadedLogoFile = formData.get("brandLogoFile");

  let brandLogoDataUrl = existingPreference?.brandLogoDataUrl ?? null;
  try {
    if (!brandLogoDataUrl) {
    const existingRows = await prisma.$queryRaw`
      SELECT "brandLogoDataUrl"
      FROM "Session"
      WHERE "shop" = ${session.shop} AND "isOnline" = false
      LIMIT 1
    `;
    brandLogoDataUrl = Array.isArray(existingRows) ? existingRows[0]?.brandLogoDataUrl ?? null : null;
    }
  } catch (error) {
    console.error("Failed to read existing brand logo:", error);
  }

  if (uploadedLogoFile instanceof File && uploadedLogoFile.size > 0) {
    if (!uploadedLogoFile.type.startsWith("image/")) {
      return { success: false, error: "Please upload a valid image file." };
    }
    if (uploadedLogoFile.size > 2 * 1024 * 1024) {
      return { success: false, error: "Image size should be less than 2MB." };
    }
    brandLogoDataUrl = await fileToDataUrl(uploadedLogoFile);
  }

  const resolvedBrandLogoMode = brandLogoDataUrl ? "image" : brandLogoMode;

  try {
    const updateResult = await prisma.$executeRaw`
      UPDATE "Session"
      SET
        "collectionId" = ${selectedCollectionId || null},
        "collectionTitle" = ${selectedCollectionTitle || null},
        "checkoutCollectionProductsJson" = ${checkoutCollectionProductsJson},
        "heroSquareColor" = ${heroSquareColor},
        "brandLeftText" = ${brandLeftText || null},
        "brandRightText" = ${brandRightText || null},
        "brandLeftColor" = ${brandLeftColor},
        "brandRightColor" = ${brandRightColor},
        "brandLeftWeight" = ${Number.isFinite(brandLeftWeight) ? brandLeftWeight : 700},
        "brandRightWeight" = ${Number.isFinite(brandRightWeight) ? brandRightWeight : 700},
        "brandLogoMode" = ${resolvedBrandLogoMode},
        "brandLogoDataUrl" = ${brandLogoDataUrl},
        "checkoutPalette" = ${checkoutPalette},
        "checkoutTrustMarqueeJson" = ${checkoutTrustMarqueeJson},
        "checkoutLastTimeOfferJson" = ${checkoutLastTimeOfferJson},
        "checkoutDeliveryOptionsJson" = ${checkoutDeliveryOptionsJson},
        "checkoutJourneyEnabled" = ${checkoutJourneyEnabled},
        "checkoutReviewCardJson" = ${checkoutReviewCardJson},
        "checkoutWhatsappUpdatesEnabled" = ${checkoutWhatsappUpdatesEnabled},
        "checkoutCouponsEnabled" = ${checkoutCouponsEnabled},
        "checkoutBillingExtrasEnabled" = ${checkoutBillingExtrasEnabled},
        "checkoutSkipOtpEnabled" = ${checkoutSkipOtpEnabled},
        "checkoutSkipMapmyindiaEnabled" = ${checkoutSkipMapmyindiaEnabled},
        "checkoutPolicyCardsJson" = ${checkoutPolicyCardsJson}
      WHERE "shop" = ${session.shop} AND "isOnline" = false
    `;

    if (updateResult === 0) {
      return {
        success: false,
        error: "Could not find offline session row to save preference.",
      };
    }

    return { success: true };
  } catch (error) {
    console.error("Failed to save checkout customisation:", error);
    return {
      success: false,
      error: "Something went wrong while saving preference.",
    };
  }
};

export default function CheckoutCustomisationsPage() {
  const {
    collections,
    selectedCollectionId,
    collectionProducts: loaderCollectionProducts = [],
    heroSquareColor: initialSquareColor,
    brandLeftText: initialBrandLeftText,
    brandRightText: initialBrandRightText,
    brandLeftColor: initialBrandLeftColor,
    brandRightColor: initialBrandRightColor,
    brandLeftWeight: initialBrandLeftWeight,
    brandRightWeight: initialBrandRightWeight,
    brandLogoMode: initialBrandLogoMode,
    brandLogoDataUrl: initialBrandLogoDataUrl,
    checkoutPalette: initialCheckoutPalette,
    paletteOptions,
    trustMarqueeItems: initialTrustMarqueeItems,
    trustMarqueeIconOptions,
    lastTimeOffer: initialLastTimeOffer,
    productCatalog,
    deliveryOptions: initialDeliveryOptions,
    checkoutJourneyEnabled: initialCheckoutJourneyEnabled,
    reviewCard: initialReviewCard,
    whatsappUpdatesEnabled: initialWhatsappUpdatesEnabled,
    couponsEnabled: initialCouponsEnabled,
    billingExtrasEnabled: initialBillingExtrasEnabled,
    skipOtpEnabled: initialSkipOtpEnabled,
    skipMapmyindiaEnabled: initialSkipMapmyindiaEnabled,
    policyCards: initialPolicyCards,
  } = useLoaderData();
  const actionData = useActionData();
  const navigation = useNavigation();
  const shopify = useAppBridge();
  const isSaving = navigation.state === "submitting";
  const [collectionId, setCollectionId] = useState(selectedCollectionId);
  const [heroSquareColor, setHeroSquareColor] = useState(initialSquareColor);
  const [brandLeftText, setBrandLeftText] = useState(initialBrandLeftText);
  const [brandRightText, setBrandRightText] = useState(initialBrandRightText);
  const [brandLeftColor, setBrandLeftColor] = useState(initialBrandLeftColor);
  const [brandRightColor, setBrandRightColor] = useState(initialBrandRightColor);
  const [brandLeftWeight, setBrandLeftWeight] = useState(initialBrandLeftWeight);
  const [brandRightWeight, setBrandRightWeight] = useState(initialBrandRightWeight);
  const [brandLogoMode, setBrandLogoMode] = useState(initialBrandLogoMode);
  const [brandLogoPreviewDataUrl, setBrandLogoPreviewDataUrl] = useState(initialBrandLogoDataUrl);
  const [checkoutPalette, setCheckoutPalette] = useState(initialCheckoutPalette);
  const [trustMarqueeItems, setTrustMarqueeItems] = useState(initialTrustMarqueeItems);
  const [lastTimeOffer, setLastTimeOffer] = useState(initialLastTimeOffer);
  const [lastTimeOfferDiscountPercent, setLastTimeOfferDiscountPercent] = useState(
    String(initialLastTimeOffer?.discountPercent ?? 0),
  );
  const [deliveryOptions, setDeliveryOptions] = useState(initialDeliveryOptions);
  const [checkoutJourneyEnabled, setCheckoutJourneyEnabled] = useState(initialCheckoutJourneyEnabled);
  const [reviewCard, setReviewCard] = useState(initialReviewCard);
  const [reviewCardProfilePreview, setReviewCardProfilePreview] = useState(initialReviewCard.profileImage);
  const [whatsappUpdatesEnabled, setWhatsappUpdatesEnabled] = useState(initialWhatsappUpdatesEnabled);
  const [couponsEnabled, setCouponsEnabled] = useState(initialCouponsEnabled);
  const [billingExtrasEnabled, setBillingExtrasEnabled] = useState(initialBillingExtrasEnabled);
  const [skipOtpEnabled, setSkipOtpEnabled] = useState(initialSkipOtpEnabled);
  const [skipMapmyindiaEnabled, setSkipMapmyindiaEnabled] = useState(
    initialSkipMapmyindiaEnabled,
  );
  const [policyCards, setPolicyCards] = useState(initialPolicyCards.cards);
  const [expandedSections, setExpandedSections] = useState({
    theme: true,
    collection: false,
    trustMarquee: false,
    lastTimeOffer: false,
    deliveryOptions: false,
    checkoutFeatures: false,
    reviewCard: false,
    policyCards: false,
    brandBlock: false,
    skipOtp: false,
    skipMapmyindia: false,
  });
  const toggleSection = (sectionId) => {
    setExpandedSections((current) => ({
      ...current,
      [sectionId]: !current[sectionId],
    }));
  };
  const compactBrandName = `${brandLeftText}${brandRightText}`.replace(/\s+/g, "");
  const squareTextSize =
    compactBrandName.length > 14 ? "11px" : compactBrandName.length > 10 ? "13px" : "15px";
  const selectedTitle = useMemo(
    () => collections.find((collection) => collection.id === collectionId)?.title ?? "",
    [collections, collectionId],
  );

  const updateTrustMarqueeItem = (index, patch) => {
    setTrustMarqueeItems((current) =>
      current.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
    );
  };

  const updateDeliveryOption = (index, patch) => {
    setDeliveryOptions((current) =>
      parseDeliveryOptionsPreference({
        ...current,
        options: current.options.map((option, optionIndex) =>
          optionIndex === index ? { ...option, ...patch } : option,
        ),
      }),
    );
  };

  const updateInternationalDelivery = (patch) => {
    setDeliveryOptions((current) =>
      parseDeliveryOptionsPreference({
        ...current,
        international: { ...current.international, ...patch },
      }),
    );
  };

  const setDeliveryDefaultIndex = (index) => {
    setDeliveryOptions((current) =>
      parseDeliveryOptionsPreference({
        ...current,
        options: current.options.map((option, optionIndex) => ({
          ...option,
          isDefault: optionIndex === index,
          enabled: optionIndex === index ? true : option.enabled,
        })),
      }),
    );
  };

  const updatePolicyCard = (index, patch) => {
    setPolicyCards((current) =>
      current.map((card, cardIndex) => (cardIndex === index ? { ...card, ...patch } : card)),
    );
  };

  const deliveryPreviewOptions = useMemo(
    () => buildVisibleDeliveryOptionsForModal(deliveryOptions),
    [deliveryOptions],
  );

  const selectedPalette = paletteOptions.find((palette) => palette.id === checkoutPalette);
  const marqueePreviewGradient =
    selectedPalette?.gradientMarquee ||
    "linear-gradient(90deg, #b8ebe4 0%, #c6e9f4 52%, #c7dcff 100%)";
  const offerPreviewSurface = selectedPalette?.surfaceOffer || "#EAE3F8";

  const lastTimeOfferDiscountNumeric = Math.min(
    100,
    Math.max(0, Number(lastTimeOfferDiscountPercent) || 0),
  );
  const lastTimeOfferDiscountedMinor = lastTimeOffer
    ? computeLastTimeOfferDiscountedMinor(lastTimeOffer.unitPriceMinor, lastTimeOfferDiscountNumeric)
    : 0;

  const sectionSummaries = useMemo(
    () => {
      const oosCount = (loaderCollectionProducts || []).filter((item) =>
        isCheckoutCollectionProductOutOfStock(item),
      ).length;
      const collectionBase = selectedTitle || "No collection selected";
      const collectionSummary =
        !selectedTitle
          ? collectionBase
          : oosCount > 0
            ? `${collectionBase} · ${oosCount} out of stock`
            : `${collectionBase} · ${(loaderCollectionProducts || []).length} products`;
      return {
      theme: selectedPalette?.label ?? "Ocean Blue",
      collection: collectionSummary,
      trustMarquee: trustMarqueeItems.map((item) => item.text || "—").join(" · "),
      lastTimeOffer: lastTimeOffer
        ? `${lastTimeOffer.title} · ${lastTimeOfferDiscountNumeric}% off`
        : "No product selected",
      deliveryOptions: deliveryOptions.enabled
        ? `${deliveryPreviewOptions.length} option${deliveryPreviewOptions.length === 1 ? "" : "s"} enabled`
        : "Disabled",
      checkoutFeatures: [
        checkoutJourneyEnabled ? "View Journey" : null,
        whatsappUpdatesEnabled ? "WhatsApp" : null,
        couponsEnabled ? "Coupons" : null,
        billingExtrasEnabled ? "Gift & GST" : null,
      ]
        .filter(Boolean)
        .join(" · ") || "All optional cards hidden",
      reviewCard: `${formatReviewRatingLabel(reviewCard.rating)} · ${reviewCard.reviewerName || "Reviewer"}`,
      policyCards: policyCards.map((card) => card.title || "—").join(" · "),
      brandBlock:
        brandLogoMode === "image"
          ? "Image logo"
          : `${brandLeftText}${brandRightText}`.trim() || "Text logo",
      skipOtp: skipOtpEnabled ? "Enabled — no OTP step" : "Disabled — OTP required",
      skipMapmyindia: skipMapmyindiaEnabled
        ? "Enabled — no MapMyIndia maps"
        : "Disabled — map step on",
    };
    },
    [
      selectedPalette,
      selectedTitle,
      loaderCollectionProducts,
      trustMarqueeItems,
      lastTimeOffer,
      lastTimeOfferDiscountNumeric,
      deliveryOptions.enabled,
      deliveryPreviewOptions.length,
      checkoutJourneyEnabled,
      whatsappUpdatesEnabled,
      couponsEnabled,
      billingExtrasEnabled,
      reviewCard,
      policyCards,
      brandLogoMode,
      brandLeftText,
      brandRightText,
      skipOtpEnabled,
      skipMapmyindiaEnabled,
    ],
  );

  const selectLastTimeOfferProduct = (product) => {
    if (!product?.productId) return;
    setLastTimeOffer({
      ...product,
      discountPercent: lastTimeOfferDiscountNumeric,
    });
  };

  const openLastTimeOfferProductPicker = async () => {
    try {
      const selection = await shopify.resourcePicker({
        type: "product",
        multiple: false,
        selectionIds: lastTimeOffer?.productId ? [{ id: lastTimeOffer.productId }] : [],
      });
      if (!selection || !Array.isArray(selection) || selection.length === 0) return;

      const picked = selection[0];
      const variant = picked?.variants?.[0];
      if (!picked?.id || !variant?.id) return;

      const unitPriceMinor = Math.round(Number(variant.price || 0) * 100);
      if (unitPriceMinor <= 0) return;

      selectLastTimeOfferProduct({
        productId: String(picked.id),
        variantId: String(variant.id),
        variantNumericId: String(variant.id).replace(/\D/g, "") || String(variant.id),
        title: String(picked.title || "Product"),
        variantTitle: String(variant.title || "Default"),
        image:
          variant?.image?.originalSrc ||
          variant?.image?.url ||
          picked?.images?.[0]?.originalSrc ||
          picked?.images?.[0]?.url ||
          "",
        unitPriceMinor,
        discountPercent: lastTimeOfferDiscountNumeric,
      });
    } catch {
      // picker dismissed
    }
  };

  return (
    <s-page title="Checkout customisations">
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      <link
        href="https://fonts.googleapis.com/css2?family=Outfit:wght@100..900&display=swap"
        rel="stylesheet"
      />

        <s-paragraph>
        Configure checkout appearance and behaviour. Expand a section to edit it — your current
        selection is shown in each header.
        </s-paragraph>

        {actionData?.success && (
          <s-banner tone="success" heading="Saved">
          Checkout customisations saved successfully.
          </s-banner>
        )}

        {actionData?.error && (
          <s-banner tone="critical" heading="Save failed">
            {actionData.error}
          </s-banner>
        )}

      {!collectionId ? (
        <s-banner tone="warning" heading="Collection required">
          Select a collection below and save. Without it, checkout login and add-ons will not show your
          products.
        </s-banner>
      ) : null}

        <Form method="post" encType="multipart/form-data">
        <input type="hidden" name="checkoutPalette" value={checkoutPalette} />
        <input type="hidden" name="collectionTitle" value={selectedTitle} />

        <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginTop: "16px" }}>
          <CollapsibleSection
            title="Colour theme"
            summary={sectionSummaries.theme}
            expanded={expandedSections.theme}
            onToggle={() => toggleSection("theme")}
          >
            <p style={{ margin: 0, fontSize: "13px", color: "#6b7280", lineHeight: 1.45 }}>
              Applies to the checkout modal. Ocean Blue matches the current design.
            </p>
              <div
                role="radiogroup"
                aria-label="Checkout colour theme"
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))",
                  gap: "12px",
                  marginBottom: "8px",
                }}
              >
                {paletteOptions.map((palette) => {
                  const selected = checkoutPalette === palette.id;
                  return (
                    <label
                      key={palette.id}
                      style={{
                        display: "block",
                        cursor: isSaving ? "not-allowed" : "pointer",
                        border: selected ? "2px solid #111827" : "1px solid #e5e7eb",
                        borderRadius: "12px",
                        padding: "10px",
                        background: "#fff",
                      }}
                    >
                      <input
                        type="radio"
                        name="checkoutPaletteUi"
                        value={palette.id}
                        checked={selected}
                        onChange={() => setCheckoutPalette(palette.id)}
                        disabled={isSaving}
                        style={{ position: "absolute", opacity: 0, pointerEvents: "none" }}
                      />
                      <div
                        style={{
                          height: "28px",
                          borderRadius: "8px",
                          marginBottom: "8px",
                          background: palette.gradientMarquee,
                        }}
                      />
                      <div style={{ display: "flex", gap: "4px", marginBottom: "8px" }}>
                        {palette.preview.map((color) => (
                          <span
                            key={`${palette.id}-${color}`}
                            style={{
                              flex: 1,
                              height: "10px",
                              borderRadius: "999px",
                              background: color,
                            }}
                          />
                        ))}
                      </div>
                      <p style={{ margin: 0, fontSize: "13px", fontWeight: 700, color: "#111827" }}>
                        {palette.label}
                      </p>
                      <p style={{ margin: "4px 0 0", fontSize: "11px", color: "#6b7280", lineHeight: 1.35 }}>
                        {palette.description}
                      </p>
                    </label>
                  );
                })}
              </div>
          </CollapsibleSection>

          <CollapsibleSection
            title="Collection"
            summary={sectionSummaries.collection}
            expanded={expandedSections.collection}
            onToggle={() => toggleSection("collection")}
          >
            <p style={{ margin: 0, fontSize: "13px", color: "#6b7280", lineHeight: 1.45 }}>
              Choose the collection used for checkout content on the login screen.
            </p>
            <div>
              <label
                htmlFor="collectionId"
                style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}
              >
                Collection
              </label>
              <select
                id="collectionId"
                name="collectionId"
                value={collectionId}
                onChange={(event) => setCollectionId(event.target.value)}
                disabled={isSaving}
                required
                style={{
                  width: "100%",
                  maxWidth: "560px",
                  padding: "12px",
                  border: "1px solid #d1d5db",
                  borderRadius: "8px",
                  background: "white",
                  fontSize: "14px",
                }}
              >
                <option value="">Select a collection</option>
                {collections.map((collection) => (
                  <option key={collection.id} value={collection.id}>
                    {collection.title}
                  </option>
                ))}
              </select>
            </div>
            {loaderCollectionProducts.length > 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                <p style={{ margin: 0, fontSize: "13px", fontWeight: 600, color: "#111827" }}>
                  Collection products
                  {loaderCollectionProducts.some((item) =>
                    isCheckoutCollectionProductOutOfStock(item),
                  )
                    ? " — some are out of stock"
                    : ""}
                </p>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
                    gap: "10px",
                  }}
                >
                  {loaderCollectionProducts.map((item) => {
                    const oos = isCheckoutCollectionProductOutOfStock(item);
                    return (
                      <div
                        key={item.id}
                        style={{
                          display: "flex",
                          gap: "10px",
                          alignItems: "center",
                          padding: "10px",
                          borderRadius: "10px",
                          border: oos ? "1px solid #fca5a5" : "1px solid #e5e7eb",
                          background: oos ? "#fff7f7" : "#fff",
                        }}
                      >
                        {item.image ? (
                          <img
                            src={item.image}
                            alt=""
                            style={{
                              width: "44px",
                              height: "44px",
                              objectFit: "cover",
                              borderRadius: "8px",
                              flexShrink: 0,
                              opacity: oos ? 0.55 : 1,
                            }}
                          />
                        ) : null}
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <p
                            style={{
                              margin: 0,
                              fontSize: "13px",
                              fontWeight: 600,
                              color: "#111827",
                              lineHeight: 1.3,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                            title={item.title}
                          >
                            {item.title}
                          </p>
                          <p style={{ margin: "2px 0 0", fontSize: "11px", color: "#6b7280" }}>
                            {item.variant}
                          </p>
                          {oos ? (
                            <p
                              style={{
                                margin: "4px 0 0",
                                fontSize: "11px",
                                fontWeight: 700,
                                color: "#b91c1c",
                              }}
                            >
                              Out of stock
                            </p>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : collectionId ? (
              <p style={{ margin: 0, fontSize: "13px", color: "#6b7280" }}>
                Save to load products for this collection (stock status included).
              </p>
            ) : null}
          </CollapsibleSection>

          <CollapsibleSection
            title="Trust marquee"
            summary={sectionSummaries.trustMarquee}
            expanded={expandedSections.trustMarquee}
            onToggle={() => toggleSection("trustMarquee")}
          >
            <p style={{ margin: 0, fontSize: "13px", color: "#6b7280", lineHeight: 1.45 }}>
              Customise the three scrolling badges on the checkout main screen (icon + label).
            </p>

            {trustMarqueeItems.map((item, index) => (
              <div
                key={`trust-marquee-slot-${index}`}
                style={{
                  border: "1px solid #e5e7eb",
                  borderRadius: "12px",
                  padding: "14px",
                  background: "#fafafa",
                }}
              >
                <p style={{ margin: "0 0 10px", fontSize: "13px", fontWeight: 700, color: "#111827" }}>
                  Badge {index + 1}
                </p>
                <input type="hidden" name={`trustMarqueeAlt_${index}`} value={item.alt || ""} />
                <s-grid gap="base" columns="2">
                  <div>
                    <label
                      htmlFor={`trustMarqueeText_${index}`}
                      style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}
                    >
                      Label text
                    </label>
                    <input
                      id={`trustMarqueeText_${index}`}
                      name={`trustMarqueeText_${index}`}
                      value={item.text}
                      onChange={(event) => updateTrustMarqueeItem(index, { text: event.target.value })}
                      disabled={isSaving}
                      maxLength={48}
                      placeholder={DEFAULT_TRUST_MARQUEE_ITEMS[index]?.text ?? "YOUR TEXT"}
                      style={{
                        width: "100%",
                        padding: "12px",
                        border: "1px solid #d1d5db",
                        borderRadius: "8px",
                        fontSize: "14px",
                      }}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`trustMarqueeIcon_${index}`}
                      style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}
                    >
                      Icon
                    </label>
                    <select
                      id={`trustMarqueeIcon_${index}`}
                      name={`trustMarqueeIcon_${index}`}
                      value={item.icon}
                      onChange={(event) => {
                        const icon = event.target.value;
                        const option = trustMarqueeIconOptions.find((entry) => entry.icon === icon);
                        updateTrustMarqueeItem(index, {
                          icon,
                          alt: option?.alt ?? item.alt,
                        });
                      }}
                      disabled={isSaving}
                      style={{
                        width: "100%",
                        padding: "12px",
                        border: "1px solid #d1d5db",
                        borderRadius: "8px",
                        fontSize: "14px",
                        background: "white",
                      }}
                    >
                      {trustMarqueeIconOptions.map((option) => (
                        <option key={option.id} value={option.icon}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </s-grid>
                <div
                  style={{
                    marginTop: "10px",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "8px",
                    padding: "6px 10px",
                    borderRadius: "999px",
                    background: "#fff",
                    border: "1px solid #e5e7eb",
                  }}
                >
                  <img
                    src={item.icon}
                    alt=""
                    style={{ width: "14px", height: "14px", objectFit: "contain", display: "block" }}
                  />
                  <span style={{ fontSize: "10px", fontWeight: 700, color: "#334155", letterSpacing: "0.35px" }}>
                    {(item.text || "YOUR TEXT").toUpperCase()}
                  </span>
                </div>
              </div>
            ))}

            <div
              style={{
                overflow: "hidden",
                borderRadius: "10px",
                background: marqueePreviewGradient,
                padding: "9px 0",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  width: "max-content",
                  animation: "checkoutTrustMarqueePreview 18s linear infinite",
                }}
              >
                {[...trustMarqueeItems, ...trustMarqueeItems].map((item, index) => (
                  <div
                    key={`trust-marquee-preview-${item.text}-${index}`}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "8px",
                      marginRight: "8px",
                      flexShrink: 0,
                    }}
                  >
                    <img
                      src={item.icon}
                      alt=""
                      style={{ width: "14px", height: "14px", objectFit: "contain", display: "block", opacity: 0.86 }}
                    />
                    <span
                      style={{
                        fontSize: "10px",
                        color: "#334155",
                        fontWeight: 700,
                        letterSpacing: "0.35px",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {(item.text || "").toUpperCase()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <style>{`
              @keyframes checkoutTrustMarqueePreview {
                0% { transform: translateX(0); }
                100% { transform: translateX(-50%); }
              }
            `}</style>
          </CollapsibleSection>

          <CollapsibleSection
            title="Last time offer"
            summary={sectionSummaries.lastTimeOffer}
            expanded={expandedSections.lastTimeOffer}
            onToggle={() => toggleSection("lastTimeOffer")}
          >
            <p style={{ margin: 0, fontSize: "13px", color: "#6b7280", lineHeight: 1.45 }}>
              Pick the upsell product and discount shown on the checkout main screen. Customers see the
              original price struck through with the discounted price.
            </p>

            <input type="hidden" name="lastTimeOfferProductId" value={lastTimeOffer?.productId || ""} />
            <input type="hidden" name="lastTimeOfferVariantId" value={lastTimeOffer?.variantId || ""} />
            <input
              type="hidden"
              name="lastTimeOfferVariantNumericId"
              value={lastTimeOffer?.variantNumericId || ""}
            />
            <input type="hidden" name="lastTimeOfferTitle" value={lastTimeOffer?.title || ""} />
            <input type="hidden" name="lastTimeOfferVariantTitle" value={lastTimeOffer?.variantTitle || ""} />
            <input type="hidden" name="lastTimeOfferImage" value={lastTimeOffer?.image || ""} />
            <input
              type="hidden"
              name="lastTimeOfferUnitPriceMinor"
              value={lastTimeOffer?.unitPriceMinor ?? ""}
            />
            <input
              type="hidden"
              name="lastTimeOfferDiscountPercent"
              value={String(lastTimeOfferDiscountNumeric)}
            />

            <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
              <button
                type="button"
                disabled={isSaving}
                onClick={openLastTimeOfferProductPicker}
                style={{
                  padding: "8px 14px",
                  fontSize: "13px",
                  fontWeight: 600,
                  borderRadius: "8px",
                  border: "1px solid #c9cccf",
                  background: "#fff",
                  cursor: isSaving ? "not-allowed" : "pointer",
                }}
              >
                Browse all products
              </button>
              {lastTimeOffer ? (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setLastTimeOffer(null)}
                  style={{
                    padding: "8px 14px",
                    fontSize: "13px",
                    fontWeight: 600,
                    borderRadius: "8px",
                    border: "1px solid #fca5a5",
                    background: "#fff",
                    color: "#b91c1c",
                    cursor: isSaving ? "not-allowed" : "pointer",
                  }}
                >
                  Clear selection
                </button>
              ) : null}
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))",
                gap: "12px",
                maxWidth: "860px",
              }}
            >
              {productCatalog.map((product) => {
                const selected = lastTimeOffer?.productId === product.productId;
                return (
                  <button
                    key={product.productId}
                    type="button"
                    disabled={isSaving}
                    onClick={() => selectLastTimeOfferProduct(product)}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "stretch",
                      textAlign: "left",
                      padding: "10px",
                      borderRadius: "12px",
                      border: selected ? "2px solid #111827" : "1px solid #e5e7eb",
                      background: selected ? "#f9fafb" : "#fff",
                      cursor: isSaving ? "not-allowed" : "pointer",
                    }}
                  >
                    <div
                      style={{
                        width: "100%",
                        aspectRatio: "1",
                        borderRadius: "10px",
                        overflow: "hidden",
                        background: "#f3f4f6",
                        marginBottom: "8px",
                      }}
                    >
                      {product.image ? (
                        <img
                          src={product.image}
                          alt={product.title}
                          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                        />
                      ) : null}
                    </div>
                    <p
                      style={{
                        margin: 0,
                        fontSize: "12px",
                        fontWeight: 600,
                        color: "#111827",
                        lineHeight: 1.3,
                        display: "-webkit-box",
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: "vertical",
                        overflow: "hidden",
                      }}
                    >
                      {product.title}
                    </p>
                    <p style={{ margin: "4px 0 0", fontSize: "11px", color: "#6b7280" }}>
                      {formatInrFromMinor(product.unitPriceMinor)}
                    </p>
                  </button>
                );
              })}
            </div>

            <div style={{ maxWidth: "280px" }}>
              <label
                htmlFor="lastTimeOfferDiscountPercentUi"
                style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}
              >
                Discount (%)
              </label>
              <input
                id="lastTimeOfferDiscountPercentUi"
                type="number"
                min="0"
                max="100"
                step="1"
                value={lastTimeOfferDiscountPercent}
                onChange={(event) => {
                  setLastTimeOfferDiscountPercent(event.target.value);
                  if (lastTimeOffer) {
                    setLastTimeOffer((current) => ({
                      ...current,
                      discountPercent: Math.min(
                        100,
                        Math.max(0, Number(event.target.value) || 0),
                      ),
                    }));
                  }
                }}
                disabled={isSaving || !lastTimeOffer}
                style={{
                  width: "100%",
                  padding: "12px",
                  border: "1px solid #d1d5db",
                  borderRadius: "8px",
                  fontSize: "14px",
                }}
              />
            </div>

            {lastTimeOffer ? (
              <div
                style={{
                  maxWidth: "420px",
                  background: "#ffffff",
                  borderRadius: "22px",
                  padding: "12px 8px",
                  border: "1px solid #e5e7eb",
                }}
              >
                <p style={{ margin: "0 0 10px", fontSize: "17px", color: "#1f2937", fontWeight: 700 }}>
                  Last time offer!
                </p>
                <div
                  style={{
                    background: offerPreviewSurface,
                    borderRadius: "18px",
                    padding: "10px",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "10px",
                      background: "#ffffff",
                      borderRadius: "16px",
                      padding: "8px",
                    }}
                  >
                    <div
                      style={{
                        width: "64px",
                        height: "64px",
                        borderRadius: "14px",
                        background: "#f3f4f6",
                        overflow: "hidden",
                        flexShrink: 0,
                      }}
                    >
                      {lastTimeOffer.image ? (
                        <img
                          src={lastTimeOffer.image}
                          alt={lastTimeOffer.title}
                          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                        />
                      ) : null}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ margin: 0, fontSize: "12px", lineHeight: 1.2, color: "#1f2937", fontWeight: 600 }}>
                        {lastTimeOffer.title}
                      </p>
                      <p style={{ margin: "4px 0 0", fontSize: "11px", color: "#6b7280", fontWeight: 500 }}>
                        {lastTimeOffer.variantTitle}
                      </p>
                      <p style={{ margin: "4px 0 0", display: "flex", alignItems: "center", gap: "6px" }}>
                        <span style={{ fontSize: "13px", color: "#111827", fontWeight: 700 }}>
                          {formatInrFromMinor(lastTimeOfferDiscountedMinor)}
                        </span>
                        {lastTimeOfferDiscountNumeric > 0 ? (
                          <span
                            style={{
                              fontSize: "11px",
                              color: "#9ca3af",
                              textDecoration: "line-through",
                              fontWeight: 600,
                            }}
                          >
                            {formatInrFromMinor(lastTimeOffer.unitPriceMinor)}
                          </span>
                        ) : null}
                      </p>
                    </div>
                    <span
                      style={{
                        width: "74px",
                        height: "34px",
                        borderRadius: "10px",
                        border: "1px solid #3f8f3f",
                        background: "#ffffff",
                        color: "#2f7d32",
                        fontSize: "13px",
                        fontWeight: 700,
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      ADD
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <p style={{ margin: 0, fontSize: "13px", color: "#6b7280" }}>
                Select a product to preview the offer card.
              </p>
            )}
          </CollapsibleSection>

          <CollapsibleSection
            title="Delivery options"
            summary={sectionSummaries.deliveryOptions}
            expanded={expandedSections.deliveryOptions}
            onToggle={() => toggleSection("deliveryOptions")}
          >
            <p style={{ margin: 0, fontSize: "13px", color: "#6b7280", lineHeight: 1.45 }}>
              Configure the Standard / Express / Premium delivery picker on the checkout main screen. Arrival
              dates auto-sync from the day count. Shipping in the footer uses the selected option price.
            </p>

            <input
              type="hidden"
              name="deliveryOptionsEnabled"
              value={deliveryOptions.enabled ? "true" : "false"}
            />
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                padding: "12px 14px",
                border: "1px solid #e5e7eb",
                borderRadius: "12px",
                background: "#fff",
                maxWidth: "420px",
                cursor: isSaving ? "not-allowed" : "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={deliveryOptions.enabled}
                onChange={(event) =>
                  setDeliveryOptions((current) =>
                    parseDeliveryOptionsPreference({ ...current, enabled: event.target.checked }),
                  )
                }
                disabled={isSaving}
              />
              <span style={{ fontSize: "14px", fontWeight: 600, color: "#111827" }}>
                Enable delivery options in checkout
              </span>
            </label>

            {deliveryOptions.options.map((option, index) => (
              <div
                key={`delivery-option-slot-${DELIVERY_OPTION_SLOT_IDS[index]}`}
                style={{
                  border: "1px solid #e5e7eb",
                  borderRadius: "12px",
                  padding: "14px",
                  background: option.enabled ? "#fafafa" : "#f3f4f6",
                  opacity: deliveryOptions.enabled ? 1 : 0.72,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "12px",
                    marginBottom: "12px",
                    flexWrap: "wrap",
                  }}
                >
                  <p style={{ margin: 0, fontSize: "13px", fontWeight: 700, color: "#111827" }}>
                    Option {index + 1} · {DELIVERY_OPTION_SLOT_IDS[index]}
                  </p>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
                    <input
                      type="radio"
                      name="deliveryOptionDefaultIndex"
                      value={String(index)}
                      checked={option.isDefault}
                      onChange={() => setDeliveryDefaultIndex(index)}
                      disabled={isSaving || !deliveryOptions.enabled || !option.enabled}
                    />
                    Default selected
                  </label>
                </div>

                <input
                  type="hidden"
                  name={`deliveryOption_${index}_enabled`}
                  value={option.enabled ? "true" : "false"}
                />
                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "8px",
                    marginBottom: "12px",
                    fontSize: "13px",
                    cursor: isSaving ? "not-allowed" : "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={option.enabled}
                    onChange={(event) => updateDeliveryOption(index, { enabled: event.target.checked })}
                    disabled={isSaving || !deliveryOptions.enabled}
                  />
                  Show this option in checkout
                </label>

                <s-grid gap="base" columns="2">
                  <div>
                    <label
                      htmlFor={`deliveryOption_${index}_name`}
                      style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}
                    >
                      Name
                    </label>
                    <input
                      id={`deliveryOption_${index}_name`}
                      name={`deliveryOption_${index}_name`}
                      value={option.name}
                      onChange={(event) => updateDeliveryOption(index, { name: event.target.value })}
                      disabled={isSaving || !deliveryOptions.enabled}
                      maxLength={40}
                      style={{
                        width: "100%",
                        padding: "12px",
                        border: "1px solid #d1d5db",
                        borderRadius: "8px",
                        fontSize: "14px",
                      }}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`deliveryOption_${index}_badge`}
                      style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}
                    >
                      Badge (optional)
                    </label>
                    <input
                      id={`deliveryOption_${index}_badge`}
                      name={`deliveryOption_${index}_badge`}
                      value={option.badge}
                      onChange={(event) => updateDeliveryOption(index, { badge: event.target.value })}
                      disabled={isSaving || !deliveryOptions.enabled}
                      maxLength={24}
                      placeholder="e.g. Fastest"
                      style={{
                        width: "100%",
                        padding: "12px",
                        border: "1px solid #d1d5db",
                        borderRadius: "8px",
                        fontSize: "14px",
                      }}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`deliveryOption_${index}_addDays`}
                      style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}
                    >
                      Delivery time (days)
                    </label>
                    <input
                      id={`deliveryOption_${index}_addDays`}
                      name={`deliveryOption_${index}_addDays`}
                      type="number"
                      min="1"
                      max="60"
                      step="1"
                      value={option.addDays}
                      onChange={(event) =>
                        updateDeliveryOption(index, { addDays: Number(event.target.value) || 1 })
                      }
                      disabled={isSaving || !deliveryOptions.enabled}
                      style={{
                        width: "100%",
                        padding: "12px",
                        border: "1px solid #d1d5db",
                        borderRadius: "8px",
                        fontSize: "14px",
                      }}
                    />
                    <p style={{ margin: "6px 0 0", fontSize: "11px", color: "#6b7280" }}>
                      Arrives {formatArrivalPreview(option.addDays)} · {formatDeliveryOptionDayCaption(option.addDays)}
                    </p>
                  </div>
                  <div>
                    <label
                      htmlFor={`deliveryOption_${index}_priceRupees`}
                      style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}
                    >
                      Additional price (₹)
                    </label>
                    <input
                      id={`deliveryOption_${index}_priceRupees`}
                      name={`deliveryOption_${index}_priceRupees`}
                      type="number"
                      min="0"
                      step="1"
                      value={option.priceMinor > 0 ? String(option.priceMinor / 100) : "0"}
                      onChange={(event) =>
                        updateDeliveryOption(index, {
                          priceMinor: Math.max(0, Math.round(Number(event.target.value || 0) * 100)),
                        })
                      }
                      disabled={isSaving || !deliveryOptions.enabled}
                      style={{
                        width: "100%",
                        padding: "12px",
                        border: "1px solid #d1d5db",
                        borderRadius: "8px",
                        fontSize: "14px",
                      }}
                    />
                    <p style={{ margin: "6px 0 0", fontSize: "11px", color: "#6b7280" }}>
                      Checkout label: {formatDeliveryOptionPriceText(option.priceMinor)}
                    </p>
                  </div>
                </s-grid>
              </div>
            ))}

            {(() => {
              const intl = deliveryOptions.international;
              const inputStyle = {
                width: "100%",
                padding: "12px",
                border: "1px solid #d1d5db",
                borderRadius: "8px",
                fontSize: "14px",
              };
              const labelStyle = { display: "block", marginBottom: "8px", fontWeight: 600 };
              const hintStyle = { margin: "6px 0 0", fontSize: "11px", color: "#6b7280" };
              const rupees = (minor) => (minor > 0 ? String(minor / 100) : "0");
              const exampleMinor = (subtotalRupees) =>
                formatDeliveryOptionPriceText(computeInternationalShippingMinor(intl, subtotalRupees * 100));
              return (
                <div
                  style={{
                    border: "1px solid #e5e7eb",
                    borderRadius: "12px",
                    padding: "14px",
                    background: intl.enabled ? "#fafafa" : "#f3f4f6",
                  }}
                >
                  <input type="hidden" name="intlDelivery_enabled" value={intl.enabled ? "true" : "false"} />
                  <input type="hidden" name="intlDelivery_name" value={intl.name} />
                  <input type="hidden" name="intlDelivery_badge" value={intl.badge} />
                  <input type="hidden" name="intlDelivery_addDays" value={String(intl.addDays)} />
                  <input type="hidden" name="intlDelivery_pricingMode" value={intl.pricingMode} />
                  <input type="hidden" name="intlDelivery_fixedRupees" value={rupees(intl.fixedPriceMinor)} />
                  <input type="hidden" name="intlDelivery_percent" value={String(intl.percent)} />
                  <input type="hidden" name="intlDelivery_minRupees" value={rupees(intl.minPriceMinor)} />

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "12px",
                      marginBottom: "12px",
                      flexWrap: "wrap",
                    }}
                  >
                    <p style={{ margin: 0, fontSize: "13px", fontWeight: 700, color: "#111827" }}>
                      Option 4 · international
                    </p>
                    <span style={{ fontSize: "12px", color: "#6b7280" }}>
                      Only option for non-India (+91) numbers · selected by default
                    </span>
                  </div>
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "8px",
                      marginBottom: "12px",
                      fontSize: "13px",
                      cursor: isSaving ? "not-allowed" : "pointer",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={intl.enabled}
                      onChange={(event) => updateInternationalDelivery({ enabled: event.target.checked })}
                      disabled={isSaving}
                    />
                    Show this option to international shoppers
                  </label>

                  <s-grid gap="base" columns="2">
                    <div>
                      <label htmlFor="intlDelivery_nameInput" style={labelStyle}>
                        Name
                      </label>
                      <input
                        id="intlDelivery_nameInput"
                        value={intl.name}
                        onChange={(event) => updateInternationalDelivery({ name: event.target.value })}
                        disabled={isSaving}
                        maxLength={40}
                        style={inputStyle}
                      />
                    </div>
                    <div>
                      <label htmlFor="intlDelivery_badgeInput" style={labelStyle}>
                        Badge (optional)
                      </label>
                      <input
                        id="intlDelivery_badgeInput"
                        value={intl.badge}
                        onChange={(event) => updateInternationalDelivery({ badge: event.target.value })}
                        disabled={isSaving}
                        maxLength={24}
                        placeholder="e.g. Worldwide"
                        style={inputStyle}
                      />
                    </div>
                    <div>
                      <label htmlFor="intlDelivery_addDaysInput" style={labelStyle}>
                        Delivery time (days)
                      </label>
                      <input
                        id="intlDelivery_addDaysInput"
                        type="number"
                        min="1"
                        max="60"
                        step="1"
                        value={intl.addDays}
                        onChange={(event) =>
                          updateInternationalDelivery({ addDays: Number(event.target.value) || 1 })
                        }
                        disabled={isSaving}
                        style={inputStyle}
                      />
                      <p style={hintStyle}>
                        Arrives {formatArrivalPreview(intl.addDays)} · {formatDeliveryOptionDayCaption(intl.addDays)}
                      </p>
                    </div>
                    <div>
                      <label htmlFor="intlDelivery_pricingModeInput" style={labelStyle}>
                        Shipping charge
                      </label>
                      <select
                        id="intlDelivery_pricingModeInput"
                        value={intl.pricingMode}
                        onChange={(event) => updateInternationalDelivery({ pricingMode: event.target.value })}
                        disabled={isSaving}
                        style={{ ...inputStyle, background: "#ffffff" }}
                      >
                        <option value="percent">% of cart total, with a minimum</option>
                        <option value="fixed">Fixed amount</option>
                      </select>
                    </div>
                    {intl.pricingMode === "fixed" ? (
                      <div>
                        <label htmlFor="intlDelivery_fixedInput" style={labelStyle}>
                          Fixed price (₹)
                        </label>
                        <input
                          id="intlDelivery_fixedInput"
                          type="number"
                          min="0"
                          step="1"
                          value={rupees(intl.fixedPriceMinor)}
                          onChange={(event) =>
                            updateInternationalDelivery({
                              fixedPriceMinor: Math.max(0, Math.round(Number(event.target.value || 0) * 100)),
                            })
                          }
                          disabled={isSaving}
                          style={inputStyle}
                        />
                      </div>
                    ) : (
                      <>
                        <div>
                          <label htmlFor="intlDelivery_percentInput" style={labelStyle}>
                            % of cart total
                          </label>
                          <input
                            id="intlDelivery_percentInput"
                            type="number"
                            min="0"
                            step="0.5"
                            value={String(intl.percent)}
                            onChange={(event) =>
                              updateInternationalDelivery({ percent: Number(event.target.value || 0) })
                            }
                            disabled={isSaving}
                            style={inputStyle}
                          />
                        </div>
                        <div>
                          <label htmlFor="intlDelivery_minInput" style={labelStyle}>
                            Minimum charge (₹)
                          </label>
                          <input
                            id="intlDelivery_minInput"
                            type="number"
                            min="0"
                            step="1"
                            value={rupees(intl.minPriceMinor)}
                            onChange={(event) =>
                              updateInternationalDelivery({
                                minPriceMinor: Math.max(0, Math.round(Number(event.target.value || 0) * 100)),
                              })
                            }
                            disabled={isSaving}
                            style={inputStyle}
                          />
                        </div>
                      </>
                    )}
                  </s-grid>
                  <p style={{ ...hintStyle, marginTop: "10px" }}>
                    Example: cart ₹5,000 → {exampleMinor(5000)} · ₹10,000 → {exampleMinor(10000)} · ₹40,000 →{" "}
                    {exampleMinor(40000)}
                  </p>
                </div>
              );
            })()}

            {deliveryOptions.enabled && deliveryPreviewOptions.length > 0 ? (
              <div
                style={{
                  maxWidth: "520px",
                  border: "1px solid #e5e7eb",
                  borderRadius: "14px",
                  padding: "12px",
                  background: "#fff",
                }}
              >
                <p style={{ margin: "0 0 10px", fontSize: "13px", fontWeight: 700, color: "#111827" }}>
                  Preview
                </p>
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  {deliveryPreviewOptions.map((option) => (
                    <div
                      key={`delivery-preview-${option.id}`}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "12px",
                        padding: "10px 12px",
                        borderRadius: "12px",
                        background: option.isDefault ? "#eef2ff" : "#f8fafc",
                        border: option.isDefault ? "1px solid #c7d2fe" : "1px solid #e5e7eb",
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                          <span style={{ fontSize: "13px", fontWeight: 700, color: "#111827" }}>
                            {option.label}
                          </span>
                          {option.badge ? (
                            <span
                              style={{
                                fontSize: "10px",
                                fontWeight: 700,
                                color: "#0f7669",
                                background: "#ccfbf1",
                                borderRadius: "999px",
                                padding: "3px 8px",
                              }}
                            >
                              {option.badge}
                            </span>
                          ) : null}
                          {option.isDefault ? (
                            <span style={{ fontSize: "10px", color: "#4338ca", fontWeight: 700 }}>Default</span>
                          ) : null}
                        </div>
                        <p style={{ margin: "4px 0 0", fontSize: "11px", color: "#64748b" }}>
                          {option.dayCaption} · arrives {formatArrivalPreview(option.addDays)}
                        </p>
                      </div>
                      <span style={{ fontSize: "13px", fontWeight: 700, color: "#0f172a", flexShrink: 0 }}>
                        {option.priceText}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </CollapsibleSection>

          <CollapsibleSection
            title="Checkout cards"
            summary={sectionSummaries.checkoutFeatures}
            expanded={expandedSections.checkoutFeatures}
            onToggle={() => toggleSection("checkoutFeatures")}
          >
            <p style={{ margin: 0, fontSize: "13px", color: "#6b7280", lineHeight: 1.45 }}>
              Toggle optional blocks on the checkout main screen.
            </p>

            <div>
              <p style={{ margin: "0 0 8px", fontSize: "13px", fontWeight: 700, color: "#111827" }}>
                View Journey
              </p>
              <p style={{ margin: "0 0 10px", fontSize: "12px", color: "#6b7280", lineHeight: 1.45 }}>
                Show or hide the View Journey button on the order summary shipping strip.
              </p>
            <input
              type="hidden"
              name="checkoutJourneyEnabled"
              value={checkoutJourneyEnabled ? "true" : "false"}
            />
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                padding: "12px 14px",
                border: "1px solid #e5e7eb",
                borderRadius: "12px",
                background: "#fff",
                maxWidth: "420px",
                cursor: isSaving ? "not-allowed" : "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={checkoutJourneyEnabled}
                onChange={(event) => setCheckoutJourneyEnabled(event.target.checked)}
                disabled={isSaving}
              />
              <span style={{ fontSize: "14px", fontWeight: 600, color: "#111827" }}>
                Show View Journey button
              </span>
            </label>
            </div>

            <div>
              <p style={{ margin: "0 0 8px", fontSize: "13px", fontWeight: 700, color: "#111827" }}>
                WhatsApp updates
              </p>
              <p style={{ margin: "0 0 10px", fontSize: "12px", color: "#6b7280", lineHeight: 1.45 }}>
                Show or hide the WhatsApp order updates toggle card below the review block.
              </p>
              <input
                type="hidden"
                name="checkoutWhatsappUpdatesEnabled"
                value={whatsappUpdatesEnabled ? "true" : "false"}
              />
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  padding: "12px 14px",
                  border: "1px solid #e5e7eb",
                  borderRadius: "12px",
                  background: "#fff",
                  maxWidth: "420px",
                  cursor: isSaving ? "not-allowed" : "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={whatsappUpdatesEnabled}
                  onChange={(event) => setWhatsappUpdatesEnabled(event.target.checked)}
                  disabled={isSaving}
                />
                <span style={{ fontSize: "14px", fontWeight: 600, color: "#111827" }}>
                  Show WhatsApp updates card
                </span>
              </label>
            </div>

            <div>
              <p style={{ margin: "0 0 8px", fontSize: "13px", fontWeight: 700, color: "#111827" }}>
                Coupons
              </p>
              <p style={{ margin: "0 0 10px", fontSize: "12px", color: "#6b7280", lineHeight: 1.45 }}>
                Show or hide the coupons card on the checkout main screen.
              </p>
              <input
                type="hidden"
                name="checkoutCouponsEnabled"
                value={couponsEnabled ? "true" : "false"}
              />
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  padding: "12px 14px",
                  border: "1px solid #e5e7eb",
                  borderRadius: "12px",
                  background: "#fff",
                  maxWidth: "420px",
                  cursor: isSaving ? "not-allowed" : "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={couponsEnabled}
                  onChange={(event) => setCouponsEnabled(event.target.checked)}
                  disabled={isSaving}
                />
                <span style={{ fontSize: "14px", fontWeight: 600, color: "#111827" }}>
                  Show coupons card
                </span>
              </label>
            </div>

            <div>
              <p style={{ margin: "0 0 8px", fontSize: "13px", fontWeight: 700, color: "#111827" }}>
                Gift packaging &amp; GST bill
              </p>
              <p style={{ margin: "0 0 10px", fontSize: "12px", color: "#6b7280", lineHeight: 1.45 }}>
                Show or hide the swipeable gift packaging and GST bill card below add-ons.
              </p>
              <input
                type="hidden"
                name="checkoutBillingExtrasEnabled"
                value={billingExtrasEnabled ? "true" : "false"}
              />
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  padding: "12px 14px",
                  border: "1px solid #e5e7eb",
                  borderRadius: "12px",
                  background: "#fff",
                  maxWidth: "420px",
                  cursor: isSaving ? "not-allowed" : "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={billingExtrasEnabled}
                  onChange={(event) => setBillingExtrasEnabled(event.target.checked)}
                  disabled={isSaving}
                />
                <span style={{ fontSize: "14px", fontWeight: 600, color: "#111827" }}>
                  Show gift packaging &amp; GST bill card
                </span>
              </label>
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            title="Review card"
            summary={sectionSummaries.reviewCard}
            expanded={expandedSections.reviewCard}
            onToggle={() => toggleSection("reviewCard")}
          >
            <p style={{ margin: 0, fontSize: "13px", color: "#6b7280", lineHeight: 1.45 }}>
              Customise the social proof block below the order summary on the checkout main screen.
            </p>

            <input type="hidden" name="reviewCardProfileImage" value={reviewCardProfilePreview || ""} />
            <s-grid gap="base" columns="2">
              <div>
                <label htmlFor="reviewCardRating" style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}>
                  Rating (x/5)
                </label>
                <input
                  id="reviewCardRating"
                  name="reviewCardRating"
                  type="number"
                  min="0"
                  max="5"
                  step="0.1"
                  value={reviewCard.rating}
                  onChange={(event) =>
                    setReviewCard((current) => ({
                      ...current,
                      rating: Math.min(5, Math.max(0, Number(event.target.value) || 0)),
                    }))
                  }
                  disabled={isSaving}
                  style={{
                    width: "100%",
                    padding: "12px",
                    border: "1px solid #d1d5db",
                    borderRadius: "8px",
                    fontSize: "14px",
                  }}
                />
              </div>
              <div>
                <label htmlFor="reviewCardReviewCount" style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}>
                  Verified reviews count
                </label>
                <input
                  id="reviewCardReviewCount"
                  name="reviewCardReviewCount"
                  type="number"
                  min="0"
                  step="1"
                  value={reviewCard.reviewCount}
                  onChange={(event) =>
                    setReviewCard((current) => ({
                      ...current,
                      reviewCount: Math.max(0, Math.round(Number(event.target.value) || 0)),
                    }))
                  }
                  disabled={isSaving}
                  style={{
                    width: "100%",
                    padding: "12px",
                    border: "1px solid #d1d5db",
                    borderRadius: "8px",
                    fontSize: "14px",
                  }}
                />
              </div>
            </s-grid>

            <div>
              <label htmlFor="reviewCardStatement" style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}>
                Statement
              </label>
              <textarea
                id="reviewCardStatement"
                name="reviewCardStatement"
                value={reviewCard.statement}
                onChange={(event) =>
                  setReviewCard((current) => ({ ...current, statement: event.target.value }))
                }
                disabled={isSaving}
                maxLength={240}
                rows={3}
                style={{
                  width: "100%",
                  maxWidth: "560px",
                  padding: "12px",
                  border: "1px solid #d1d5db",
                  borderRadius: "8px",
                  fontSize: "14px",
                  fontFamily: "inherit",
                  resize: "vertical",
                }}
              />
            </div>

            <div>
              <label htmlFor="reviewCardReviewerName" style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}>
                Reviewer name
              </label>
              <input
                id="reviewCardReviewerName"
                name="reviewCardReviewerName"
                value={reviewCard.reviewerName}
                onChange={(event) =>
                  setReviewCard((current) => ({ ...current, reviewerName: event.target.value }))
                }
                disabled={isSaving}
                maxLength={80}
                style={{
                  width: "100%",
                  maxWidth: "560px",
                  padding: "12px",
                  border: "1px solid #d1d5db",
                  borderRadius: "8px",
                  fontSize: "14px",
                }}
              />
            </div>

            <div>
              <label htmlFor="reviewCardProfileFile" style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}>
                Profile photo
              </label>
              <input
                id="reviewCardProfileFile"
                name="reviewCardProfileFile"
                type="file"
                accept="image/*"
                disabled={isSaving}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = () => {
                    if (typeof reader.result === "string") {
                      setReviewCardProfilePreview(reader.result);
                    }
                  };
                  reader.readAsDataURL(file);
                }}
                style={{
                  width: "100%",
                  maxWidth: "560px",
                  padding: "12px",
                  border: "1px solid #d1d5db",
                  borderRadius: "8px",
                  background: "white",
                }}
              />
            </div>

            <div
              style={{
                maxWidth: "420px",
                padding: "12px",
                background: "transparent",
              }}
            >
              <p style={{ margin: "0 0 8px", fontSize: "13px", fontWeight: 700, color: "#111827" }}>Preview</p>
              <div style={{ marginBottom: "5px" }}>
                <span style={{ color: "#f59e0b", fontSize: "18px", letterSpacing: "0.4px" }}>★★★★★</span>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "5px", marginBottom: "12px" }}>
                <span style={{ fontSize: "11px", fontWeight: 800, color: "#111827" }}>
                  {formatReviewRatingLabel(reviewCard.rating)}
                </span>
                <span
                  style={{
                    fontSize: "9px",
                    fontWeight: 700,
                    color: "#166534",
                    background: "#dcfce7",
                    borderRadius: "999px",
                    padding: "2px 8px",
                  }}
                >
                  {formatReviewCountLabel(reviewCard.reviewCount)}
                </span>
              </div>
              <p
                style={{
                  margin: "0 0 12px",
                  fontSize: "16px",
                  color: "#4b5563",
                  fontStyle: "italic",
                  fontWeight: 500,
                  lineHeight: 1.4,
                }}
              >
                &quot;{reviewCard.statement || DEFAULT_CHECKOUT_REVIEW_CARD.statement}&quot;
              </p>
              <div style={{ display: "flex", alignItems: "flex-start", gap: "8px" }}>
                {reviewCardProfilePreview ? (
                  <img
                    src={reviewCardProfilePreview}
                    alt={reviewCard.reviewerName}
                    style={{
                      width: "22px",
                      height: "22px",
                      borderRadius: "999px",
                      objectFit: "cover",
                      display: "block",
                      flexShrink: 0,
                    }}
                  />
                ) : null}
                <div>
                  <span style={{ fontSize: "11px", fontWeight: 700, color: "#111827" }}>
                    {reviewCard.reviewerName || DEFAULT_CHECKOUT_REVIEW_CARD.reviewerName}
                  </span>
                  <p style={{ margin: "2px 0 0", fontSize: "9px", color: "#94a3b8", fontWeight: 600 }}>
                    Verified review
                  </p>
                </div>
              </div>
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            title="Policy cards"
            summary={sectionSummaries.policyCards}
            expanded={expandedSections.policyCards}
            onToggle={() => toggleSection("policyCards")}
          >
            <p style={{ margin: 0, fontSize: "13px", color: "#6b7280", lineHeight: 1.45 }}>
              Customise the three policy cards at the bottom of checkout (three monkeys). Each card
              has a title, short description, and optional link opened when customers tap View.
            </p>

            {policyCards.map((card, index) => (
              <div
                key={`policy-card-${index}`}
                style={{
                  border: "1px solid #e5e7eb",
                  borderRadius: "12px",
                  padding: "14px",
                  display: "grid",
                  gap: "12px",
                }}
              >
                <p style={{ margin: 0, fontSize: "13px", fontWeight: 700, color: "#111827" }}>
                  Card {index + 1}
                </p>
                <div>
                  <label
                    htmlFor={`policyCardTitle_${index}`}
                    style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}
                  >
                    Title (max {CHECKOUT_POLICY_CARD_TITLE_MAX_CHARS} characters)
                  </label>
                  <input
                    id={`policyCardTitle_${index}`}
                    name={`policyCardTitle_${index}`}
                    value={card.title}
                    maxLength={CHECKOUT_POLICY_CARD_TITLE_MAX_CHARS}
                    onChange={(event) =>
                      updatePolicyCard(index, {
                        title: event.target.value.slice(0, CHECKOUT_POLICY_CARD_TITLE_MAX_CHARS),
                      })
                    }
                    disabled={isSaving}
                    style={{
                      width: "100%",
                      maxWidth: "560px",
                      padding: "12px",
                      border: "1px solid #d1d5db",
                      borderRadius: "8px",
                    }}
                  />
                </div>
                <div>
                  <label
                    htmlFor={`policyCardDescription_${index}`}
                    style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}
                  >
                    Description ({formatPolicyCardDescriptionWordCount(card.description)})
                  </label>
                  <textarea
                    id={`policyCardDescription_${index}`}
                    name={`policyCardDescription_${index}`}
                    value={card.description}
                    rows={2}
                    onChange={(event) =>
                      updatePolicyCard(index, {
                        description: limitPolicyCardDescription(event.target.value),
                      })
                    }
                    disabled={isSaving}
                    style={{
                      width: "100%",
                      maxWidth: "560px",
                      padding: "12px",
                      border: "1px solid #d1d5db",
                      borderRadius: "8px",
                      resize: "vertical",
                    }}
                  />
                </div>
                <div>
                  <label
                    htmlFor={`policyCardLink_${index}`}
                    style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}
                  >
                    Link URL (optional)
                  </label>
                  <input
                    id={`policyCardLink_${index}`}
                    name={`policyCardLink_${index}`}
                    type="url"
                    placeholder="https://yourstore.com/policies/refund-policy"
                    value={card.link}
                    onChange={(event) => updatePolicyCard(index, { link: event.target.value })}
                    disabled={isSaving}
                    style={{
                      width: "100%",
                      maxWidth: "560px",
                      padding: "12px",
                      border: "1px solid #d1d5db",
                      borderRadius: "8px",
                    }}
                  />
                </div>
              </div>
            ))}

            <div
              style={{
                marginTop: "4px",
                borderRadius: "16px",
                padding: "12px",
                background: "#f9fafb",
                border: "1px solid #e5e7eb",
              }}
            >
              <p style={{ margin: "0 0 10px", fontSize: "12px", fontWeight: 700, color: "#6b7280" }}>
                Preview
              </p>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                  gap: "8px",
                }}
              >
                {policyCards.map((card, index) => (
                  <div
                    key={`policy-preview-${index}`}
                    style={{
                      padding: "8px",
                      textAlign: "center",
                      position: "relative",
                    }}
                  >
                    {index > 0 ? (
                      <span
                        aria-hidden="true"
                        style={{
                          position: "absolute",
                          left: "-4px",
                          top: "12px",
                          bottom: "12px",
                          width: "1px",
                          borderLeft: "1px dashed #d1d5db",
                        }}
                      />
                    ) : null}
                    <span
                      aria-hidden="true"
                      style={{
                        display: "inline-block",
                        width: "40px",
                        height: "40px",
                        borderRadius: "6px",
                        backgroundImage: "url('/ThreeWiseMonkeysOriginal.svg')",
                        backgroundSize: "300% 100%",
                        backgroundPosition:
                          CHECKOUT_POLICY_CARD_ICON_POSITIONS[index] ??
                          CHECKOUT_POLICY_CARD_ICON_POSITIONS[0],
                        backgroundRepeat: "no-repeat",
                        filter: "grayscale(1) contrast(1.2) brightness(0.6)",
                        marginBottom: "6px",
                      }}
                    />
                    <p style={{ margin: 0, fontSize: "10px", fontWeight: 700, color: "#111827" }}>
                      {card.title || DEFAULT_CHECKOUT_POLICY_CARDS[index]?.title}
                    </p>
                    <p style={{ margin: "6px 0 0", fontSize: "9px", color: "#6b7280" }}>
                      {card.description || DEFAULT_CHECKOUT_POLICY_CARDS[index]?.description}
                    </p>
                    <span
                      style={{
                        display: "inline-block",
                        marginTop: "6px",
                        fontSize: "9px",
                        fontWeight: 700,
                        color: card.link ? "#1d4ed8" : "#9ca3af",
                      }}
                    >
                      View
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            title="Brand block styling"
            summary={sectionSummaries.brandBlock}
            expanded={expandedSections.brandBlock}
            onToggle={() => toggleSection("brandBlock")}
          >
            <p style={{ margin: 0, fontSize: "13px", color: "#6b7280", lineHeight: 1.45 }}>
              Configure the center square branding in the login modal.
            </p>

            <div>
              <label htmlFor="brandLogoMode" style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}>
                Brand style
              </label>
              <select
                id="brandLogoMode"
                name="brandLogoMode"
                value={brandLogoMode}
                onChange={(event) => setBrandLogoMode(event.target.value)}
                disabled={isSaving}
                style={{ width: "100%", maxWidth: "560px", padding: "12px", border: "1px solid #d1d5db", borderRadius: "8px" }}
              >
                <option value="text">Use segmented text logo</option>
                <option value="image">Upload brand image logo (1:1)</option>
              </select>
            </div>

            <div>
              <label htmlFor="heroSquareColor" style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}>
                Center square color
              </label>
              <input
                id="heroSquareColor"
                name="heroSquareColor"
                type="color"
                value={heroSquareColor}
                onChange={(event) => setHeroSquareColor(event.target.value)}
                disabled={isSaving}
                style={{ width: "64px", height: "40px", border: "none", background: "transparent" }}
              />
            </div>

            {brandLogoMode === "text" && (
            <s-grid gap="base" columns="2">
              <div>
                <label htmlFor="brandLeftText" style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}>
                  Store name left part
                </label>
                <input
                  id="brandLeftText"
                  name="brandLeftText"
                  value={brandLeftText}
                  onChange={(event) => setBrandLeftText(event.target.value)}
                  disabled={isSaving}
                  style={{ width: "100%", maxWidth: "560px", padding: "12px", border: "1px solid #d1d5db", borderRadius: "8px" }}
                />
              </div>
              <div>
                <label htmlFor="brandRightText" style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}>
                  Store name right part
                </label>
                <input
                  id="brandRightText"
                  name="brandRightText"
                  value={brandRightText}
                  onChange={(event) => setBrandRightText(event.target.value)}
                  disabled={isSaving}
                  style={{ width: "100%", maxWidth: "560px", padding: "12px", border: "1px solid #d1d5db", borderRadius: "8px" }}
                />
              </div>
            </s-grid>
            )}

            {brandLogoMode === "text" && (
            <s-grid gap="base" columns="2">
              <div>
                <label htmlFor="brandLeftColor" style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}>
                  Left part color
                </label>
                <input
                  id="brandLeftColor"
                  name="brandLeftColor"
                  type="color"
                  value={brandLeftColor}
                  onChange={(event) => setBrandLeftColor(event.target.value)}
                  disabled={isSaving}
                  style={{ width: "64px", height: "40px", border: "none", background: "transparent" }}
                />
              </div>
              <div>
                <label htmlFor="brandRightColor" style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}>
                  Right part color
                </label>
                <input
                  id="brandRightColor"
                  name="brandRightColor"
                  type="color"
                  value={brandRightColor}
                  onChange={(event) => setBrandRightColor(event.target.value)}
                  disabled={isSaving}
                  style={{ width: "64px", height: "40px", border: "none", background: "transparent" }}
                />
              </div>
            </s-grid>
            )}

            {brandLogoMode === "text" && (
            <s-grid gap="base" columns="2">
              <div>
                <label htmlFor="brandLeftWeight" style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}>
                  Left part weight
                </label>
                <select
                  id="brandLeftWeight"
                  name="brandLeftWeight"
                  value={brandLeftWeight}
                  onChange={(event) => setBrandLeftWeight(event.target.value)}
                  disabled={isSaving}
                  style={{ width: "100%", maxWidth: "560px", padding: "12px", border: "1px solid #d1d5db", borderRadius: "8px" }}
                >
                  {[400, 500, 600, 700, 800, 900].map((weight) => (
                    <option key={`left-${weight}`} value={String(weight)}>
                      {weight}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="brandRightWeight" style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}>
                  Right part weight
                </label>
                <select
                  id="brandRightWeight"
                  name="brandRightWeight"
                  value={brandRightWeight}
                  onChange={(event) => setBrandRightWeight(event.target.value)}
                  disabled={isSaving}
                  style={{ width: "100%", maxWidth: "560px", padding: "12px", border: "1px solid #d1d5db", borderRadius: "8px" }}
                >
                  {[400, 500, 600, 700, 800, 900].map((weight) => (
                    <option key={`right-${weight}`} value={String(weight)}>
                      {weight}
                    </option>
                  ))}
                </select>
              </div>
            </s-grid>
            )}

            {brandLogoMode === "image" && (
              <div>
                <label htmlFor="brandLogoFile" style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}>
                  Upload logo image (1:1 ratio recommended)
                </label>
                <input
                  id="brandLogoFile"
                  name="brandLogoFile"
                  type="file"
                  accept="image/*"
                  disabled={isSaving}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      if (typeof reader.result === "string") {
                        setBrandLogoPreviewDataUrl(reader.result);
                      }
                    };
                    reader.readAsDataURL(file);
                  }}
                  style={{ width: "100%", maxWidth: "560px", padding: "12px", border: "1px solid #d1d5db", borderRadius: "8px", background: "white" }}
                />
              </div>
            )}

            <div
              style={{
                marginTop: "8px",
                maxWidth: "560px",
                background: "white",
                border: "1px solid #e5e7eb",
                borderRadius: "12px",
                padding: "20px",
                textAlign: "center",
                fontFamily: "'Outfit', sans-serif",
              }}
            >
              <div
                style={{
                  width: "80px",
                  height: "80px",
                  borderRadius: "16px",
                  background: heroSquareColor,
                  margin: "0 auto 14px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: brandLogoMode === "image" && brandLogoPreviewDataUrl ? "0" : "8px",
                  boxSizing: "border-box",
                  overflow: "hidden",
                }}
              >
                {brandLogoMode === "image" && brandLogoPreviewDataUrl ? (
                  <img
                    src={brandLogoPreviewDataUrl}
                    alt="Brand logo preview"
                    style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: "16px", display: "block" }}
                  />
                ) : (
                  <>
                    <span
                      style={{
                        color: brandLeftColor,
                        fontWeight: Number(brandLeftWeight),
                        fontSize: squareTextSize,
                        lineHeight: 1,
                      }}
                    >
                      {brandLeftText || "left"}
                    </span>
                    <span
                      style={{
                        color: brandRightColor,
                        fontWeight: Number(brandRightWeight),
                        fontSize: squareTextSize,
                        lineHeight: 1,
                      }}
                    >
                      {brandRightText || "right"}
                    </span>
                  </>
                )}
              </div>
              <p style={{ margin: "0 0 6px", fontSize: "24px", fontWeight: 700, color: "#111827" }}>
                Your checkout, supercharged
              </p>
              <p style={{ margin: 0, fontSize: "16px", color: "#374151", fontWeight: 500 }}>
                Fast, secure, and effortless every time
              </p>
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            title="Skip OTP"
            summary={sectionSummaries.skipOtp}
            expanded={expandedSections.skipOtp}
            onToggle={() => toggleSection("skipOtp")}
          >
            <p style={{ margin: 0, fontSize: "13px", color: "#6b7280", lineHeight: 1.45 }}>
              When enabled, the login screen shows a Continue button instead of OTP. Customers enter
              their phone number and go straight to checkout — no SMS verification step.
            </p>
            <input
              type="hidden"
              name="checkoutSkipOtpEnabled"
              value={skipOtpEnabled ? "true" : "false"}
            />
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                padding: "12px 14px",
                border: "1px solid #e5e7eb",
                borderRadius: "12px",
                background: "#fff",
                maxWidth: "420px",
                cursor: isSaving ? "not-allowed" : "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={skipOtpEnabled}
                onChange={(event) => setSkipOtpEnabled(event.target.checked)}
                disabled={isSaving}
              />
              <span style={{ fontSize: "14px", fontWeight: 600, color: "#111827" }}>
                Skip OTP on login
              </span>
            </label>
          </CollapsibleSection>

          <CollapsibleSection
            title="Skip MapMyIndia"
            summary={sectionSummaries.skipMapmyindia}
            expanded={expandedSections.skipMapmyindia}
            onToggle={() => toggleSection("skipMapmyindia")}
          >
            <p style={{ margin: 0, fontSize: "13px", color: "#6b7280", lineHeight: 1.45 }}>
              When enabled, checkout never loads MapMyIndia maps or reverse-geocode. Customers go
              straight to the address form. Approximate area can still be shown from device GPS or
              network (IP) location when available.
            </p>
            <input
              type="hidden"
              name="checkoutSkipMapmyindiaEnabled"
              value={skipMapmyindiaEnabled ? "true" : "false"}
            />
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                padding: "12px 14px",
                border: "1px solid #e5e7eb",
                borderRadius: "12px",
                background: "#fff",
                maxWidth: "420px",
                cursor: isSaving ? "not-allowed" : "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={skipMapmyindiaEnabled}
                onChange={(event) => setSkipMapmyindiaEnabled(event.target.checked)}
                disabled={isSaving}
              />
              <span style={{ fontSize: "14px", fontWeight: 600, color: "#111827" }}>
                Skip MapMyIndia entirely
              </span>
            </label>
          </CollapsibleSection>
        </div>

        <div style={{ marginTop: "16px" }}>
            <s-button type="submit" variant="primary" disabled={isSaving}>
              {isSaving ? "Saving..." : "Save customisations"}
            </s-button>
        </div>
        </Form>
    </s-page>
  );
}
