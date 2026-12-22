import { useEffect, useMemo, useRef, useState } from "react";
import {
  useActionData,
  useLoaderData,
  useNavigate,
  useNavigation,
  useSearchParams,
  useSubmit,
} from "react-router";
import { authenticate } from "../shopify.server";
import { listAbandonedCheckoutsForShop } from "../services/abandoned-checkouts.server";
import {
  getAbandonedCheckoutSettingsForShop,
  getAbandonedCheckoutStatsForShop,
  upsertAbandonedCheckoutSettingsForShop,
} from "../services/abandoned-checkout-settings.server";
import { ensureCheckoutRecoveryLink } from "../services/checkout-recovery-link.server";
import { fillZokoTemplatePreview } from "../utils/zoko-template-preview";

const SEGMENT_OPTIONS = [
  { id: "all", label: "All abandoned" },
  { id: "not_sent", label: "Not sent" },
  { id: "sent", label: "WhatsApp sent" },
  { id: "opened", label: "Link opened" },
  { id: "converted", label: "Converted" },
];

function todayYmdIST() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function daysAgoYmdIST(days) {
  const ms = Date.now() - days * 24 * 60 * 60 * 1000;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}
const VARIABLE_FIELD_OPTIONS = [
  { id: "imageUrl", label: "Product image URL" },
  { id: "uploadedImage", label: "Uploaded header image" },
  { id: "name", label: "Customer name" },
  { id: "store", label: "Store name" },
  { id: "recoveryUrl", label: "Recovery checkout URL" },
  { id: "discountCode", label: "Discount code" },
  { id: "unsubscribeUrl", label: "Unsubscribe URL" },
  { id: "manual", label: "Manual entry" },
];

async function fileToDataUrl(file) {
  const bytes = Buffer.from(await file.arrayBuffer());
  return `data:${file.type};base64,${bytes.toString("base64")}`;
}

function getVarSource(entry) {
  if (entry && typeof entry === "object" && entry.type === "manual") return "manual";
  return String(entry || "");
}

function getManualValue(entry) {
  if (entry && typeof entry === "object" && entry.type === "manual") {
    return String(entry.value ?? "");
  }
  return "";
}

function setVarSource(prev, idx, source) {
  if (source === "manual") {
    const existing = getManualValue(prev[idx]);
    return { ...prev, [idx]: { type: "manual", value: existing } };
  }
  return { ...prev, [idx]: source };
}

function setVarManualText(prev, idx, value) {
  return { ...prev, [idx]: { type: "manual", value: String(value ?? "") } };
}

