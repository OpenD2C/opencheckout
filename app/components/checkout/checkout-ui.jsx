import { useEffect, useState } from "react";

export const BG = {
  canvas: "#eef0f5",
  card: "#ffffff",
  text: "#111827",
  muted: "#6b7280",
  faint: "#9ca3af",
  line: "#e5e7eb",
  blue: "#2563eb",
  green: "#15803d",
  greenBg: "#e3f6ea",
  red: "#dc2626",
};

/** ₹1290.00 — no thousands separator, two decimals. */
export function formatRupees(minor) {
  const n = Math.max(0, Number(minor) || 0) / 100;
  return `₹${n.toFixed(2)}`;
}

/** ₹200 — whole rupees for savings pills. */
export function formatRupeesShort(minor) {
  const n = Math.max(0, Number(minor) || 0) / 100;
  return `₹${Number.isInteger(n) ? n : n.toFixed(2)}`;
}

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round",
  strokeLinejoin: "round",
};

export function Icon({ name, size = 18, color = "currentColor", style }) {
  const common = { width: size, height: size, viewBox: "0 0 24 24", style: { color, flexShrink: 0, ...style } };
  switch (name) {
    case "back":
      return (
        <svg {...common}>
          <path d="M20 12H4M10 6l-6 6 6 6" {...stroke} strokeWidth={1.8} />
        </svg>
      );
    case "chevron-right":
      return (
        <svg {...common}>
          <path d="M9 6l6 6-6 6" {...stroke} />
        </svg>
      );
    case "chevron-down":
      return (
        <svg {...common}>
          <path d="M6 9l6 6 6-6" {...stroke} />
        </svg>
      );
    case "close":
      return (
        <svg {...common}>
          <path d="M6 6l12 12M18 6L6 18" {...stroke} strokeWidth={2} />
        </svg>
      );
    case "phone":
      return (
        <svg {...common}>
          <path
            d="M5 4h3l2 5-2.5 1.5a11 11 0 0 0 6 6L15 14l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"
            {...stroke}
          />
        </svg>
      );
    case "mail":
      return (
        <svg {...common}>
          <rect x="3" y="5" width="18" height="14" rx="2" {...stroke} />
          <path d="M3 7l9 6 9-6" {...stroke} />
        </svg>
      );
    case "truck":
      return (
        <svg {...common}>
          <path d="M3 6h11v9H3zM14 9h4l3 3v3h-7" {...stroke} />
          <circle cx="7" cy="17" r="1.8" {...stroke} />
          <circle cx="17" cy="17" r="1.8" {...stroke} />
        </svg>
      );
    case "upi":
      return (
        <svg {...common}>
          <path d="M10.6 3.5 18.5 12l-7.9 8.5 2.3-8.5z" fill="currentColor" opacity={0.45} />
          <path d="M5.5 3.5 13.4 12l-7.9 8.5 2.3-8.5z" fill="currentColor" />
        </svg>
      );
    case "card":
      return (
        <svg {...common}>
          <rect x="3" y="6" width="18" height="12" rx="2" {...stroke} />
          <path d="M3 10h18M7 15h4" {...stroke} />
        </svg>
      );
    case "bank":
      return (
        <svg {...common}>
          <path d="M3 9l9-5 9 5M5 10v7M9.5 10v7M14.5 10v7M19 10v7M3 20h18" {...stroke} />
        </svg>
      );
    case "wallet":
      return (
        <svg {...common}>
          <rect x="3" y="6" width="18" height="13" rx="2" {...stroke} />
          <path d="M16 12h5v4h-5a2 2 0 0 1 0-4z" {...stroke} />
        </svg>
      );
    case "paylater":
      return (
        <svg {...common}>
          <rect x="4" y="4" width="16" height="16" rx="3" {...stroke} />
          <circle cx="12" cy="12" r="3.5" {...stroke} />
          <path d="M12 10.5V12l1 1" {...stroke} />
        </svg>
      );
    case "cod":
      return (
        <svg {...common}>
          <rect x="3" y="6" width="18" height="12" rx="2" {...stroke} />
          <circle cx="12" cy="12" r="2.5" {...stroke} />
        </svg>
      );
    case "partial":
      return (
        <svg {...common}>
          <rect x="4" y="4" width="16" height="16" rx="3" {...stroke} />
          <path d="M9 9h6v6H9z" {...stroke} />
          <path d="M9 12h6" {...stroke} />
        </svg>
      );
    case "globe":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" {...stroke} />
          <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" {...stroke} />
        </svg>
      );
    case "user":
      return (
        <svg {...common}>
          <circle cx="12" cy="8" r="4" {...stroke} />
          <path d="M4 21a8 8 0 0 1 16 0" {...stroke} />
        </svg>
      );
    case "receipt":
      return (
        <svg {...common}>
          <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" {...stroke} />
          <path d="M9 8h6M9 12h6" {...stroke} />
        </svg>
      );
    case "external":
      return (
        <svg {...common}>
          <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" {...stroke} />
        </svg>
      );
    case "edit":
      return (
        <svg {...common}>
          <path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" {...stroke} />
        </svg>
      );
    case "gear":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="3" {...stroke} />
          <path
            d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3.1V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.1a2 2 0 1 1 0 4z"
            {...stroke}
            strokeWidth={1.3}
          />
        </svg>
      );
    case "shield":
      return (
        <svg {...common}>
          <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" {...stroke} />
          <path d="M9 12l2 2 4-4" {...stroke} />
        </svg>
      );
    case "lock-card":
      return (
        <svg {...common}>
          <rect x="2" y="6" width="15" height="10" rx="2" {...stroke} />
          <rect x="14" y="13" width="8" height="7" rx="1.5" {...stroke} />
          <path d="M16 13v-1.5a2 2 0 0 1 4 0V13" {...stroke} />
        </svg>
      );
    case "box":
      return (
        <svg {...common}>
          <path d="M3 7l9-4 9 4v10l-9 4-9-4z" {...stroke} />
          <path d="M3 7l9 4 9-4M12 11v10" {...stroke} />
        </svg>
      );
    case "pci":
      return (
        <svg {...common}>
          <path d="M14 17.5H4.5a1.5 1.5 0 0 1-1.5-1.5V6.5A1.5 1.5 0 0 1 4.5 5h14A1.5 1.5 0 0 1 20 6.5V10" {...stroke} strokeWidth={1.2} />
          <path d="M3 8.5h17M5.5 14h4" {...stroke} strokeWidth={1.2} />
          <path d="M18 11.5l3.5 1.3v2.7c0 2.4-1.6 3.9-3.5 4.5-1.9-.6-3.5-2.1-3.5-4.5v-2.7z" fill="currentColor" />
          <path d="M16.6 15.6l1 1 1.9-2" fill="none" stroke="#fff" strokeWidth={1.1} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "trust-secure":
      return (
        <svg {...common}>
          <path d="M3.2 9.4L15.6 4.6a1.2 1.2 0 0 1 1.5.7l.9 2.4" fill="none" stroke="currentColor" strokeWidth={1.2} strokeLinejoin="round" />
          <path d="M2.6 8.2l12.9-3.6 1 2.9H4.2a1.6 1.6 0 0 0-1.6 1.6z" fill="currentColor" opacity={0.85} />
          <path d="M14 18.5H4.2a1.6 1.6 0 0 1-1.6-1.6V9.1a1.6 1.6 0 0 1 1.6-1.6h12.2a1.6 1.6 0 0 1 1.6 1.6v2" {...stroke} strokeWidth={1.2} />
          <path d="M5 12h5M5 14.8h3" {...stroke} strokeWidth={1.2} />
          <path d="M16.2 14.2v-1.3a1.8 1.8 0 0 1 3.6 0v1.3" {...stroke} strokeWidth={1.2} />
          <rect x="14.8" y="14.2" width="6.4" height="5.6" rx="1" fill="currentColor" />
          <circle cx="18" cy="16.8" r="0.8" fill="#fff" />
        </svg>
      );
    case "trust-delivery":
      return (
        <svg {...common}>
          <path d="M9 9.5V5.5h6.5v7" {...stroke} strokeWidth={1.2} />
          <path d="M11.3 5.5v2.3l1-.6 1 .6V5.5" {...stroke} strokeWidth={1.1} />
          <path d="M4.5 12.5h11v4.8H4.5M15.5 10h3l2.5 3v4.3h-5.5" {...stroke} strokeWidth={1.2} />
          <path d="M16.8 10.8v2.4h3.4" {...stroke} strokeWidth={1.1} />
          <circle cx="7.5" cy="18" r="1.6" fill="#fff" stroke="currentColor" strokeWidth={1.2} />
          <circle cx="17.5" cy="18" r="1.6" fill="#fff" stroke="currentColor" strokeWidth={1.2} />
          <circle cx="5.5" cy="8" r="3.5" fill="currentColor" />
          <path d="M3.9 8l1.1 1.1 2-2.1" fill="none" stroke="#fff" strokeWidth={1.1} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "trust-verified":
      return (
        <svg {...common}>
          <path d="M12 2.5l8 3v6c0 5.2-3.5 8.6-8 10-4.5-1.4-8-4.8-8-10v-6z" {...stroke} strokeWidth={1.2} />
          <path d="M12 5.2l5.6 2.1v4.4c0 3.8-2.4 6.3-5.6 7.4-3.2-1.1-5.6-3.6-5.6-7.4V7.3z" {...stroke} strokeWidth={1.2} />
          <path d="M9.4 12l1.8 1.8 3.4-3.6" {...stroke} strokeWidth={1.3} />
        </svg>
      );
    case "pin":
      return (
        <svg {...common}>
          <path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" {...stroke} />
          <circle cx="12" cy="10" r="2.5" {...stroke} />
        </svg>
      );
    case "plus":
      return (
        <svg {...common}>
          <path d="M12 5v14M5 12h14" {...stroke} strokeWidth={2} />
        </svg>
      );
    case "check":
      return (
        <svg {...common}>
          <path d="M5 12l5 5 9-10" {...stroke} strokeWidth={2} />
        </svg>
      );
    default:
      return null;
  }
}

