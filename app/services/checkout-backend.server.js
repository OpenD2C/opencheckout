import fs from "fs";
import path from "path";

const sessions = new Map();
const SESSION_TTL_MS = 60 * 60 * 1000;

let pincodeDataCache = null;

function now() {
  return Date.now();
}

function generateSessionId() {
  return `session_${now()}_${Math.random().toString(36).slice(2, 11)}`;
}

function cleanupExpiredSessions() {
  const cutoff = now() - SESSION_TTL_MS;
  for (const [sessionId] of sessions.entries()) {
    const [, timestamp] = sessionId.split("_");
    if (Number(timestamp) < cutoff) {
      sessions.delete(sessionId);
    }
  }
}

function loadPincodeData() {
  if (pincodeDataCache) {
    return pincodeDataCache;
  }

  try {
    const projectRoot = process.cwd();
    const dataPath = path.join(projectRoot, "data", "pincodes.json");
    const fileContent = fs.readFileSync(dataPath, "utf-8");
    pincodeDataCache = JSON.parse(fileContent);
    return pincodeDataCache;
  } catch (error) {
    console.error("Unable to load pincode data:", error);
    return {};
  }
}

function normalizeAddress(input) {
  return {
    phone: input.phone || "",
    firstName: input.firstName || "",
    lastName: input.lastName || "",
    address1: input.address1 || "",
    address2: input.address2 || "",
    city: input.city || "",
    state: input.state || "",
    zip: input.zip || "",
  };
}

function validateAddress(address) {
  return (
    address.phone &&
    address.firstName &&
    address.lastName &&
    address.address1 &&
    address.city &&
    address.state &&
    address.zip
  );
}

export async function saveAddressFromFormData(formData) {
  const address = normalizeAddress({
    phone: formData.get("phone"),
    firstName: formData.get("firstName"),
    lastName: formData.get("lastName"),
    address1: formData.get("address1"),
    address2: formData.get("address2"),
    city: formData.get("city"),
    state: formData.get("state"),
    zip: formData.get("zip"),
  });

  if (!validateAddress(address)) {
    return { ok: false, status: 400, error: "Missing required fields" };
  }

  const sessionId = generateSessionId();
  sessions.set(sessionId, address);
  cleanupExpiredSessions();

  return { ok: true, status: 200, sessionId, address };
}

export async function createCheckoutFromFormData(formData) {
  const sessionId = String(formData.get("sessionId") || "");
  const shop = String(formData.get("shop") || "");

  if (!sessionId || !shop) {
    return { ok: false, status: 400, error: "Missing sessionId or shop" };
  }

  const address = sessions.get(sessionId);
  if (!address) {
    return { ok: false, status: 404, error: "Address data not found" };
  }

  const shopDomain = shop.includes(".myshopify.com") ? shop : `${shop}.myshopify.com`;
  const checkoutParams = new URLSearchParams({
    "checkout[shipping_address][first_name]": address.firstName,
    "checkout[shipping_address][last_name]": address.lastName,
    "checkout[shipping_address][address1]": address.address1,
    "checkout[shipping_address][address2]": address.address2 || "",
    "checkout[shipping_address][city]": address.city,
    "checkout[shipping_address][province]": address.state,
    "checkout[shipping_address][zip]": address.zip,
    "checkout[shipping_address][country]": "India",
    "checkout[shipping_address][phone]": address.phone,
  });

  sessions.delete(sessionId);
  return {
    ok: true,
    status: 200,
    checkoutUrl: `https://${shopDomain}/checkout?${checkoutParams.toString()}`,
  };
}

export function lookupPincode(pincode) {
  if (!pincode || !/^\d{6}$/.test(pincode)) {
    return { ok: false, status: 400, error: "Invalid pincode format. Must be 6 digits." };
  }

  const pincodeData = loadPincodeData();
  const result = pincodeData[pincode];

  if (!result) {
    return { ok: false, status: 404, error: "Pincode not found" };
  }

  return {
    ok: true,
    status: 200,
    payload: {
      pincode,
      city: result.city,
      state: result.state,
      officeName: result.officeName || null,
    },
  };
}

// Optional Express adapters for running the same backend without React Router.
export async function addressExpressHandler(req, res) {
  const formData = new FormData();
  Object.entries(req.body || {}).forEach(([key, value]) => formData.append(key, String(value)));
  const result = await saveAddressFromFormData(formData);
  if (!result.ok) {
    return res.status(result.status).json({ error: result.error });
  }
  return res.status(result.status).json({ success: true, sessionId: result.sessionId, address: result.address });
}

export async function checkoutExpressHandler(req, res) {
  const formData = new FormData();
  Object.entries(req.body || {}).forEach(([key, value]) => formData.append(key, String(value)));
  const result = await createCheckoutFromFormData(formData);
  if (!result.ok) {
    return res.status(result.status).json({ error: result.error });
  }
  return res.status(result.status).json({ success: true, checkoutUrl: result.checkoutUrl });
}

export function pincodeExpressHandler(req, res) {
  const result = lookupPincode(req.params?.pincode);
  if (!result.ok) {
    return res.status(result.status).json({ error: result.error });
  }
  return res.status(result.status).json(result.payload);
}
