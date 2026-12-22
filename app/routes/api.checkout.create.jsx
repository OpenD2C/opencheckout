/**
 * API Route: Create Shopify Checkout
 * Creates a checkout with prefilled customer data
 * 
 * This is where we show GoKwik how it's done - clean, fast, modern
 */

import { createCheckoutFromFormData } from "../services/checkout-backend.server";

export const action = async ({ request }) => {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  try {
    const formData = await request.formData();
    const result = await createCheckoutFromFormData(formData);
    if (!result.ok) {
      return Response.json({ error: result.error }, { status: result.status });
    }

    return Response.json({
      success: true,
      checkoutUrl: result.checkoutUrl,
    });
  } catch (error) {
    console.error("Checkout creation error:", error);
    return Response.json({ error: "Failed to create checkout" }, { status: 500 });
  }
};

