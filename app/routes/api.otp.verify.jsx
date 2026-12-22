import { verifySmsOtp } from "../services/two-factor-otp.server";

export const action = async ({ request }) => {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  try {
    const formData = await request.formData();
    const verificationId = String(formData.get("verificationId") || "");
    const otp = String(formData.get("otp") || "");
    const result = await verifySmsOtp({ verificationId, otp });
    if (!result.ok) {
      return Response.json({ error: result.error }, { status: result.status });
    }
    return Response.json({ success: true, phone: result.phone });
  } catch (error) {
    console.error("api.otp.verify:", error);
    return Response.json({ error: "Unable to verify OTP" }, { status: 500 });
  }
};
