import crypto from "node:crypto";

const SESSION_TTL_MS = 10 * 60 * 1000;
const sessions = new Map();

/** When true, checkout modal skips SMS and accepts any 6-digit OTP (local testing only). */
export function isCheckoutOtpServiceSkipped() {
  return String(process.env.CHECKOUT_SKIP_OTP_SERVICE || "").trim().toLowerCase() === "true";
}

function cleanupSessions() {
  const now = Date.now();
  for (const [id, row] of sessions.entries()) {
    if (row.expiresAt <= now) sessions.delete(id);
  }
}

function getApiKey() {
  return (process.env.TWO_FACTOR_API_KEY || process.env.TWOFACTOR_API_KEY || "").trim();
}

function getTemplate() {
  return (process.env.TWO_FACTOR_TEMPLATE || "").trim();
}

function normalizePhoneFor2Factor(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  return "";
}

export async function sendSmsOtp(phone) {
  cleanupSessions();
  const phonePath = normalizePhoneFor2Factor(phone);
  if (!phonePath) {
    return { ok: false, status: 400, error: "Invalid phone number" };
  }

  if (isCheckoutOtpServiceSkipped()) {
    const verificationId = `SKIP_OTP_DEV_${crypto.randomBytes(12).toString("hex")}`;
    sessions.set(verificationId, {
      checkoutOtpBypass: true,
      phone: phonePath,
      expiresAt: Date.now() + SESSION_TTL_MS,
    });
    return {
      ok: true,
      status: 200,
      verificationId,
      phone: `+${phonePath}`,
    };
  }

  const apiKey = getApiKey();
  if (!apiKey) {
    return { ok: false, status: 500, error: "Missing TWO_FACTOR_API_KEY" };
  }

  const template = getTemplate();
  // AUTOGEN2 is 2Factor.in's dedicated SMS-only OTP route (no voice fallback).
  // AUTOGEN on trial / low-credit accounts can route to Voice OTP — we never want that.
  const endpoint = template ? `AUTOGEN/${encodeURIComponent(template)}` : "AUTOGEN2";
  const url = `https://2factor.in/API/V1/${encodeURIComponent(apiKey)}/SMS/${phonePath}/${endpoint}`;

  try {
    const res = await fetch(url, { method: "GET" });
    const text = await res.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text };
    }

    console.log("[2Factor send]", {
      endpoint,
      httpStatus: res.status,
      body,
    });

    if (!res.ok || body?.Status !== "Success") {
      const detail =
        body?.Details ||
        body?.details ||
        body?.message ||
        text?.slice(0, 200) ||
        "Send failed";
      return { ok: false, status: res.status || 502, error: String(detail) };
    }

    const twoFactorSessionId = body?.Details || body?.details || "";
    if (!twoFactorSessionId || twoFactorSessionId === "Success") {
      return { ok: false, status: 502, error: "Unexpected response from SMS provider" };
    }

    const verificationId = `vf_${crypto.randomBytes(16).toString("hex")}`;
    sessions.set(verificationId, {
      twoFactorSessionId,
      phone: phonePath,
      expiresAt: Date.now() + SESSION_TTL_MS,
    });

    return {
      ok: true,
      status: 200,
      verificationId,
      phone: `+${phonePath}`,
    };
  } catch (err) {
    console.error("2Factor send error:", err);
    return { ok: false, status: 502, error: "Failed to send SMS OTP" };
  }
}

export async function verifySmsOtp({ verificationId, otp }) {
  cleanupSessions();
  const id = String(verificationId || "").trim();
  const code = String(otp || "").replace(/\D/g, "");
  if (!id || !code) {
    return { ok: false, status: 400, error: "Missing verification or OTP" };
  }

  const row = sessions.get(id);
  if (!row || row.expiresAt <= Date.now()) {
    return { ok: false, status: 404, error: "OTP session expired. Request a new code." };
  }

  if (row.checkoutOtpBypass === true) {
    if (code.length !== 6) {
      return { ok: false, status: 400, error: "Enter any 6-digit code (dev mode)" };
    }
    sessions.delete(id);
    return { ok: true, status: 200, phone: `+${row.phone}` };
  }

  const apiKey = getApiKey();
  if (!apiKey) {
    return { ok: false, status: 500, error: "Missing TWO_FACTOR_API_KEY" };
  }

  const url = `https://2factor.in/API/V1/${encodeURIComponent(apiKey)}/SMS/VERIFY/${encodeURIComponent(row.twoFactorSessionId)}/${encodeURIComponent(code)}`;

  try {
    const res = await fetch(url, { method: "GET" });
    const text = await res.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text };
    }

    const matched =
      body?.Status === "Success" &&
      String(body?.Details || "").toLowerCase().includes("matched");

    if (!matched) {
      const detail = body?.Details || body?.details || body?.message || "Incorrect OTP";
      return { ok: false, status: 401, error: String(detail) };
    }

    sessions.delete(id);
    return { ok: true, status: 200, phone: `+${row.phone}` };
  } catch (err) {
    console.error("2Factor verify error:", err);
    return { ok: false, status: 502, error: "Failed to verify OTP" };
  }
}
