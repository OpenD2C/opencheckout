/**
 * Checkout events the Tracking page can switch on. Shared by the admin page (labels) and the
 * server (which setting gates which Meta event). No server-only imports here.
 */
export const META_CHECKOUT_EVENTS = [
  {
    name: "InitiateCheckout",
    setting: "eventInitiateCheckout",
    custom: false,
    label: "Checkout initiated",
    hint: "When the checkout popup opens. Standard Meta event InitiateCheckout.",
  },
  {
    name: "AddPaymentInfo",
    setting: "eventAddPaymentInfo",
    custom: false,
    label: "Add payment info",
    hint: "When the shopper taps pay or confirms COD. Standard Meta event AddPaymentInfo.",
  },
  {
    name: "Purchase",
    setting: "eventPurchase",
    custom: false,
    label: "Purchase",
    hint: "When the order is created in Shopify (prepaid, COD and partial COD). Standard Meta event Purchase.",
  },
  {
    name: "PrepaidPurchase",
    setting: "eventPrepaidPurchase",
    custom: true,
    label: "Prepaid purchase",
    hint: "Extra custom event for fully prepaid orders.",
  },
  {
    name: "CODPurchase",
    setting: "eventCodPurchase",
    custom: true,
    label: "COD purchase",
    hint: "Extra custom event for COD and partial COD orders.",
  },
];

/** Storefront URL parameters kept as ad-click data (last click wins, 7 days). */
export const ATTRIBUTION_PARAM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "utm_id",
  "fbclid",
  "gclid",
];