const FALLBACK_TEMPLATES = [
  {
    templateId: "checkout_reminder_001",
    templateLanguage: "en",
    templateVariableCount: 4,
    templateDesc:
      "Header: Image {{1}}\nBody: Hi {{2}}, we noticed you left a few items in your cart. We've saved them for you! Ready to make them yours?\nButtons: [Finish Checkout] {{3}}, [Unsubscribe] {{4}}",
  },
  {
    templateId: "checkout_reminder_002",
    templateLanguage: "en",
    templateVariableCount: 3,
    templateDesc:
      "Header: Image {{1}}\nBody: Excellent taste, {{2}}! The items in your cart are some of our best-sellers. Complete your order now to avoid missing out\nButtons: [Buy Now] {{3}}",
  },
  {
    templateId: "checkout_reminder_004",
    templateLanguage: "en",
    templateVariableCount: 3,
    templateDesc:
      "Header: Image {{1}}\nBody: Don't let them get away, {{2}}! Someone else just viewed an item in your cart. Complete your checkout now.\nButtons: [Checkout Now] {{3}}",
  },
  {
    templateId: "zoko_shopify_abandoned_checkout_reminder",
    templateLanguage: "en",
    templateVariableCount: 4,
    templateDesc:
      "Header: Image {{1}}\nBody: Hi {{2}},\n\nPayment for your order from {{3}} is still pending. Click on the button below to complete the payment.\nFooter: Powered by zoko.io\nButtons: [Complete Payment] {{4}}",
  },
];

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const page = Number(url.searchParams.get("page") || "1");
  const pageSize = Number(url.searchParams.get("pageSize") || "25");
  const from = String(url.searchParams.get("from") || "").trim();
  const to = String(url.searchParams.get("to") || "").trim();
  const segment = String(url.searchParams.get("segment") || "all").trim();

  const [result, settings, stats] = await Promise.all([
    listAbandonedCheckoutsForShop({
      shop: session.shop,
      page,
      pageSize,
      from,
      to,
      segment,
    }),
    getAbandonedCheckoutSettingsForShop(session.shop),
    getAbandonedCheckoutStatsForShop(session.shop, {
      from,
      to,
    }),
  ]);

  const templates = FALLBACK_TEMPLATES;

  const appBase = String(process.env.SHOPIFY_APP_URL || "").replace(/\/+$/, "");
  const storefrontOrigin = settings.storefrontOrigin;

  const rows = await Promise.all(
    (result.rows || []).map(async (row) => {
      let recoveryUrl = "";
      let recoveryToken = row.recoveryToken || "";
      if (row.converted && recoveryToken) {
        recoveryUrl = `${row.recoveryStorefrontOrigin || storefrontOrigin}/?acme_r=${encodeURIComponent(recoveryToken)}`;
        return {
          ...row,
          recoveryToken,
          recoveryUrl,
          recovered: true,
        };
      }
      try {
        const link = await ensureCheckoutRecoveryLink({
          shop: session.shop,
          checkoutSessionId: row.id,
          storefrontOrigin,
          appBaseUrl: appBase,
          discountCode: settings.discountEnabled
            ? settings.discountType === "percent"
              ? `SAVE${Math.round(settings.discountValue)}`
              : `FLAT${Math.round(settings.discountValue)}`
            : null,
        });
        recoveryUrl = link.storefrontUrl;
        recoveryToken = link.token;
      } catch (error) {
        console.error("ensure recovery link failed", row.id, error);
        if (recoveryToken) {
          recoveryUrl = `${storefrontOrigin}/?acme_r=${encodeURIComponent(recoveryToken)}`;
        }
      }
      return {
        ...row,
        recoveryToken,
        recoveryUrl,
        recovered: Boolean(row.recovered || row.recoveryUseCount > 0 || row.converted),
      };
    }),
  );

  return {
    shop: session.shop,
    ...result,
    rows,
    settings,
    stats,
    templates,
    storefrontOrigin,
    filters: {
      from: result.from || from || "",
      to: result.to || to || "",
      segment: result.segment || segment || "all",
    },
    headerImagePublicUrl: settings.whatsappHeaderImageDataUrl
      ? `${appBase}/api/abandoned-checkout/header-image?shop=${encodeURIComponent(session.shop)}`
      : "",
  };
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = String(formData.get("intent") || "save_settings");

  if (intent === "save_header_image" || intent === "clear_header_image") {
    try {
      let whatsappHeaderImageDataUrl = "";
      if (intent === "save_header_image") {
        const file = formData.get("headerImageFile");
        if (!(file instanceof File) || file.size <= 0) {
          return { errors: [{ message: "Choose a JPG or PNG image to upload." }] };
        }
        if (!String(file.type || "").startsWith("image/")) {
          return { errors: [{ message: "Please upload a valid image file (JPG/PNG)." }] };
        }
        if (file.size > 2 * 1024 * 1024) {
          return { errors: [{ message: "Image must be under 2 MB." }] };
        }
        whatsappHeaderImageDataUrl = await fileToDataUrl(file);
      }

      const current = await getAbandonedCheckoutSettingsForShop(session.shop);
      let whatsappVariableMap = { ...(current.whatsappVariableMap || {}) };
      if (whatsappHeaderImageDataUrl) {
        // Sync template: map {{1}} (typical header image) to uploaded image.
        whatsappVariableMap["1"] = "uploadedImage";
      }

      const saved = await upsertAbandonedCheckoutSettingsForShop({
        shop: session.shop,
        patch: {
          whatsappHeaderImageDataUrl,
          whatsappVariableMap,
        },
      });
      return {
        success: true,
        settings: saved,
        keepWaEditOpen: true,
        message:
          intent === "clear_header_image"
            ? "Header image cleared."
            : "Header image saved and synced to template {{1}}.",
      };
    } catch (error) {
      return {
        errors: [{ message: error instanceof Error ? error.message : String(error) }],
      };
    }
  }

  if (intent === "save_settings") {
    try {
      const variableMapRaw = String(formData.get("whatsappVariableMapJson") || "{}");
      let whatsappVariableMap = {};
      try {
        whatsappVariableMap = JSON.parse(variableMapRaw);
      } catch {
        whatsappVariableMap = {};
      }
      const saved = await upsertAbandonedCheckoutSettingsForShop({
        shop: session.shop,
        patch: {
          whatsappEnabled: formData.get("whatsappEnabled") === "true",
          whatsappTemplateId: String(formData.get("whatsappTemplateId") || ""),
          whatsappTemplateLanguage: String(formData.get("whatsappTemplateLanguage") || "en"),
          whatsappVariableMap,
          discountEnabled: formData.get("discountEnabled") === "true",
          discountType: String(formData.get("discountType") || "percent"),
          discountValue: Number(formData.get("discountValue") || 0),
        },
      });
      return { success: true, settings: saved, closeWaEdit: true };
    } catch (error) {
      return {
        errors: [{ message: error instanceof Error ? error.message : String(error) }],
      };
    }
  }

  return { errors: [{ message: "Unknown action." }] };
};

