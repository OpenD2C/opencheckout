import { sendSmsOtp } from "../services/two-factor-otp.server";

export const action = async ({ request }) => {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  try {
    const formData = await request.formData();
    const phone = String(formData.get("phone") || "");
    const result = await sendSmsOtp(phone);
    if (!result.ok) {
      return Response.json({ error: result.error }, { status: result.status });
    }
    return Response.json({
      success: true,
      verificationId: result.verificationId,
      phone: result.phone,
    });
  } catch (error) {
    console.error("api.otp.send:", error);
    return Response.json({ error: "Unable to send OTP" }, { status: 500 });
  }
};