/** Green scalloped "%" badge used on coupon input and save pills. */
export function OfferBadge({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" style={{ flexShrink: 0 }} aria-hidden>
      <path
        d="M12 1.5l2.2 1.6 2.7-.3 1.1 2.5 2.5 1.1-.3 2.7 1.6 2.2-1.6 2.2.3 2.7-2.5 1.1-1.1 2.5-2.7-.3L12 22.5l-2.2-1.6-2.7.3-1.1-2.5-2.5-1.1.3-2.7L2.2 12l1.6-2.2-.3-2.7 2.5-1.1 1.1-2.5 2.7.3z"
        fill="#2f7d32"
      />
      <path d="M9 15l6-6" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="9.3" cy="9.3" r="1.2" fill="#fff" />
      <circle cx="14.7" cy="14.7" r="1.2" fill="#fff" />
    </svg>
  );
}

export function SavePill({ children, style }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "6px",
        padding: "4px 10px 4px 6px",
        borderRadius: "8px",
        background: BG.greenBg,
        color: BG.green,
        fontSize: "12.5px",
        fontWeight: 500,
        lineHeight: 1.2,
        ...style,
      }}
    >
      <OfferBadge size={16} />
      {children}
    </span>
  );
}

export function IconTile({ name }) {
  return (
    <span
      style={{
        width: "28px",
        height: "28px",
        borderRadius: "7px",
        border: `1px solid #d1d5db`,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        color: "#374151",
        background: "#fff",
      }}
    >
      <Icon name={name} size={16} />
    </span>
  );
}

