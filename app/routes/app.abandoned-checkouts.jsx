import { useEffect, useMemo, useRef, useState } from "react";
import { useActionData, useLoaderData, useNavigate, useNavigation, useSubmit } from "react-router";
import { authenticate } from "../shopify.server";
import {
  getAbandonedCheckoutSettingsForShop,
  getAbandonedCheckoutStatsForShop,
  upsertAbandonedCheckoutSettingsForShop,
} from "../services/abandoned-checkout-settings.server";
import {
  getWhatsAppOverview,
  getWhatsAppSwitches,
  listWhatsAppAiChats,
  listWhatsAppChats,
  mergeInboundChats,
  setWhatsAppSwitch,
} from "../services/whatsapp.server";
import { WHATSAPP_KINDS, WHATSAPP_TEMPLATES, fillTemplateBody } from "../utils/whatsapp-templates";

const WA = {
  green: "#25d366",
  teal: "#008069",
  bubble: "#d9fdd3",
  chatBg: "#efeae2",
  tickRead: "#53bdeb",
  link: "#027eb5",
  ink: "#111b21",
  muted: "#667781",
  line: "#e9edef",
};

const KIND_META = {
  cod: { label: "COD", icon: "💵", color: "#b45309", bg: "#fef3c7" },
  abandoned: { label: "Abandoned", icon: "🛒", color: "#1d4ed8", bg: "#dbeafe" },
  tracking: { label: "Tracking", icon: "🚚", color: "#047857", bg: "#d1fae5" },
  inbound: { label: "Inbound", icon: "💬", color: "#6d28d9", bg: "#ede9fe" },
};

const CHAT_FILTERS = [
  { id: "all", label: "All" },
  { id: "cod", label: "COD" },
  { id: "abandoned", label: "Abandoned" },
  { id: "tracking", label: "Tracking" },
  { id: "inbound", label: "Inbound" },
];

function ymdIST(msAgo = 0) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(Date.now() - msAgo));
}