function formatMoney(minor) {
  const n = Math.max(0, Number(minor) || 0) / 100;
  return `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function formatWhen(value) {
  if (!value) return "—";
  try {
    return new Date(value).toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(value);
  }
}

function niceCeil(value) {
  const v = Math.max(1, Number(value) || 0);
  const pow = 10 ** Math.floor(Math.log10(v));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * pow >= v) || 10;
  return step * pow;
}

function formatRupeeShort(rupees) {
  if (rupees >= 100000) return `₹${(rupees / 100000).toFixed(rupees >= 1000000 ? 0 : 1)}L`;
  if (rupees >= 1000) return `₹${(rupees / 1000).toFixed(rupees >= 10000 ? 0 : 1)}k`;
  return `₹${Math.round(rupees)}`;
}

function formatChartDay(ymd) {
  const d = new Date(`${ymd}T00:00:00Z`);
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "UTC" });
}

const CHART_RECOVERED = "#29845a";
const CHART_SENT = "#2c6ecb";

/** Daily recovered ₹ (left axis) vs WhatsApp sent (right axis), area lines. */
function RecoveryTrendChart({ daily, totalMinor }) {
  const [hover, setHover] = useState(null);
  const [width, setWidth] = useState(1000);
  const wrapRef = useRef(null);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver((entries) => {
      const w = Math.round(entries[0]?.contentRect?.width || 0);
      if (w > 0) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const points = Array.isArray(daily) ? daily : [];
  if (points.length === 0) return null;

  const W = Math.max(320, width);
  const H = W < 600 ? 240 : 300;
  const pad = { top: 16, right: 44, bottom: 36, left: 56 };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;

  const amountMax = niceCeil(Math.max(...points.map((p) => p.recoveredAmountMinor / 100)));
  const sentMax = niceCeil(Math.max(...points.map((p) => p.whatsappSent)));
  const stepX = points.length > 1 ? innerW / (points.length - 1) : 0;
  const x = (i) => pad.left + (points.length > 1 ? i * stepX : innerW / 2);
  const yAmount = (minor) => pad.top + innerH - (minor / 100 / amountMax) * innerH;
  const ySent = (n) => pad.top + innerH - (n / sentMax) * innerH;
  const baseY = pad.top + innerH;

  const linePath = (yFn, key) =>
    points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${yFn(p[key]).toFixed(1)}`).join(" ");
  const areaPath = (yFn, key) =>
    `${linePath(yFn, key)} L${x(points.length - 1).toFixed(1)},${baseY} L${x(0).toFixed(1)},${baseY} Z`;

  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const labelEvery = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(innerW / 80))));
  const totalSent = points.reduce((sum, p) => sum + p.whatsappSent, 0);
  const hovered = hover != null ? points[hover] : null;

  return (
    <div
      style={{
        border: "1px solid #e5e7eb",
        borderRadius: 12,
        padding: "16px 18px 8px",
        background: "#fff",
        marginTop: 12,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <div>
          <div style={{ fontSize: 13, color: "#6b7280" }}>Recovered amount</div>
          <div style={{ fontSize: 30, fontWeight: 700, color: "#111827", lineHeight: 1.2 }}>
            {formatMoney(totalMinor)}
          </div>
          <div style={{ fontSize: 13, color: "#6b7280", marginTop: 2 }}>
            {totalSent.toLocaleString("en-IN")} WhatsApp messages sent in the same period
          </div>
        </div>
        <div style={{ display: "flex", gap: 16, alignItems: "flex-start", fontSize: 12, color: "#4b5563" }}>
          {[
            { color: CHART_RECOVERED, label: "Recovered (₹)" },
            { color: CHART_SENT, label: "WhatsApp sent" },
          ].map((item) => (
            <span key={item.label} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span style={{ width: 10, height: 10, borderRadius: 3, background: item.color }} />
              {item.label}
            </span>
          ))}
        </div>
      </div>

      <div ref={wrapRef} style={{ position: "relative", marginTop: 8 }}>
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          style={{ width: "100%", height: H, display: "block" }}
          onMouseLeave={() => setHover(null)}
        >
          <defs>
            <linearGradient id="recoveryAmountFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={CHART_RECOVERED} stopOpacity="0.28" />
              <stop offset="100%" stopColor={CHART_RECOVERED} stopOpacity="0.02" />
            </linearGradient>
            <linearGradient id="recoverySentFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={CHART_SENT} stopOpacity="0.16" />
              <stop offset="100%" stopColor={CHART_SENT} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {ticks.map((t) => {
            const y = pad.top + innerH - t * innerH;
            return (
              <g key={t}>
                <line x1={pad.left} x2={W - pad.right} y1={y} y2={y} stroke="#eef0f2" />
                <text x={pad.left - 10} y={y + 4} textAnchor="end" fontSize="12" fill={CHART_RECOVERED}>
                  {formatRupeeShort(t * amountMax)}
                </text>
                <text x={W - pad.right + 10} y={y + 4} textAnchor="start" fontSize="12" fill={CHART_SENT}>
                  {Math.round(t * sentMax).toLocaleString("en-IN")}
                </text>
              </g>
            );
          })}

          {points.map((p, i) =>
            (i % labelEvery === 0 && points.length - 1 - i >= labelEvery / 2) || i === points.length - 1 ? (
              <text key={p.day} x={x(i)} y={H - 12} textAnchor="middle" fontSize="12" fill="#6b7280">
                {formatChartDay(p.day)}
              </text>
            ) : null,
          )}

          <path d={areaPath(ySent, "whatsappSent")} fill="url(#recoverySentFill)" />
          <path d={linePath(ySent, "whatsappSent")} fill="none" stroke={CHART_SENT} strokeWidth="2" strokeLinejoin="round" />
          <path d={areaPath(yAmount, "recoveredAmountMinor")} fill="url(#recoveryAmountFill)" />
          <path
            d={linePath(yAmount, "recoveredAmountMinor")}
            fill="none"
            stroke={CHART_RECOVERED}
            strokeWidth="2.5"
            strokeLinejoin="round"
          />

          {hovered ? (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={pad.top} y2={baseY} stroke="#9ca3af" strokeDasharray="4 4" />
              <circle cx={x(hover)} cy={ySent(hovered.whatsappSent)} r="4.5" fill="#fff" stroke={CHART_SENT} strokeWidth="2" />
              <circle
                cx={x(hover)}
                cy={yAmount(hovered.recoveredAmountMinor)}
                r="5"
                fill="#fff"
                stroke={CHART_RECOVERED}
                strokeWidth="2.5"
              />
            </g>
          ) : null}

          {points.map((p, i) => (
            <rect
              key={`hit-${p.day}`}
              x={x(i) - Math.max(stepX, 8) / 2}
              y={pad.top}
              width={Math.max(stepX, 8)}
              height={innerH}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
            />
          ))}
        </svg>

        {hovered ? (
          <div
            style={{
              position: "absolute",
              top: 8,
              left: x(hover),
              transform: `translateX(${x(hover) > W * 0.5 ? "calc(-100% - 12px)" : "12px"})`,
              background: "#111827",
              color: "#fff",
              borderRadius: 8,
              padding: "8px 10px",
              fontSize: 12,
              lineHeight: 1.5,
              pointerEvents: "none",
              whiteSpace: "nowrap",
              boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
            }}
          >
            <div style={{ fontWeight: 600, marginBottom: 2 }}>{formatChartDay(hovered.day)}</div>
            <div>
              <span style={{ color: "#6ee7a8" }}>●</span> Recovered {formatMoney(hovered.recoveredAmountMinor)} ·{" "}
              {hovered.recovered} order{hovered.recovered === 1 ? "" : "s"}
            </div>
            <div>
              <span style={{ color: "#93c5fd" }}>●</span> WhatsApp sent {hovered.whatsappSent.toLocaleString("en-IN")}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function stageLabel(row) {
  if (row.startedPayment) return "Left at payment";
  return "Left after phone";
}

function ProductThumb({ src, title }) {
  if (src) {
    return (
      <img
        src={src}
        alt=""
        width={48}
        height={48}
        loading="lazy"
        style={{
          width: 48,
          height: 48,
          objectFit: "cover",
          borderRadius: 8,
          background: "#f3f4f6",
          flexShrink: 0,
        }}
      />
    );
  }
  return (
    <div
      aria-hidden
      title={title}
      style={{
        width: 48,
        height: 48,
        borderRadius: 8,
        background: "#f3f4f6",
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "#9ca3af",
        fontSize: 11,
      }}
    >
      —
    </div>
  );
}

function sampleValuesForPreview(variableMap, storefrontOrigin, headerImageUrl) {
  const header = String(headerImageUrl || "").trim();
  const sample = {
    imageUrl: header || "/Iconex/Filled/Bag%203.png",
    uploadedImage: header || "/Iconex/Filled/Bag%203.png",
    name: "Arvind",
    store: "Acme",
    recoveryUrl: `${storefrontOrigin}/?acme_r=example`,
    discountCode: "SAVE10",
    unsubscribeUrl: `${storefrontOrigin}/pages/contact`,
  };
  const out = {};
  for (const [idx, field] of Object.entries(variableMap || {})) {
    if (field && typeof field === "object" && field.type === "manual") {
      const manual = String(field.value ?? "").trim();
      out[String(idx)] = manual || `{{${idx}}}`;
    } else {
      out[String(idx)] = sample[field] || `{{${idx}}}`;
    }
  }
  return out;
}

function WhatsAppPhoneMockup({ templateDesc, variableMap, storefrontOrigin, headerImageUrl }) {
  const filled = fillZokoTemplatePreview(
    templateDesc,
    sampleValuesForPreview(variableMap, storefrontOrigin, headerImageUrl),
  );
  const lines = String(filled || "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const headerImage = lines.find((l) => /^Header:\s*Image/i.test(l));
  const bodyLines = lines.filter(
    (l) => !/^Header:/i.test(l) && !/^Buttons:/i.test(l) && !/^Footer:/i.test(l),
  );
  const buttonLine = lines.find((l) => /^Buttons:/i.test(l)) || "";
  const buttons = Array.from(buttonLine.matchAll(/\[([^\]]+)\]/g)).map((m) => m[1]);
  const footer = lines.find((l) => /^Footer:/i.test(l))?.replace(/^Footer:\s*/i, "") || "";
  const previewImg = String(headerImageUrl || "").trim();

  return (
    <div
      style={{
        width: 280,
        margin: "0 auto",
        borderRadius: 28,
        border: "8px solid #111827",
        background: "#ece5dd",
        overflow: "hidden",
        boxShadow: "0 12px 30px rgba(0,0,0,0.18)",
      }}
    >
      <div
        style={{
          background: "#075e54",
          color: "#fff",
          padding: "10px 12px",
          fontSize: 13,
          fontWeight: 600,
        }}
      >
        Acme
      </div>
      <div style={{ padding: 12, minHeight: 340 }}>
        <div
          style={{
            background: "#fff",
            borderRadius: 10,
            padding: 10,
            fontSize: 12,
            color: "#111827",
            lineHeight: 1.45,
            boxShadow: "0 1px 1px rgba(0,0,0,0.08)",
          }}
        >
          {headerImage ? (
            previewImg ? (
              <img
                src={previewImg}
                alt=""
                style={{
                  width: "100%",
                  height: 110,
                  objectFit: "cover",
                  borderRadius: 8,
                  marginBottom: 8,
                  display: "block",
                  background: "#f3f4f6",
                }}
              />
            ) : (
              <div
                style={{
                  height: 110,
                  borderRadius: 8,
                  background: "linear-gradient(135deg,#dbeafe,#fef3c7)",
                  marginBottom: 8,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "#6b7280",
                  fontSize: 11,
                }}
              >
                Product image
              </div>
            )
          ) : null}
          {bodyLines.map((line) => (
            <div key={line} style={{ marginBottom: 4 }}>
              {line.replace(/^Body:\s*/i, "")}
            </div>
          ))}
          {footer ? (
            <div style={{ marginTop: 6, fontSize: 10, color: "#9ca3af" }}>{footer}</div>
          ) : null}
          {buttons.length > 0 ? (
            <div style={{ marginTop: 8, displayTop: "1px solid #e5e7eb", paddingTop: 6 }}>
              {buttons.map((b) => (
                <div
                  key={b}
                  style={{
                    textAlign: "center",
                    color: "#128c7e",
                    fontWeight: 600,
                    padding: "6px 0",
                    borderTop: "1px solid #f3f4f6",
                    fontSize: 12,
                  }}
                >
                  {b}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default function AbandonedCartsPage() {
  const data = useLoaderData();
  const actionData = useActionData();
  const navigation = useNavigation();
  const submit = useSubmit();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const page = data.page || 1;
  const pageCount = data.pageCount || 0;
  const total = data.total || 0;
  const rows = Array.isArray(data.rows) ? data.rows : [];
  const idleMinutes = data.idleMinutes || 60;
  const templates = Array.isArray(data.templates) ? data.templates : FALLBACK_TEMPLATES;
  const stats = data.stats || {};
  const storefrontOrigin = data.storefrontOrigin || "";
  const activeSegment = data.filters?.segment || data.segment || "all";
  const isConvertedView = activeSegment === "converted";

  const [filterFrom, setFilterFrom] = useState(() => data.filters?.from || "");
  const [filterTo, setFilterTo] = useState(() => data.filters?.to || "");
  const [filterSegment, setFilterSegment] = useState(() => activeSegment);

  useEffect(() => {
    setFilterFrom(data.filters?.from || "");
    setFilterTo(data.filters?.to || "");
    setFilterSegment(data.filters?.segment || "all");
  }, [data.filters?.from, data.filters?.to, data.filters?.segment]);

  const [whatsappEnabled, setWhatsappEnabled] = useState(() =>
    Boolean(data.settings?.whatsappEnabled),
  );
  const [discountEnabled, setDiscountEnabled] = useState(() =>
    Boolean(data.settings?.discountEnabled),
  );
  const [discountType, setDiscountType] = useState(
    () => data.settings?.discountType || "percent",
  );
  const [discountValue, setDiscountValue] = useState(() =>
    Number(data.settings?.discountValue ?? 10),
  );
  const [templateId, setTemplateId] = useState(
    () => data.settings?.whatsappTemplateId || templates[0]?.templateId || "",
  );
  const [variableMap, setVariableMap] = useState(
    () => data.settings?.whatsappVariableMap || {},
  );
  const [waEditOpen, setWaEditOpen] = useState(false);
  const [copiedId, setCopiedId] = useState("");
  const [headerImagePreview, setHeaderImagePreview] = useState(
    () => data.settings?.whatsappHeaderImageDataUrl || "",
  );
  const [headerFileName, setHeaderFileName] = useState("");

  useEffect(() => {
    if (data.settings) {
      setWhatsappEnabled(Boolean(data.settings.whatsappEnabled));
      setDiscountEnabled(Boolean(data.settings.discountEnabled));
      setDiscountType(data.settings.discountType || "percent");
      setDiscountValue(Number(data.settings.discountValue ?? 10));
      setTemplateId(data.settings.whatsappTemplateId || "");
      setVariableMap(data.settings.whatsappVariableMap || {});
      setHeaderImagePreview(data.settings.whatsappHeaderImageDataUrl || "");
    }
  }, [data.settings]);

  useEffect(() => {
    if (actionData?.success && actionData.settings) {
      if (actionData.settings.whatsappHeaderImageDataUrl !== undefined) {
        setHeaderImagePreview(actionData.settings.whatsappHeaderImageDataUrl || "");
      }
      if (actionData.settings.whatsappVariableMap) {
        setVariableMap(actionData.settings.whatsappVariableMap);
      }
      if (actionData.closeWaEdit) {
        setWaEditOpen(false);
      }
    }
  }, [actionData]);

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.templateId === templateId) || templates[0],
    [templates, templateId],
  );

  const varCount = Number(selectedTemplate?.templateVariableCount) || 0;

  useEffect(() => {
    if (!selectedTemplate) return;
    setVariableMap((prev) => {
      const next = { ...prev };
      for (let i = 1; i <= varCount; i += 1) {
        if (!next[String(i)]) {
          next[String(i)] =
            i === 1
              ? "imageUrl"
              : i === 2
                ? "name"
                : i === 3
                  ? "recoveryUrl"
                  : i === 4
                    ? "unsubscribeUrl"
                    : "name";
        }
      }
      return next;
    });
  }, [selectedTemplate?.templateId, varCount]);

  const isSaving = navigation.state === "submitting";

  const saveSettings = (patch = {}) => {
    const form = {
      intent: "save_settings",
      whatsappEnabled: String(patch.whatsappEnabled ?? whatsappEnabled),
      discountEnabled: String(patch.discountEnabled ?? discountEnabled),
      discountType: String(patch.discountType ?? discountType),
      discountValue: String(patch.discountValue ?? discountValue),
      whatsappTemplateId: String(patch.whatsappTemplateId ?? templateId),
      whatsappTemplateLanguage: String(
        patch.whatsappTemplateLanguage ?? selectedTemplate?.templateLanguage ?? "en",
      ),
      whatsappVariableMapJson: JSON.stringify(patch.whatsappVariableMap ?? variableMap),
    };
    submit(form, { method: "post" });
  };

  const goPage = (next) => {
    const sp = new URLSearchParams(searchParams);
    sp.set("page", String(next));
    if (!sp.get("pageSize")) sp.set("pageSize", String(data.pageSize || 25));
    navigate(`?${sp.toString()}`);
  };

  const applyFilters = ({ from = filterFrom, to = filterTo, segment = filterSegment } = {}) => {
    const sp = new URLSearchParams();
    sp.set("page", "1");
    sp.set("pageSize", String(data.pageSize || 25));
    if (from) sp.set("from", from);
    if (to) sp.set("to", to);
    if (segment && segment !== "all") sp.set("segment", segment);
    navigate(`?${sp.toString()}`);
  };

  const setPresetRange = (days) => {
    const to = todayYmdIST();
    const from = daysAgoYmdIST(days - 1);
    setFilterFrom(from);
    setFilterTo(to);
    applyFilters({ from, to, segment: filterSegment });
  };

  const clearFilters = () => {
    setFilterFrom("");
    setFilterTo("");
    setFilterSegment("all");
    navigate("?page=1");
  };

  const copyUrl = async (row) => {
    if (!row.recoveryUrl) return;
    try {
      await navigator.clipboard.writeText(row.recoveryUrl);
      setCopiedId(row.id);
      setTimeout(() => setCopiedId(""), 1500);
    } catch {
      window.prompt("Copy recovery URL", row.recoveryUrl);
    }
  };

  return (
    <s-page title="Abandoned carts">
      {actionData?.errors?.length ? (
        <s-banner tone="critical" heading="Could not save">
          {actionData.errors.map((e) => e.message).join(" ")}
        </s-banner>
      ) : null}
      {actionData?.success ? (
        <s-banner tone="success" heading="Saved">
          Abandoned checkout recovery settings updated.
        </s-banner>
      ) : null}

      <s-section heading="Recovery stats">
        <s-paragraph>
          Idle ≥ <strong>{idleMinutes} minutes</strong> with phone, no completed order.
          {stats.dateFiltered
            ? " Stats and list use the date filter below."
            : " Without a date filter, sent / opened / recovered use the last 30 days; abandoned is all open stock."}
        </s-paragraph>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
            alignItems: "flex-end",
            marginTop: 10,
            marginBottom: 12,
            padding: "12px 14px",
            border: "1px solid #e5e7eb",
            borderRadius: 12,
            background: "#fafafa",
          }}
        >
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: "#374151" }}>
            From
            <input
              type="date"
              value={filterFrom}
              onChange={(e) => setFilterFrom(e.target.value)}
              style={{
                border: "1px solid #d1d5db",
                borderRadius: 8,
                padding: "6px 10px",
                fontSize: 13,
                background: "#fff",
              }}
            />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: "#374151" }}>
            To
            <input
              type="date"
              value={filterTo}
              onChange={(e) => setFilterTo(e.target.value)}
              style={{
                border: "1px solid #d1d5db",
                borderRadius: 8,
                padding: "6px 10px",
                fontSize: 13,
                background: "#fff",
              }}
            />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, color: "#374151" }}>
            Segment
            <select
              value={filterSegment}
              onChange={(e) => {
                const next = e.target.value;
                setFilterSegment(next);
                applyFilters({ from: filterFrom, to: filterTo, segment: next });
              }}
              style={{
                border: "1px solid #d1d5db",
                borderRadius: 8,
                padding: "6px 10px",
                fontSize: 13,
                background: "#fff",
                minWidth: 160,
              }}
            >
              {SEGMENT_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <s-button variant="primary" onClick={() => applyFilters()}>
            Apply
          </s-button>
          <s-button variant="secondary" onClick={() => setPresetRange(7)}>
            Last 7 days
          </s-button>
          <s-button variant="secondary" onClick={() => setPresetRange(30)}>
            Last 30 days
          </s-button>
          <s-button variant="tertiary" onClick={clearFilters}>
            Clear
          </s-button>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
            gap: 10,
            marginTop: 8,
          }}
        >
          {[
            { label: "Abandoned now", value: stats.abandoned ?? 0 },
            { label: "WhatsApp sent", value: stats.whatsappSent ?? 0 },
            { label: "Links opened", value: stats.linkOpened ?? 0 },
            { label: "Recovered", value: stats.recovered ?? 0 },
            { label: "Recovery rate", value: `${stats.recoveryRatePct ?? 0}%` },
            { label: "WA send rate", value: `${stats.whatsappRatePct ?? 0}%` },
          ].map((card) => (
            <div
              key={card.label}
              style={{
                border: "1px solid #e5e7eb",
                borderRadius: 12,
                padding: "12px 14px",
                background: "#fff",
              }}
            >
              <div style={{ fontSize: 11, color: "#6b7280" }}>{card.label}</div>
              <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4, color: "#111827" }}>
                {typeof card.value === "number"
                  ? card.value.toLocaleString("en-IN")
                  : card.value}
              </div>
            </div>
          ))}
        </div>
        <RecoveryTrendChart daily={stats.daily} totalMinor={stats.recoveredAmountMinor} />
        <s-paragraph>
          <strong>{total.toLocaleString("en-IN")}</strong>{" "}
          {isConvertedView
            ? "converted"
            : activeSegment === "opened"
              ? "link opened"
              : activeSegment === "sent"
                ? "WhatsApp sent"
                : activeSegment === "not_sent"
                  ? "not sent"
                  : "abandoned"}
          {pageCount > 0 ? (
            <>
              {" "}
              · page {page} of {pageCount}
            </>
          ) : null}
        </s-paragraph>
      </s-section>

      <s-section>
        {rows.length === 0 ? (
          <s-banner
            tone="info"
            heading={
              isConvertedView
                ? "No converted checkouts for these filters"
                : "No abandoned checkouts for these filters"
            }
          >
            {isConvertedView
              ? "Try widening the date range, or switch segment back to All abandoned."
              : "Either everyone completed checkout, sessions are still within the idle window, or filters exclude them."}
          </s-banner>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            {rows.map((row) => {
              const items = Array.isArray(row.items) ? row.items : [];
              const addressLines = Array.isArray(row.addressLines) ? row.addressLines : [];
              return (
                <div
                  key={row.id}
                  style={{
                    border: "1px solid #e5e7eb",
                    borderRadius: "12px",
                    padding: "14px 16px",
                    background: "#fff",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "8px 16px",
                      alignItems: "flex-start",
                      justifyContent: "space-between",
                    }}
                  >
                    <div style={{ minWidth: 0, flex: "1 1 220px" }}>
                      <div
                        style={{
                          display: "flex",
                          gap: 8,
                          alignItems: "center",
                          flexWrap: "wrap",
                        }}
                      >
                        <div style={{ fontWeight: 650, fontSize: "15px", color: "#111827" }}>
                          {row.name || row.phone || "—"}
                        </div>
                        {row.converted || row.orderName ? (
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: 650,
                              padding: "2px 8px",
                              borderRadius: 999,
                              background: "#dcfce7",
                              color: "#166534",
                            }}
                          >
                            Converted{row.orderName ? ` · ${row.orderName}` : ""}
                          </span>
                        ) : (
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: 650,
                              padding: "2px 8px",
                              borderRadius: 999,
                              background: row.recovered ? "#dcfce7" : "#f3f4f6",
                              color: row.recovered ? "#166534" : "#4b5563",
                            }}
                          >
                            {row.recovered ? "Recovered (opened link)" : "Not recovered"}
                          </span>
                        )}
                        {row.discountCode ? (
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: 650,
                              padding: "2px 8px",
                              borderRadius: 999,
                              background: "#ffedd5",
                              color: "#9a3412",
                            }}
                          >
                            {row.discountCode}
                          </span>
                        ) : null}
                        {row.whatsappSent ? (
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: 650,
                              padding: "2px 8px",
                              borderRadius: 999,
                              background: "#dbeafe",
                              color: "#1d4ed8",
                            }}
                          >
                            WhatsApp sent
                          </span>
                        ) : null}
                        <button
                          type="button"
                          title={row.recoveryUrl || "Recovery URL"}
                          onClick={() => copyUrl(row)}
                          style={{
                            border: "1px solid #d1d5db",
                            background: "#fff",
                            borderRadius: 8,
                            padding: "4px 8px",
                            cursor: "pointer",
                            fontSize: 12,
                          }}
                        >
                          {copiedId === row.id ? "Copied" : "🔗 URL"}
                        </button>
                      </div>
                      {row.name ? (
                        <div style={{ marginTop: 2, fontSize: "13px", color: "#374151" }}>
                          {row.phone}
                        </div>
                      ) : null}
                      {row.email ? (
                        <div style={{ marginTop: 2, fontSize: "12px", color: "#6b7280" }}>
                          {row.email}
                        </div>
                      ) : null}
                      {addressLines.length > 0 ? (
                        <div
                          style={{
                            marginTop: 8,
                            fontSize: "12px",
                            color: "#4b5563",
                            lineHeight: 1.45,
                          }}
                        >
                          {addressLines.map((line) => (
                            <div key={line}>{line}</div>
                          ))}
                        </div>
                      ) : null}
                      <div style={{ marginTop: 8, fontSize: "12px", color: "#6b7280" }}>
                        {stageLabel(row)} · {row.itemCount} item{row.itemCount === 1 ? "" : "s"} ·{" "}
                        {row.deviceType || "device?"}
                      </div>
                      {row.recoveryUrl ? (
                        <div
                          style={{
                            marginTop: 6,
                            fontSize: 11,
                            color: "#9ca3af",
                            wordBreak: "break-all",
                          }}
                        >
                          {row.recoveryUrl}
                        </div>
                      ) : null}
                    </div>
                    <div style={{ textAlign: "right", flex: "0 0 auto" }}>
                      <div style={{ fontWeight: 700, fontSize: "16px", color: "#111827" }}>
                        {formatMoney(row.totalMinor)}
                      </div>
                      <div style={{ marginTop: 2, fontSize: "12px", color: "#6b7280" }}>
                        Last active {formatWhen(row.updatedAt)}
                      </div>
                    </div>
                  </div>

                  {items.length > 0 ? (
                    <ul
                      style={{
                        listStyle: "none",
                        margin: "12px 0 0",
                        padding: 0,
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                      }}
                    >
                      {items.map((it, idx) => (
                        <li
                          key={`${row.id}-${idx}-${it.title}`}
                          style={{
                            display: "flex",
                            gap: 10,
                            alignItems: "center",
                          }}
                        >
                          <ProductThumb src={it.imageUrl} title={it.title} />
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div
                              style={{
                                fontSize: "13px",
                                color: "#111827",
                                lineHeight: 1.35,
                                fontWeight: 500,
                              }}
                            >
                              {it.title}
                            </div>
                            {it.variantTitle ? (
                              <div style={{ fontSize: "12px", color: "#6b7280", marginTop: 2 }}>
                                {it.variantTitle}
                              </div>
                            ) : null}
                          </div>
                          <div
                            style={{
                              textAlign: "right",
                              flexShrink: 0,
                              fontSize: "12px",
                              color: "#374151",
                            }}
                          >
                            <div>×{it.quantity}</div>
                            <div style={{ marginTop: 2, fontWeight: 600 }}>
                              {formatMoney(it.lineTotalMinor)}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  <div style={{ marginTop: 10, fontSize: "11px", color: "#9ca3af" }}>
                    Opened {formatWhen(row.createdAt)} · session {String(row.id).slice(-8)}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {pageCount > 1 ? (
          <div
            style={{
              display: "flex",
              gap: "10px",
              alignItems: "center",
              marginTop: "16px",
              flexWrap: "wrap",
            }}
          >
            <s-button
              variant="secondary"
              disabled={page <= 1}
              onClick={() => goPage(page - 1)}
            >
              Previous
            </s-button>
            <span style={{ fontSize: "13px", color: "#4b5563" }}>
              Page {page} / {pageCount}
            </span>
            <s-button
              variant="secondary"
              disabled={page >= pageCount}
              onClick={() => goPage(page + 1)}
            >
              Next
            </s-button>
          </div>
        ) : null}
      </s-section>
    </s-page>
  );
}