export function Card({ children, style, ...rest }) {
  return (
    <div
      {...rest}
      style={{
        background: BG.card,
        borderRadius: "14px",
        margin: "0 12px 10px",
        padding: "13px",
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export function PriceStack({ strikeMinor, priceMinor, size = 16 }) {
  const showStrike = Number(strikeMinor) > Number(priceMinor);
  return (
    <span style={{ display: "inline-flex", alignItems: "baseline", gap: "6px", whiteSpace: "nowrap" }}>
      {showStrike ? (
        <span style={{ fontSize: `${size - 3}px`, color: BG.faint, textDecoration: "line-through" }}>
          {formatRupees(strikeMinor)}
        </span>
      ) : null}
      <span style={{ fontSize: `${size}px`, fontWeight: 700, color: BG.text }}>{formatRupees(priceMinor)}</span>
    </span>
  );
}

/** Slide-up sheet with a dark round close button floating above it (Order Summary / Account). */
export function BottomSheet({ open, onClose, title, children, fullHeight = false, hideClose = false }) {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (open) {
      setMounted(true);
      const id = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(id);
    }
    setVisible(false);
    const t = setTimeout(() => setMounted(false), 220);
    return () => clearTimeout(t);
  }, [open]);

  if (!mounted) return null;

  return (
    <div style={{ position: "absolute", inset: 0, zIndex: 3000 }}>
      <div
        onClick={hideClose ? undefined : onClose}
        style={{
          position: "absolute",
          inset: 0,
          background: "rgba(17, 24, 39, 0.45)",
          opacity: visible ? 1 : 0,
          transition: "opacity 200ms ease",
        }}
      />
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          top: fullHeight ? 0 : undefined,
          maxHeight: fullHeight ? undefined : "82%",
          display: "flex",
          flexDirection: "column",
          transform: visible ? "translateY(0)" : "translateY(100%)",
          transition: "transform 240ms cubic-bezier(0.32, 0.72, 0, 1)",
        }}
      >
        {!hideClose && !fullHeight ? (
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            style={{
              alignSelf: "center",
              width: "36px",
              height: "32px",
              borderRadius: "50%",
              border: "none",
              background: "rgba(31, 41, 55, 0.85)",
              color: "#fff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              marginBottom: "12px",
              cursor: "pointer",
            }}
          >
            <Icon name="close" size={18} />
          </button>
        ) : null}
        <div
          style={{
            background: "#fff",
            borderRadius: fullHeight ? 0 : "20px 20px 0 0",
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            flex: fullHeight ? 1 : undefined,
            overflow: "hidden",
          }}
        >
          {title ? (
            <div style={{ padding: "15px 16px 10px", fontSize: "15px", fontWeight: 500, color: BG.text }}>
              {title}
            </div>
          ) : null}
          <div
            style={{
              overflowY: "auto",
              WebkitOverflowScrolling: "touch",
              background: BG.canvas,
              flex: 1,
              minHeight: 0,
              paddingBottom: "calc(12px + env(safe-area-inset-bottom, 0px))",
            }}
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

export function Spinner({ size = 36, color = BG.blue }) {
  return (
    <span
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        border: `3px solid ${color}22`,
        borderTopColor: color,
        display: "inline-block",
        animation: "bgSpin 0.8s linear infinite",
      }}
    />
  );
}