async function fileToDataUrl(file) {
  const bytes = Buffer.from(await file.arrayBuffer());
  return `data:${file.type};base64,${bytes.toString("base64")}`;
}

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const range = url.searchParams.get("range") === "30" ? 30 : 7;
  const from = ymdIST((range - 1) * 24 * 3600 * 1000);
  const to = ymdIST();

  const [settings, switches, overview, stats, templateChats, aiChats] = await Promise.all([
    getAbandonedCheckoutSettingsForShop(session.shop),
    getWhatsAppSwitches(session.shop),
    getWhatsAppOverview(session.shop, range),
    getAbandonedCheckoutStatsForShop(session.shop, { from, to }),
    listWhatsAppChats(session.shop, 80),
    // Inbound chats are extra: never let them break the page.
    listWhatsAppAiChats(session.shop, 80).catch(() => []),
  ]);
  const chats = mergeInboundChats(templateChats, aiChats, 120);

  const daily = (stats.daily || []).map((d) => ({
    day: d.day,
    recoveredAmountMinor: d.recoveredAmountMinor || 0,
    recovered: d.recovered || 0,
    whatsappSent: overview.dailyMap[d.day] ?? d.whatsappSent ?? 0,
  }));

  return {
    range,
    switches: { cod: switches.cod, abandoned: switches.abandoned, tracking: switches.tracking },
    overview: { totals: overview.totals, perKind: overview.perKind },
    recoveredMinor: stats.recoveredAmountMinor || 0,
    recoveredOrders: stats.recovered || 0,
    daily,
    chats,
    discount: {
      enabled: Boolean(settings.discountEnabled),
      type: settings.discountType || "percent",
      value: Number(settings.discountValue) || 0,
    },
    headerImage: settings.whatsappHeaderImageDataUrl || "",
  };
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("intent") || "");
  try {
    if (intent === "toggle") {
      const kind = String(form.get("kind") || "");
      await setWhatsAppSwitch(session.shop, kind, form.get("on") === "true");
      return { ok: true };
    }
    if (intent === "save_discount") {
      const value = Math.max(0, Math.min(100, Math.round(Number(form.get("value")) || 0)));
      await upsertAbandonedCheckoutSettingsForShop({
        shop: session.shop,
        patch: { discountEnabled: value > 0, discountType: "percent", discountValue: value },
      });
      return { ok: true, saved: "discount" };
    }
    if (intent === "save_header_image" || intent === "clear_header_image") {
      let dataUrl = "";
      if (intent === "save_header_image") {
        const file = form.get("headerImageFile");
        if (!(file instanceof File) || file.size <= 0) return { error: "Choose a JPG or PNG." };
        if (!String(file.type || "").startsWith("image/")) return { error: "Use a JPG or PNG." };
        if (file.size > 2 * 1024 * 1024) return { error: "Image must be under 2 MB." };
        dataUrl = await fileToDataUrl(file);
      }
      await upsertAbandonedCheckoutSettingsForShop({
        shop: session.shop,
        patch: { whatsappHeaderImageDataUrl: dataUrl },
      });
      return { ok: true, saved: "image" };
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  return { error: "Unknown action." };
};

// ---------- small helpers ----------

function money(minor) {
  const n = Math.max(0, Number(minor) || 0) / 100;
  return `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

function timeIST(iso) {
  return new Date(iso).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
  });
}

function dayIST(iso) {
  return new Date(iso).toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
  });
}

function listTime(iso) {
  if (!iso) return "";
  return dayIST(iso) === dayIST(new Date().toISOString()) ? timeIST(iso) : dayIST(iso);
}

function initials(name, phone) {
  const n = String(name || "").trim();
  if (n) return n.split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");
  return String(phone || "").slice(-2);
}

const AVATAR_COLORS = ["#7c3aed", "#0891b2", "#db2777", "#ea580c", "#16a34a", "#2563eb", "#9333ea"];
function avatarColor(key) {
  let h = 0;
  for (const c of String(key)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

// ---------- WhatsApp pieces ----------

function Ticks({ status }) {
  if (status === "failed") {
    return <span style={{ color: "#dc2626", fontWeight: 700, fontSize: 12 }}>!</span>;
  }
  if (status === "queued") {
    return (
      <svg width="12" height="12" viewBox="0 0 16 16" aria-label="Queued">
        <circle cx="8" cy="8" r="6.5" fill="none" stroke={WA.muted} strokeWidth="1.5" />
        <path d="M8 4.5V8l2.5 1.5" fill="none" stroke={WA.muted} strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  const color = status === "read" ? WA.tickRead : WA.muted;
  const double = status === "delivered" || status === "read";
  return (
    <svg width={double ? 17 : 12} height="11" viewBox={double ? "0 0 17 11" : "0 0 12 11"} aria-label={status}>
      <path d="M1 6l3 3L11 1.5" fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      {double ? (
        <path d="M6.5 8.6l.9.9L15 1.5" fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      ) : null}
    </svg>
  );
}

function Bubble({ msg, compact = false }) {
  return (
    <div style={{ alignSelf: "flex-end", maxWidth: compact ? "100%" : 340, width: compact ? "100%" : undefined }}>
      <div
        style={{
          background: WA.bubble,
          borderRadius: "8px 0 8px 8px",
          padding: 4,
          boxShadow: "0 1px 0.5px rgba(11,20,26,.13)",
          position: "relative",
        }}
      >
        {msg.headerImageUrl ? (
          <img
            src={msg.headerImageUrl}
            alt=""
            loading="lazy"
            style={{ display: "block", width: "100%", maxHeight: 180, objectFit: "cover", borderRadius: 6 }}
          />
        ) : null}
        <div style={{ padding: "6px 7px 2px", fontSize: 13.5, lineHeight: 1.4, color: WA.ink, whiteSpace: "pre-wrap" }}>
          {msg.bodyText || "—"}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 4, padding: "0 6px 2px" }}>
          <span style={{ fontSize: 11, color: WA.muted }}>{msg.at ? timeIST(msg.at) : "now"}</span>
          {msg.status ? <Ticks status={msg.status} /> : null}
        </div>
      </div>
      {msg.buttonText ? (
        <a
          href={msg.buttonUrl || undefined}
          target="_blank"
          rel="noreferrer"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            marginTop: 2,
            background: WA.bubble,
            borderRadius: 8,
            padding: "8px 0",
            color: WA.link,
            fontSize: 13.5,
            fontWeight: 500,
            textDecoration: "none",
            boxShadow: "0 1px 0.5px rgba(11,20,26,.13)",
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden>
            <path
              d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
          {msg.buttonText}
        </a>
      ) : null}
      {msg.status === "failed" ? (
        <div style={{ textAlign: "right", fontSize: 11, color: "#dc2626", marginTop: 3 }}>
          Not delivered{msg.errorCode ? ` · ${msg.errorCode}` : ""}
        </div>
      ) : null}
    </div>
  );
}

/** WhatsApp-style text: *bold* and clickable links. */
function waRich(text) {
  const out = [];
  String(text || "")
    .split(/(https?:\/\/[^\s]+|\*[^*\n]+\*)/g)
    .forEach((part, i) => {
      if (!part) return;
      if (/^https?:\/\//.test(part)) {
        out.push(
          <a key={i} href={part} target="_blank" rel="noreferrer" style={{ color: WA.link, wordBreak: "break-all" }}>
            {part}
          </a>,
        );
      } else if (/^\*[^*\n]+\*$/.test(part)) {
        out.push(<strong key={i}>{part.slice(1, -1)}</strong>);
      } else {
        out.push(part);
      }
    });
  return out;
}

/** Customer's message: white bubble on the left, as in WhatsApp. */
function IncomingBubble({ text, at, placeholder = false }) {
  return (
    <div style={{ alignSelf: "flex-start", maxWidth: 340 }}>
      <div style={{ background: "#fff", borderRadius: "0 8px 8px 8px", padding: "6px 9px 3px", boxShadow: "0 1px 0.5px rgba(11,20,26,.13)" }}>
        <div
          style={{
            fontSize: 13.5,
            lineHeight: 1.4,
            color: placeholder ? WA.muted : WA.ink,
            fontStyle: placeholder ? "italic" : "normal",
            whiteSpace: "pre-wrap",
          }}
        >
          {placeholder ? text : waRich(text)}
        </div>
        <div style={{ textAlign: "right", fontSize: 11, color: WA.muted, marginTop: 2 }}>{at ? timeIST(at) : ""}</div>
      </div>
    </div>
  );
}

/** One inbound-chat turn: the customer on the left, the AI assistant's reply on the right. */
function InboundTurn({ msg }) {
  if (msg.role === "user") return <IncomingBubble text={msg.bodyText} at={msg.at} />;
  const meta = KIND_META.inbound;
  return (
    <>
      {msg.greeting ? (
        <IncomingBubble placeholder at={msg.at} text="Started a chat (Plivo doesn't pass on the first message)" />
      ) : null}
      <div
        style={{
          alignSelf: "flex-end",
          fontSize: 10.5,
          fontWeight: 600,
          color: msg.fallback ? "#b91c1c" : meta.color,
          background: msg.fallback ? "#fee2e2" : meta.bg,
          borderRadius: 999,
          padding: "1px 8px",
        }}
      >
        {msg.fallback ? "AI reply failed · support number sent" : "🤖 AI reply"}
      </div>
      <div style={{ alignSelf: "flex-end", maxWidth: 340 }}>
        <div style={{ background: WA.bubble, borderRadius: "8px 0 8px 8px", padding: "6px 9px 3px", boxShadow: "0 1px 0.5px rgba(11,20,26,.13)" }}>
          <div style={{ fontSize: 13.5, lineHeight: 1.4, color: WA.ink, whiteSpace: "pre-wrap" }}>{waRich(msg.bodyText)}</div>
          <div style={{ textAlign: "right", fontSize: 11, color: WA.muted, marginTop: 2 }}>{msg.at ? timeIST(msg.at) : ""}</div>
        </div>
      </div>
    </>
  );
}

const CHAT_BG = {
  background: WA.chatBg,
  backgroundImage:
    "radial-gradient(rgba(0,0,0,0.035) 1px, transparent 1px), radial-gradient(rgba(0,0,0,0.025) 1px, transparent 1px)",
  backgroundSize: "22px 22px, 22px 22px",
  backgroundPosition: "0 0, 11px 11px",
};

function PhonePreview({ templateName, params, headerImage, title }) {
  const t = WHATSAPP_TEMPLATES[templateName];
  if (!t) return null;
  return (
    <div style={{ width: 270, borderRadius: 14, overflow: "hidden", border: `1px solid ${WA.line}`, flexShrink: 0 }}>
      <div style={{ background: WA.teal, color: "#fff", padding: "9px 12px", fontSize: 13, fontWeight: 600 }}>
        {title || t.label}
      </div>
      <div style={{ ...CHAT_BG, padding: 12, minHeight: 200, display: "flex" }}>
        <Bubble
          compact
          msg={{
            headerImageUrl: t.header === "image" ? headerImage : null,
            bodyText: fillTemplateBody(templateName, params || t.sample),
            buttonText: t.button?.text,
            status: "read",
          }}
        />
      </div>
    </div>
  );
}

function Switch({ on, disabled, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      style={{
        width: 40,
        height: 22,
        borderRadius: 999,
        border: 0,
        padding: 2,
        cursor: disabled ? "default" : "pointer",
        background: on ? WA.green : "#d1d5db",
        transition: "background .15s",
        flexShrink: 0,
      }}
    >
      <span
        style={{
          display: "block",
          width: 18,
          height: 18,
          borderRadius: "50%",
          background: "#fff",
          boxShadow: "0 1px 2px rgba(0,0,0,.25)",
          transform: on ? "translateX(18px)" : "translateX(0)",
          transition: "transform .15s",
        }}
      />
    </button>
  );
}

function Pills({ value, options, onChange }) {
  return (
    <div style={{ display: "inline-flex", gap: 4, background: "#f3f4f6", padding: 3, borderRadius: 999 }}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          style={{
            border: 0,
            cursor: "pointer",
            borderRadius: 999,
            padding: "5px 12px",
            fontSize: 12.5,
            fontWeight: 600,
            background: value === o.id ? "#fff" : "transparent",
            color: value === o.id ? "#111827" : "#6b7280",
            boxShadow: value === o.id ? "0 1px 2px rgba(0,0,0,.08)" : "none",
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------- chart ----------

function niceCeil(v) {
  const x = Math.max(1, Number(v) || 0);
  const pow = 10 ** Math.floor(Math.log10(x));
  return ([1, 2, 2.5, 5, 10].find((m) => m * pow >= x) || 10) * pow;
}

function shortRupees(r) {
  if (r >= 100000) return `₹${(r / 100000).toFixed(1)}L`;
  if (r >= 1000) return `₹${(r / 1000).toFixed(r >= 10000 ? 0 : 1)}k`;
  return `₹${Math.round(r)}`;
}

function OverviewChart({ daily }) {
  const [hover, setHover] = useState(null);
  const [width, setWidth] = useState(900);
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver((e) => {
      const w = Math.round(e[0]?.contentRect?.width || 0);
      if (w > 0) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pts = Array.isArray(daily) ? daily : [];
  if (!pts.length) return null;
  const W = Math.max(300, width);
  const H = 220;
  const pad = { t: 12, r: 36, b: 28, l: 48 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const aMax = niceCeil(Math.max(1000, ...pts.map((p) => p.recoveredAmountMinor / 100)));
  const sMax = niceCeil(Math.max(...pts.map((p) => p.whatsappSent)));
  const step = pts.length > 1 ? iw / (pts.length - 1) : 0;
  const x = (i) => pad.l + (pts.length > 1 ? i * step : iw / 2);
  const yA = (m) => pad.t + ih - (m / 100 / aMax) * ih;
  const yS = (n) => pad.t + ih - (n / sMax) * ih;
  const line = (fn, k) => pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${fn(p[k]).toFixed(1)}`).join(" ");
  const area = (fn, k) => `${line(fn, k)} L${x(pts.length - 1)},${pad.t + ih} L${x(0)},${pad.t + ih} Z`;
  const every = Math.max(1, Math.ceil(pts.length / Math.max(2, Math.floor(iw / 70))));
  const h = hover != null ? pts[hover] : null;
  return (
    <div ref={ref} style={{ position: "relative", marginTop: 14 }}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: H, display: "block" }} onMouseLeave={() => setHover(null)}>
        <defs>
          <linearGradient id="waSentFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={WA.green} stopOpacity="0.22" />
            <stop offset="100%" stopColor={WA.green} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((t) => {
          const y = pad.t + ih - t * ih;
          return (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={y} y2={y} stroke="#f0f2f4" />
              <text x={pad.l - 8} y={y + 4} textAnchor="end" fontSize="11" fill="#6b7280">{shortRupees(t * aMax)}</text>
              <text x={W - pad.r + 8} y={y + 4} fontSize="11" fill={WA.teal}>{Math.round(t * sMax)}</text>
            </g>
          );
        })}
        {pts.map((p, i) =>
          i % every === 0 || i === pts.length - 1 ? (
            <text key={p.day} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="#9ca3af">
              {new Date(`${p.day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })}
            </text>
          ) : null,
        )}
        <path d={area(yS, "whatsappSent")} fill="url(#waSentFill)" />
        <path d={line(yS, "whatsappSent")} fill="none" stroke={WA.green} strokeWidth="2" strokeLinejoin="round" />
        <path d={line(yA, "recoveredAmountMinor")} fill="none" stroke="#111827" strokeWidth="2" strokeLinejoin="round" strokeDasharray="0" />
        {h ? (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="#d1d5db" strokeDasharray="3 3" />
            <circle cx={x(hover)} cy={yS(h.whatsappSent)} r="4" fill="#fff" stroke={WA.green} strokeWidth="2" />
            <circle cx={x(hover)} cy={yA(h.recoveredAmountMinor)} r="4" fill="#fff" stroke="#111827" strokeWidth="2" />
          </g>
        ) : null}
        {pts.map((p, i) => (
          <rect key={`h${p.day}`} x={x(i) - Math.max(step, 8) / 2} y={pad.t} width={Math.max(step, 8)} height={ih} fill="transparent" onMouseEnter={() => setHover(i)} />
        ))}
      </svg>
      {h ? (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: x(hover),
            transform: `translateX(${x(hover) > W / 2 ? "calc(-100% - 10px)" : "10px"})`,
            background: "#111827",
            color: "#fff",
            borderRadius: 8,
            padding: "6px 9px",
            fontSize: 12,
            whiteSpace: "nowrap",
            pointerEvents: "none",
          }}
        >
          {new Date(`${h.day}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })} ·{" "}
          {h.whatsappSent} sent · {money(h.recoveredAmountMinor)} recovered
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 14, fontSize: 12, color: "#6b7280", marginTop: 4 }}>
        <span><span style={{ color: WA.green }}>●</span> Messages</span>
        <span><span style={{ color: "#111827" }}>●</span> Recovered ₹</span>
      </div>
    </div>
  );
}

