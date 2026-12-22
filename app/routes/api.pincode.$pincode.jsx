/**
 * API Route: Lookup pincode and return city/state
 * GET /api/pincode/:pincode
 */

import { lookupPincode } from "../services/checkout-backend.server";

export async function loader({ params }) {
  const { pincode } = params;
  const result = lookupPincode(pincode);

  if (!result.ok) {
    return Response.json({ error: result.error }, { status: result.status });
  }

  return Response.json(result.payload);
}