export function Toggle({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      style={{
        width: "40px",
        height: "24px",
        borderRadius: "999px",
        border: "none",
        padding: "2px",
        background: checked ? BG.blue : "#d1d5db",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: checked ? "flex-end" : "flex-start",
        cursor: "pointer",
        transition: "background 150ms ease",
        flexShrink: 0,
      }}
    >
      <span style={{ width: "20px", height: "20px", borderRadius: "50%", background: "#fff", boxShadow: "0 1px 2px rgba(0,0,0,.2)" }} />
    </button>
  );
}

const TRUST_GREY = "#9aa1ad";

function PciBadgeIcon() {
  return (
    <svg width="19" height="19" viewBox="0 0 32 32" aria-hidden>
      <path d="M16 2.5l11 4v8.2c0 7-4.7 12-11 14.8C9.7 26.7 5 21.7 5 14.7V6.5z" fill={TRUST_GREY} />
      <path d="M10.5 16.2l3.8 3.8 7.4-7.6" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SecuredBadgeIcon() {
  return (
    <svg width="24" height="21" viewBox="0 0 38 34" aria-hidden>
      <path d="M19 1.5l14 3.6v12.4c0 7.4-6 12.6-14 15-8-2.4-14-7.6-14-15V5.1z" fill={TRUST_GREY} />
      <text x="19" y="12.5" textAnchor="middle" fontSize="7.5" fontWeight="800" fill="#fff" fontFamily="Arial, sans-serif">100%</text>
      <rect x="1" y="14.5" width="36" height="7.5" rx="1.5" fill="#fff" stroke={TRUST_GREY} strokeWidth="1.2" />
      <text x="19" y="20.4" textAnchor="middle" fontSize="5.6" fontWeight="800" fill={TRUST_GREY} fontFamily="Arial, sans-serif" letterSpacing="0.3">SECURED</text>
    </svg>
  );
}

function VerifiedBadgeIcon() {
  return (
    <svg width="20" height="21" viewBox="0 0 32 34" aria-hidden>
      <path d="M10 22l-3 10 5-2.5 3 4 1-9.5zM22 22l3 10-5-2.5-3 4-1-9.5z" fill={TRUST_GREY} opacity="0.75" />
      <path d="M16 1.5l11 4v7.8c0 6.4-4.6 10.8-11 13.2-6.4-2.4-11-6.8-11-13.2V5.5z" fill={TRUST_GREY} />
      <path d="M11 13.6l3.4 3.4 6.6-6.8" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** "Powered by Easebuzz" + PCI / secured / verified badges (under the phone step's Continue). */
export function PoweredByEasebuzz() {
  const badges = [
    { icon: <PciBadgeIcon />, top: "PCI DSS", bottom: "Certified" },
    { icon: <SecuredBadgeIcon />, top: "Secured", bottom: "Payments" },
    { icon: <VerifiedBadgeIcon />, top: "Verified", bottom: "Merchant" },
  ];
  return (
    <div style={{ width: "100%", display: "flex", flexDirection: "column", alignItems: "center", marginTop: "22px" }}>
      <svg width="84" height="37" viewBox="0 0 132 58" aria-label="Powered by">
        <defs>
          <path id="bg-powered-arc" d="M14 50 A60 60 0 0 1 118 50" fill="none" />
        </defs>
        <text fontSize="15" fill="#6b7280" letterSpacing="2" fontFamily="inherit">
          <textPath href="#bg-powered-arc" startOffset="50%" textAnchor="middle">Powered By</textPath>
        </text>
        <g transform="translate(57 32)" fill="none" stroke="#6b7280" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 1l8 3v5.5c0 5-3.4 8.4-8 10-4.6-1.6-8-5-8-10V4z" />
          <rect x="5.6" y="9" width="6.8" height="5.2" rx="1" />
          <path d="M7 9V7.4a2 2 0 0 1 4 0V9" />
        </g>
      </svg>
      <img src="/easebuzz-logo.svg" alt="Easebuzz" width={88} height={13} style={{ display: "block", marginTop: "4px" }} />
      <div style={{ display: "flex", justifyContent: "center", gap: "14px", marginTop: "12px", width: "100%" }}>
        {badges.map((b) => (
          <div key={b.top} style={{ display: "flex", alignItems: "center", gap: "5px" }}>
            {b.icon}
            <span style={{ display: "flex", flexDirection: "column", lineHeight: 1.2 }}>
              <span style={{ fontSize: "10px", fontWeight: 600, color: "#4b5563" }}>{b.top}</span>
              <span style={{ fontSize: "9px", color: "#6b7280" }}>{b.bottom}</span>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
