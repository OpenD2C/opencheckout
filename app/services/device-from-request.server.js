/**
 * @param {Request} request
 */
export function getClientIpFromRequest(request) {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return request.headers.get("x-real-ip")?.trim() || "";
}

/**
 * @param {string} userAgent
 */
export function parseDeviceFromUserAgent(userAgent) {
  const ua = String(userAgent || "");
  const lower = ua.toLowerCase();

  let deviceType = "desktop";
  if (/mobile|android|iphone|ipod|blackberry|iemobile|opera mini/i.test(ua)) {
    deviceType = "mobile";
  } else if (/ipad|tablet|playbook|silk/i.test(ua)) {
    deviceType = "tablet";
  }

  let deviceOs = "";
  let deviceOsVersion = "";
  if (/iphone|ipad|ipod/i.test(ua)) {
    deviceOs = "iOS";
    const m = ua.match(/OS (\d+[._]\d+)/i);
    deviceOsVersion = m ? m[1].replace(/_/g, ".") : "";
  } else if (/android/i.test(ua)) {
    deviceOs = "Android";
    const m = ua.match(/Android (\d+(?:\.\d+)?)/i);
    deviceOsVersion = m ? m[1] : "";
  } else if (/windows nt/i.test(ua)) {
    deviceOs = "Windows";
  } else if (/mac os x/i.test(ua)) {
    deviceOs = "macOS";
  } else if (/linux/i.test(ua)) {
    deviceOs = "Linux";
  }

  let deviceBrowser = "";
  let deviceBrowserVersion = "";
  if (/edg\//i.test(ua)) {
    deviceBrowser = "Edge";
    const m = ua.match(/Edg\/(\d+)/i);
    deviceBrowserVersion = m ? m[1] : "";
  } else if (/chrome\//i.test(ua) && !/chromium/i.test(ua)) {
    deviceBrowser = "Chrome";
    const m = ua.match(/Chrome\/(\d+)/i);
    deviceBrowserVersion = m ? m[1] : "";
  } else if (/safari\//i.test(ua) && !/chrome/i.test(ua)) {
    deviceBrowser = "Safari";
    const m = ua.match(/Version\/(\d+)/i);
    deviceBrowserVersion = m ? m[1] : "";
  } else if (/firefox\//i.test(ua)) {
    deviceBrowser = "Firefox";
    const m = ua.match(/Firefox\/(\d+)/i);
    deviceBrowserVersion = m ? m[1] : "";
  }

  return {
    deviceType,
    deviceOs,
    deviceOsVersion,
    deviceBrowser,
    deviceBrowserVersion,
    deviceBrand: lower.includes("iphone") || lower.includes("ipad") ? "Apple" : "",
    deviceModel: "",
  };
}
