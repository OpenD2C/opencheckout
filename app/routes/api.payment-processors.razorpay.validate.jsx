import { authenticate } from "../shopify.server";
import { validateRazorpayCredentials } from "../services/razorpay.server";

export const action = async ({ request }) => {
  await authenticate.admin(request);

  if (request.method !== "POST") {
    return Response.json({ valid: false, message: "Method not allowed" }, { status: 405 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ valid: false, message: "Invalid JSON body" }, { status: 400 });
  }

  const result = await validateRazorpayCredentials({
    key: body.key,
    secret: body.secret,
    environment: body.environment,
  });

  return Response.json(result);
};
