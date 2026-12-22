/**
 * API Route: Save Address
 * Public route - saves address data and returns session ID
 */

import { saveAddressFromFormData } from "../services/checkout-backend.server";

export const action = async ({ request }) => {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  try {
    const formData = await request.formData();
    const result = await saveAddressFromFormData(formData);
    if (!result.ok) {
      return Response.json({ error: result.error }, { status: result.status });
    }

    return Response.json({
      success: true,
      sessionId: result.sessionId,
      address: result.address,
    });
  } catch (error) {
    console.error("Address save error:", error);
    return Response.json({ error: "Failed to save address" }, { status: 500 });
  }
};