// ---------- page ----------

const card = { border: "1px solid #e5e7eb", borderRadius: 14, background: "#fff", padding: 16 };

export default function WhatsAppPage() {
  const data = useLoaderData();
  const actionData = useActionData();
  const submit = useSubmit();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";

  const [switches, setSwitches] = useState(data.switches);
  useEffect(() => setSwitches(data.switches), [data.switches]);

  const [tab, setTab] = useState("abandoned");
  const [discount, setDiscount] = useState(data.discount.value);
  useEffect(() => setDiscount(data.discount.value), [data.discount.value]);

  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const chats = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data.chats || []).filter((c) => {
      if (filter !== "all" && !c.messages.some((m) => m.kind === filter)) return false;
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || c.phone.includes(q.replace(/\s/g, ""));
    });
  }, [data.chats, filter, query]);
  const [openPhone, setOpenPhone] = useState(() => data.chats?.[0]?.phone || "");
  const open = chats.find((c) => c.phone === openPhone) || chats[0] || null;

  const scrollRef = useRef(null);
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [open?.phone, filter]);

  const toggle = (kind, on) => {
    setSwitches((s) => ({ ...s, [kind]: on }));
    submit({ intent: "toggle", kind, on: String(on) }, { method: "post" });
  };

  const t = data.overview.totals;
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : "—");
  const discountParams = [WHATSAPP_TEMPLATES.cart_recovery_2.sample[0], `SAVE${discount}`, String(discount)];

  return (
    <s-page title="WhatsApp">
      <style>{`
        .wa-grid3 { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; }
        .wa-tiles { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:10px; }
        .wa-chats { display:grid; grid-template-columns:300px minmax(0,1fr); height:600px; border:1px solid ${WA.line}; border-radius:14px; overflow:hidden; background:#fff; }
        .wa-row:hover { background:#f5f6f6; }
        .wa-chats > * { min-width:0; }
        @media (max-width: 760px) {
          .wa-grid3, .wa-tiles { grid-template-columns:1fr 1fr; }
          .wa-chats { grid-template-columns:1fr; height:auto; }
          .wa-list { max-height:280px; border-right:0 !important; border-bottom:1px solid ${WA.line}; }
          .wa-pane { height:520px; }
        }
      `}</style>

      {actionData?.error ? (
        <s-banner tone="critical">{actionData.error}</s-banner>
      ) : null}

      {/* Switches */}
      <div className="wa-grid3" style={{ marginBottom: 16 }}>
        {WHATSAPP_KINDS.map((k) => {
          const meta = KIND_META[k.id];
          return (
            <div key={k.id} style={{ ...card, display: "flex", alignItems: "center", gap: 12 }}>
              <div
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 10,
                  background: meta.bg,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 18,
                  flexShrink: 0,
                }}
              >
                {meta.icon}
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 650, fontSize: 14, color: "#111827" }}>{meta.label}</div>
                <div style={{ fontSize: 12, color: "#6b7280" }}>
                  {switches[k.id] ? "On" : "Off"} · {data.overview.perKind[k.id] || 0} sent
                </div>
              </div>
              <Switch label={`${meta.label} messages`} on={Boolean(switches[k.id])} disabled={busy} onChange={(on) => toggle(k.id, on)} />
            </div>
          );
        })}
      </div>

      {/* Overview */}
      <div style={{ ...card, marginBottom: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 12 }}>
          <div style={{ fontWeight: 650, fontSize: 15 }}>Overview</div>
          <Pills
            value={String(data.range)}
            options={[{ id: "7", label: "7 days" }, { id: "30", label: "30 days" }]}
            onChange={(v) => navigate(`?range=${v}`)}
          />
        </div>
        <div className="wa-tiles">
          {[
            { label: "Sent", value: t.sent.toLocaleString("en-IN") },
            { label: "Delivered", value: t.delivered.toLocaleString("en-IN"), sub: pct(t.delivered, t.sent) },
            { label: "Read", value: t.read.toLocaleString("en-IN"), sub: pct(t.read, t.sent) },
            { label: "Recovered", value: money(data.recoveredMinor), sub: `${data.recoveredOrders} orders` },
          ].map((tile) => (
            <div key={tile.label} style={{ background: "#f9fafb", borderRadius: 10, padding: "10px 12px" }}>
              <div style={{ fontSize: 12, color: "#6b7280" }}>{tile.label}</div>
              <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
                <span style={{ fontSize: 20, fontWeight: 700, color: "#111827" }}>{tile.value}</span>
                {tile.sub ? <span style={{ fontSize: 12, color: "#6b7280" }}>{tile.sub}</span> : null}
              </div>
            </div>
          ))}
        </div>
        <OverviewChart daily={data.daily} />
      </div>

      {/* Customise */}
      <div style={{ ...card, marginBottom: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 14 }}>
          <div style={{ fontWeight: 650, fontSize: 15 }}>Messages</div>
          <Pills
            value={tab}
            options={[
              { id: "abandoned", label: "Abandoned" },
              { id: "cod", label: "COD" },
              { id: "tracking", label: "Tracking" },
            ]}
            onChange={setTab}
          />
        </div>

        {tab === "abandoned" ? (
          <div style={{ display: "flex", gap: 24, flexWrap: "wrap", alignItems: "flex-start" }}>
            <div style={{ flex: "1 1 260px", display: "flex", flexDirection: "column", gap: 16 }}>
              <div>
                <div style={{ fontSize: 12, color: "#6b7280", marginBottom: 6 }}>Discount</div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={discount}
                    onChange={(e) => setDiscount(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                    style={{ width: 80, padding: "7px 10px", borderRadius: 8, border: "1px solid #d1d5db" }}
                  />
                  <span style={{ fontSize: 13, color: "#6b7280" }}>% · code SAVE{discount}</span>
                  <s-button
                    variant="secondary"
                    disabled={busy || discount === data.discount.value}
                    onClick={() => submit({ intent: "save_discount", value: String(discount) }, { method: "post" })}
                  >
                    Save
                  </s-button>
                </div>
              </div>
              <div>
                <div style={{ fontSize: 12, color: "#6b7280", marginBottom: 6 }}>Header image</div>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <label
                    style={{
                      border: "1px solid #d1d5db",
                      borderRadius: 8,
                      padding: "6px 12px",
                      fontSize: 13,
                      cursor: "pointer",
                      background: "#fff",
                    }}
                  >
                    {data.headerImage ? "Change" : "Upload"}
                    <input
                      type="file"
                      accept="image/jpeg,image/png"
                      style={{ display: "none" }}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const fd = new FormData();
                        fd.set("intent", "save_header_image");
                        fd.set("headerImageFile", file);
                        submit(fd, { method: "post", encType: "multipart/form-data" });
                      }}
                    />
                  </label>
                  {data.headerImage ? (
                    <s-button variant="tertiary" disabled={busy} onClick={() => submit({ intent: "clear_header_image" }, { method: "post" })}>
                      Remove
                    </s-button>
                  ) : null}
                </div>
              </div>
              <div style={{ fontSize: 12, color: "#9ca3af" }}>Sent 60 min after a shopper leaves checkout.</div>
            </div>
            <PhonePreview templateName="cart_recovery_2" params={discountParams} headerImage={data.headerImage} />
          </div>
        ) : null}

        {tab === "cod" ? (
          <div style={{ display: "flex", gap: 24, flexWrap: "wrap", alignItems: "flex-start" }}>
            <div style={{ flex: "1 1 260px", fontSize: 13, color: "#6b7280" }}>
              Sent when an order is placed.
            </div>
            <PhonePreview templateName="order_confirmation" headerImage={data.headerImage} />
          </div>
        ) : null}

        {tab === "tracking" ? (
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "flex-start" }}>
            <div style={{ flex: "1 1 200px", fontSize: 13, color: "#6b7280" }}>
              Sent when an Xpressbees or India Post tracking number is added.
            </div>
            <PhonePreview templateName="xbess_tracking" />
            <PhonePreview templateName="indiapost_tracking" />
          </div>
        ) : null}
      </div>

      {/* Chats */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, margin: "4px 0 10px", flexWrap: "wrap" }}>
        <Pills value={filter} options={CHAT_FILTERS} onChange={setFilter} />
        <s-link href="/app/abandoned-carts">Abandoned carts →</s-link>
      </div>
      <div className="wa-chats">
        <div className="wa-list" style={{ borderRight: `1px solid ${WA.line}`, display: "flex", flexDirection: "column", minHeight: 0 }}>
          <div style={{ padding: 8, borderBottom: `1px solid ${WA.line}` }}>
            <input
              type="search"
              placeholder="Search name or number"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{ width: "100%", boxSizing: "border-box", border: 0, background: "#f0f2f5", borderRadius: 8, padding: "8px 12px", fontSize: 13 }}
            />
          </div>
          <div style={{ overflowY: "auto", flex: 1 }}>
            {chats.length === 0 ? (
              <div style={{ padding: 20, fontSize: 13, color: WA.muted, textAlign: "center" }}>
                {filter === "inbound" ? "No inbound chats yet" : "No messages"}
              </div>
            ) : (
              chats.map((c) => {
                const active = open?.phone === c.phone;
                const meta = KIND_META[c.lastKind] || KIND_META.abandoned;
                return (
                  <button
                    key={c.phone}
                    type="button"
                    className="wa-row"
                    onClick={() => setOpenPhone(c.phone)}
                    style={{
                      display: "flex",
                      gap: 10,
                      width: "100%",
                      textAlign: "left",
                      border: 0,
                      borderBottom: `1px solid ${WA.line}`,
                      background: active ? "#f0f2f5" : "transparent",
                      padding: "10px 12px",
                      cursor: "pointer",
                    }}
                  >
                    <div
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: "50%",
                        background: avatarColor(c.phone),
                        color: "#fff",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: 14,
                        fontWeight: 600,
                        flexShrink: 0,
                      }}
                    >
                      {initials(c.name, c.phone)}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                        <span style={{ fontSize: 14, color: WA.ink, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {c.name || c.phone}
                        </span>
                        <span style={{ fontSize: 11, color: WA.muted, flexShrink: 0 }}>{listTime(c.lastAt)}</span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 2 }}>
                        {c.lastKind === "inbound" ? null : <Ticks status={c.lastStatus} />}
                        <span style={{ fontSize: 12.5, color: WA.muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                          {c.lastKind === "inbound" ? (c.lastRole === "user" ? "💬" : "🤖") : meta.icon}{" "}
                          {String(c.lastText || "").replace(/\s+/g, " ")}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="wa-pane" style={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
          {open ? (
            <>
              <div style={{ background: "#f0f2f5", padding: "10px 16px", display: "flex", alignItems: "center", gap: 10, borderBottom: `1px solid ${WA.line}` }}>
                <div
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: "50%",
                    background: avatarColor(open.phone),
                    color: "#fff",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  {initials(open.name, open.phone)}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14.5, color: WA.ink, fontWeight: 500 }}>{open.name || open.phone}</div>
                  <div style={{ fontSize: 12, color: WA.muted }}>{open.name ? open.phone : ""}</div>
                </div>
              </div>
              <div ref={scrollRef} style={{ ...CHAT_BG, flex: 1, overflowY: "auto", padding: "16px 6%", display: "flex", flexDirection: "column", gap: 10 }}>
                {open.messages
                  .filter((m) => filter === "all" || m.kind === filter)
                  .map((m, i, arr) => {
                    const meta = KIND_META[m.kind] || KIND_META.abandoned;
                    const newDay = i === 0 || dayIST(arr[i - 1].at) !== dayIST(m.at);
                    return (
                      <div key={m.id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        {newDay ? (
                          <div style={{ alignSelf: "center", background: "#fff", color: WA.muted, fontSize: 11.5, padding: "4px 10px", borderRadius: 8, boxShadow: "0 1px 0.5px rgba(11,20,26,.13)" }}>
                            {dayIST(m.at)}
                          </div>
                        ) : null}
                        {m.kind === "inbound" ? (
                          <InboundTurn msg={m} />
                        ) : (
                          <>
                            <div style={{ alignSelf: "flex-end", fontSize: 10.5, fontWeight: 600, color: meta.color, background: meta.bg, borderRadius: 999, padding: "1px 8px" }}>
                              {meta.label}{m.orderName ? ` · ${m.orderName}` : ""}
                            </div>
                            <Bubble msg={m} />
                          </>
                        )}
                      </div>
                    );
                  })}
              </div>
            </>
          ) : (
            <div style={{ ...CHAT_BG, flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: WA.muted, fontSize: 13 }}>
              Select a chat
            </div>
          )}
        </div>
      </div>
    </s-page>
  );
}
