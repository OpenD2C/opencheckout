export const DEFAULT_CHECKOUT_REVIEW_CARD = {
  rating: 4.8,
  reviewCount: 2350,
  statement: "Best Skateboards I've ever had.",
  reviewerName: "Priya M.",
  profileImage: "/priya-doe.jpg",
};

/**
 * @typedef {{
 *   rating: number;
 *   reviewCount: number;
 *   statement: string;
 *   reviewerName: string;
 *   profileImage: string;
 * }} CheckoutReviewCardPreference
 */

export function formatReviewCountLabel(reviewCount) {
  const count = Math.max(0, Math.round(Number(reviewCount) || 0));
  return `${count.toLocaleString("en-IN")} verified reviews`;
}

export function formatReviewRatingLabel(rating) {
  const value = Math.min(5, Math.max(0, Number(rating) || 0));
  const formatted = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return `${formatted}/5`;
}

export function parseCheckoutReviewCardPreference(value) {
  if (!value) {
    return { ...DEFAULT_CHECKOUT_REVIEW_CARD };
  }

  let parsed = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return { ...DEFAULT_CHECKOUT_REVIEW_CARD };
    }
  }

  if (!parsed || typeof parsed !== "object") {
    return { ...DEFAULT_CHECKOUT_REVIEW_CARD };
  }

  const rating = Math.min(5, Math.max(0, Number(parsed.rating ?? DEFAULT_CHECKOUT_REVIEW_CARD.rating) || 0));
  const reviewCount = Math.max(
    0,
    Math.round(Number(parsed.reviewCount ?? DEFAULT_CHECKOUT_REVIEW_CARD.reviewCount) || 0),
  );
  const statement = String(parsed.statement ?? DEFAULT_CHECKOUT_REVIEW_CARD.statement).trim().slice(0, 240);
  const reviewerName = String(parsed.reviewerName ?? DEFAULT_CHECKOUT_REVIEW_CARD.reviewerName)
    .trim()
    .slice(0, 80);
  const profileImage = String(parsed.profileImage ?? DEFAULT_CHECKOUT_REVIEW_CARD.profileImage).trim();

  return {
    rating,
    reviewCount,
    statement: statement || DEFAULT_CHECKOUT_REVIEW_CARD.statement,
    reviewerName: reviewerName || DEFAULT_CHECKOUT_REVIEW_CARD.reviewerName,
    profileImage: profileImage || DEFAULT_CHECKOUT_REVIEW_CARD.profileImage,
  };
}

export function serializeCheckoutReviewCardPreference(preference) {
  return JSON.stringify(parseCheckoutReviewCardPreference(preference));
}

export function buildCheckoutReviewCardFromForm(formData) {
  return parseCheckoutReviewCardPreference({
    rating: formData.get("reviewCardRating"),
    reviewCount: formData.get("reviewCardReviewCount"),
    statement: formData.get("reviewCardStatement"),
    reviewerName: formData.get("reviewCardReviewerName"),
    profileImage: formData.get("reviewCardProfileImage"),
  });
}
