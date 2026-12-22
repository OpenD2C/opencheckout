/** @type {{ accessToken: string; tokenType: string; expiresAt: number } | null} */
let cachedOAuthToken = null;

function tokenPreview(token) {
  const value = String(token || "");
  if (!value) return "empty";
  return `${value.slice(0, 6)}…len=${value.length}`;
}

async function fetchOAuthToken() {
  const clientId = process.env.MAPMYINDIA_CLIENT_ID || "";
  const clientSecret = process.env.MAPMYINDIA_CLIENT_SECRET || "";
  if (!clientId || !clientSecret) return null;

  console.log("[Acme/Checkout] [mappls-auth] requesting OAuth token", {
    clientIdPreview: tokenPreview(clientId),
  });

  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: clientId,
    client_secret: clientSecret,
  });
  const res = await fetch("https://outpost.mappls.com/api/security/oauth/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body,
  });
  const data = await res.json().catch(() => ({}));
  console.log("[Acme/Checkout] [mappls-auth] OAuth response", {
    ok: res.ok,
    status: res.status,
    hasAccessToken: Boolean(data?.access_token),
    tokenType: data?.token_type,
    expiresIn: data?.expires_in,
    error: data?.error || data?.error_description || data?.message,
  });
  if (!res.ok || !data?.access_token) {
    throw new Error(
      data?.error_description || data?.message || `Mappls OAuth failed (${res.status})`,
    );
  }

  cachedOAuthToken = {
    accessToken: data.access_token,
    tokenType: String(data.token_type || "bearer").toLowerCase(),
    expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
  };
  return cachedOAuthToken;
}

/**
 * Token for Mappls Web Maps SDK — must be the static REST/licence key with auth: "legacy".
 * OAuth tokens work for some REST calls but not sdk.mappls.com; legacy loads from advancedmaps API.
 */
export async function getMapplsMapSdkToken() {
  const staticKey = process.env.MAPMYINDIA_API_KEY || "";
  if (staticKey) {
    console.log("[Acme/Checkout] [mappls-auth] map SDK using static MAPMYINDIA_API_KEY", {
      token: tokenPreview(staticKey),
    });
    return { accessToken: staticKey, source: "static_key" };
  }

  try {
    const oauth = await fetchOAuthToken();
    if (oauth?.accessToken) {
      console.log("[Acme/Checkout] [mappls-auth] map SDK using OAuth fallback", {
        token: tokenPreview(oauth.accessToken),
      });
      return { accessToken: oauth.accessToken, source: "oauth" };
    }
  } catch (error) {
    console.error("[Acme/Checkout] [mappls-auth] OAuth fallback failed:", error);
  }

  throw new Error("No Mappls map credentials configured (set MAPMYINDIA_API_KEY)");
}

/**
 * Licence key for advancedmaps REST (rev_geocode, etc.).
 */
export function getMapplsRestLicenceKey() {
  const key = process.env.MAPMYINDIA_API_KEY || "";
  if (!key) {
    throw new Error("Missing MAPMYINDIA_API_KEY for Mappls REST APIs");
  }
  return key;
}

/** @deprecated Use getMapplsMapSdkToken or getMapplsRestLicenceKey */
export async function getMapplsAccessToken() {
  return getMapplsMapSdkToken();
}
