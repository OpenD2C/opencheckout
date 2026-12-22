/** Shared prepaid payment method definitions for checkout modal. */

export const CHECKOUT_PREPAID_PAYMENT_METHODS = [
  {
    id: "pm-cards",
    label: "Debit/Credit Cards",
    iconSrc: "/card.svg",
    paymentMode: "cards",
    processors: ["easebuzz", "razorpay"],
  },
  {
    id: "pm-wallet",
    label: "Wallets",
    description: "Paytm, PhonePe & more",
    iconSrc: "/wallet.svg",
    extraIconSrc: "/card.svg",
    paymentMode: "wallet",
    processors: ["easebuzz", "razorpay"],
  },
  {
    id: "pm-netbanking",
    label: "Netbanking",
    description: "All major banks",
    iconSrc: "/card.svg",
    paymentMode: "netbanking",
    processors: ["razorpay"],
  },
  {
    id: "pm-emi",
    label: "EMI",
    description: "Credit & debit card EMI",
    iconSrc: "/Frame%2072.svg",
    paymentMode: "emi",
    processors: ["razorpay"],
  },
  {
    id: "pm-bnpl",
    label: "Buy now, Pay later",
    description: "EMI available at 0% interest on select cards",
    iconSrc: "/Frame%2072.svg",
    paymentMode: "paylater",
    processors: ["easebuzz", "razorpay"],
  },
  {
    id: "pm-cardless-emi",
    label: "Cardless EMI",
    description: "Requires Razorpay approval",
    iconSrc: "/Frame%2072.svg",
    paymentMode: "cardless_emi",
    processors: ["razorpay"],
    requiresApproval: true,
  },
  {
    id: "pm-bank-transfer",
    label: "Bank transfer",
    description: "Requires Razorpay approval",
    iconSrc: "/card.svg",
    paymentMode: "bank_transfer",
    processors: ["razorpay"],
    requiresApproval: true,
  },
];

export function getPrepaidPaymentMethodsForProcessor(processor) {
  const activeProcessor = String(processor ?? "").trim().toLowerCase();
  return CHECKOUT_PREPAID_PAYMENT_METHODS.filter((method) => {
    if (!method.processors.includes(activeProcessor)) return false;
    if (activeProcessor === "razorpay" && method.requiresApproval) return false;
    return true;
  });
}

export function mapEasebuzzPaymentMode(paymentMode) {
  const key = String(paymentMode ?? "upi").trim().toLowerCase();
  const map = {
    upi: "UPI",
    gpay: "UPI",
    cards: "CC,DC",
    wallet: "MWALLET",
    paylater: "PAYLATER",
    all: null,
    any: null,
  };
  if (key === "all" || key === "any") return null;
  return map[key] ?? null;
}
