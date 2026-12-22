/**
 * Approved Plivo WhatsApp templates (text mirrors what Meta approved).
 * Used to send (param order) and to draw message bubbles in the admin.
 */
export const WHATSAPP_TEMPLATES = {
  cart_recovery_2: {
    kind: "abandoned",
    label: "Cart recovery",
    header: "image",
    body:
      "A little something to help you decide, {{1}}. ✨\n\nUse code {{2}} at checkout for {{3}}% off your entire order. Only valid for 24 hours!",
    button: { text: "Click here", base: "https://your-store.com/", dynamic: true },
    sample: ["Arvind", "SAVE5", "5"],
  },
  order_confirmation: {
    kind: "cod",
    label: "Order confirmation",
    header: "image",
    body:
      "Hi {{1}} 🎉\n\nYour order is confirmed! ✅\n\nOrder id: #{{2}}\n\nAmount: {{3}}\n\nYour item will arrive in 5-7 days.",
    button: {
      text: "View order",
      base: "https://your-store.com/account/orders/",
      dynamic: true,
    },
    sample: ["Arvind", "5712", "₹2,783"],
  },
  xbess_tracking: {
    kind: "tracking",
    label: "Xpressbees",
    header: null,
    body:
      "Hi {{1}} 🚚\n\nYour order #{{2}} has been shipped via Xpressbees!\n\nAWB number: {{3}}\n\nYour item will arrive in 5-7 days. Tap below to track your order.",
    button: {
      text: "Track order",
      base: "https://www.xpressbees.com/shipment/tracking?awbNo=",
      dynamic: true,
    },
    sample: ["Arvind", "5712", "14344940012345"],
  },
  indiapost_tracking: {
    kind: "tracking",
    label: "India Post",
    header: null,
    body:
      "Hi {{1}} 🚚\n\nYour order #{{2}} has been shipped via India Post!\n\nTracking number: {{3}}\n\nYour item will arrive in 5-7 days. Copy the tracking number above and tap below to track your order.",
    button: {
      text: "Track order",
      // Approved with a dynamic button: {{1}} = tracking number (Plivo 350 without it).
      base: "https://t.17track.net/en#nums=",
      dynamic: true,
    },
    sample: ["Arvind", "5712", "EE812345678IN"],
  },
};

export const WHATSAPP_KINDS = [
  { id: "cod", label: "COD", templates: ["order_confirmation"] },
  { id: "abandoned", label: "Abandoned", templates: ["cart_recovery_2"] },
  { id: "tracking", label: "Tracking", templates: ["xbess_tracking", "indiapost_tracking"] },
];

export function fillTemplateBody(name, params = []) {
  const t = WHATSAPP_TEMPLATES[name];
  if (!t) return "";
  return t.body.replace(/\{\{(\d+)\}\}/g, (_, n) => String(params[Number(n) - 1] ?? ""));
}

export function templateButtonUrl(name, suffix = "") {
  const t = WHATSAPP_TEMPLATES[name];
  if (!t?.button) return "";
  return t.button.dynamic ? `${t.button.base}${suffix}` : t.button.base;
}
