import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Form,
  useActionData,
  useFetcher,
  useLoaderData,
} from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { validateEasebuzzCredentials } from "../services/easebuzz.server";
import { validateRazorpayCredentials } from "../services/razorpay.server";

const PAYMENT_PROCESSORS = [
  {
    id: "easebuzz",
    name: "Easebuzz",
    description: "Payment gateway for cards, UPI, netbanking, and wallets.",
    brandColor: "#2563EB",
    accentColor: "#EFF6FF",
    methods: ["UPI", "Cards", "Netbanking", "Wallets"],
  },
  {
    id: "razorpay",
    name: "Razorpay",
    description: "Full-stack payments suite trusted by Indian businesses.",
    brandColor: "#0F4C81",
    accentColor: "#E8F4FC",
    methods: ["UPI", "Cards", "EMI", "Wallets"],
  },
  {
    id: "cashfree",
    name: "Cashfree",
    description: "Instant payouts and broad payment coverage.",
    brandColor: "#7C3AED",
    accentColor: "#F3E8FF",
    methods: ["UPI", "Cards", "Pay Later", "BNPL"],
  },
  {
    id: "payu",
    name: "PayU",
    description: "Enterprise-grade gateway for domestic and global payments.",
    brandColor: "#059669",
    accentColor: "#ECFDF5",
    methods: ["UPI", "Cards", "Netbanking"],
  },
  {
    id: "ccavenue",
    name: "CCAvenue",
    description: "Multi-currency payment aggregator for Shopify India stores.",
    brandColor: "#DC2626",
    accentColor: "#FEF2F2",
    methods: ["Cards", "UPI", "Netbanking", "EMI"],
  },
  {
    id: "paytm",
    name: "Paytm",
    description: "Wallet, UPI, and card payments via Paytm Payment Gateway.",
    brandColor: "#0284C7",
    accentColor: "#E0F2FE",
    methods: ["Paytm Wallet", "UPI", "Cards"],
  },
  {
    id: "cred",
    name: "CRED",
    description: "Premium payment experience for CRED members.",
    brandColor: "#1F2937",
    accentColor: "#F3F4F6",
    methods: ["CRED Pay", "UPI", "Cards"],
  },
  {
    id: "phonepe",
    name: "PhonePe",
    description: "UPI-first payments with deep wallet and app integrations.",
    brandColor: "#5B21B6",
    accentColor: "#EDE9FE",
    methods: ["PhonePe UPI", "UPI", "Cards"],
  },
];

const EMPTY_PROCESSOR = {
  enabled: false,
  merchantKey: "",
  salt: "",
  environment: "test",
  webhookSecret: "",
  merchantAccountName: "",
  isPrimary: false,
};

function mapProcessorIntegration(row) {
  if (!row) return { ...EMPTY_PROCESSOR };
  return {
    enabled: row.enabled,
    merchantKey: row.merchantKey ?? "",
    salt: row.salt ?? "",
    environment: row.environment ?? "test",
    webhookSecret: row.webhookSecret ?? "",
    merchantAccountName: row.merchantAccountName ?? "",
    isPrimary: row.isPrimary,
  };
}

function integrationsToMap(rows) {
  const map = {};
  for (const row of rows) {
    map[row.processor] = row;
  }
  return map;
}

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);

  const rows = await prisma.paymentProcessorIntegration.findMany({
    where: { shop: session.shop },
  });
  const byProcessor = integrationsToMap(rows);
  const integrations = {};
  for (const processor of PAYMENT_PROCESSORS) {
    integrations[processor.id] = mapProcessorIntegration(byProcessor[processor.id]);
  }
  const primaryRow = rows.find((row) => row.isPrimary);

  return {
    integrations,
    easebuzz: integrations.easebuzz,
    razorpay: integrations.razorpay,
    primaryProcessorId: primaryRow?.processor ?? "",
  };
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = String(formData.get("intent") ?? "");

  if (intent === "save-easebuzz") {
    const merchantKey = String(formData.get("merchantKey") ?? "").trim();
    const salt = String(formData.get("salt") ?? "").trim();
    const environment =
      String(formData.get("environment") ?? "test") === "production"
        ? "production"
        : "test";
    const enabled = formData.get("enabled") === "on";
    const webhookSecret = String(formData.get("webhookSecret") ?? "").trim();
    let merchantAccountName = String(formData.get("merchantAccountName") ?? "").trim();

    if (!merchantKey || !salt) {
      return { success: false, error: "Merchant key and salt are required." };
    }

    const validation = await validateEasebuzzCredentials({
      key: merchantKey,
      salt,
      environment,
    });

    if (!validation.valid) {
      return {
        success: false,
        error: validation.message || "Could not verify Easebuzz credentials.",
      };
    }

    if (!merchantAccountName && validation.accountName) {
      merchantAccountName = validation.accountName;
    }

    await prisma.$transaction(async (tx) => {
      await tx.paymentProcessorIntegration.upsert({
        where: {
          shop_processor: {
            shop: session.shop,
            processor: "easebuzz",
          },
        },
        create: {
          shop: session.shop,
          processor: "easebuzz",
          enabled,
          merchantKey,
          salt,
          environment,
          webhookSecret: webhookSecret || null,
          merchantAccountName: merchantAccountName || null,
        },
        update: {
          enabled,
          merchantKey,
          salt,
          environment,
          webhookSecret: webhookSecret || null,
          merchantAccountName: merchantAccountName || null,
        },
      });
    });

    return { success: true, processor: "easebuzz" };
  }

  if (intent === "save-razorpay") {
    const merchantKey = String(formData.get("merchantKey") ?? "").trim();
    const salt = String(formData.get("salt") ?? "").trim();
    const environment =
      String(formData.get("environment") ?? "test") === "production"
        ? "production"
        : "test";
    const enabled = formData.get("enabled") === "on";
    const webhookSecret = String(formData.get("webhookSecret") ?? "").trim();
    let merchantAccountName = String(formData.get("merchantAccountName") ?? "").trim();

    if (!merchantKey || !salt) {
      return { success: false, error: "Key ID and Key Secret are required." };
    }

    const validation = await validateRazorpayCredentials({
      key: merchantKey,
      secret: salt,
      environment,
    });

    if (!validation.valid) {
      return {
        success: false,
        error: validation.message || "Could not verify Razorpay credentials.",
      };
    }

    if (!merchantAccountName && validation.accountName) {
      merchantAccountName = validation.accountName;
    }

    await prisma.$transaction(async (tx) => {
      await tx.paymentProcessorIntegration.upsert({
        where: {
          shop_processor: {
            shop: session.shop,
            processor: "razorpay",
          },
        },
        create: {
          shop: session.shop,
          processor: "razorpay",
          enabled,
          merchantKey,
          salt,
          environment,
          webhookSecret: webhookSecret || null,
          merchantAccountName: merchantAccountName || null,
        },
        update: {
          enabled,
          merchantKey,
          salt,
          environment,
          webhookSecret: webhookSecret || null,
          merchantAccountName: merchantAccountName || null,
        },
      });
    });

    return { success: true, processor: "razorpay" };
  }

  if (intent === "set-primary") {
    const processorId = String(formData.get("processorId") ?? "").trim();
    if (!processorId) {
      return { success: false, error: "Processor is required." };
    }

    try {
      await prisma.$transaction(async (tx) => {
        await tx.paymentProcessorIntegration.updateMany({
          where: { shop: session.shop },
          data: { isPrimary: false },
        });

        const existing = await tx.paymentProcessorIntegration.findUnique({
          where: {
            shop_processor: { shop: session.shop, processor: processorId },
          },
        });

        if (!existing || !existing.merchantKey?.trim() || !existing.salt?.trim()) {
          throw new Error("Save API credentials for this processor before setting it as primary.");
        }

        await tx.paymentProcessorIntegration.update({
          where: { id: existing.id },
          data: { isPrimary: true, enabled: true },
        });
      });
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Could not update primary processor.",
      };
    }

    return { success: true, primaryProcessorId: processorId };
  }

  return { success: false, error: "Unknown action." };
};

function IntegrationStatusBanner({ status, processorName }) {
  if (status.kind === "active_primary") {
    return (
      <s-banner tone="success" heading="Active at checkout">
        {processorName} is your primary processor. Customers will pay through this gateway.
      </s-banner>
    );
  }

  if (status.kind === "configured_inactive") {
    return (
      <s-banner tone="warning" heading="Configured but inactive">
        Credentials are saved for {processorName}. Turn on &quot;Enable {processorName}&quot; below to use it at checkout.
      </s-banner>
    );
  }

  if (status.kind === "active") {
    return (
      <s-banner tone="info" heading="Enabled">
        {processorName} is enabled. Set it as primary to use it at checkout.
      </s-banner>
    );
  }

  return (
    <s-banner tone="info" heading="Not configured">
      Add and verify API credentials below to connect {processorName}.
    </s-banner>
  );
}

const CONFIGURABLE_PROCESSOR_IDS = new Set(["easebuzz", "razorpay"]);

function isProcessorConfigured(integration) {
  return Boolean(integration?.merchantKey?.trim() && integration?.salt?.trim());
}

function resolveProcessorStatus(integration, { processorId, primaryProcessorId }) {
  const configurable = CONFIGURABLE_PROCESSOR_IDS.has(processorId);

  if (!configurable) {
    return {
      kind: "coming_soon",
      label: "Coming soon",
      background: "#F3F4F6",
      color: "#6B7280",
      detail: "Setup not available yet",
      detailColor: "#9CA3AF",
    };
  }

  if (!isProcessorConfigured(integration)) {
    return {
      kind: "not_configured",
      label: "Not configured",
      background: "#F3F4F6",
      color: "#4B5563",
      detail: "Add API credentials to connect",
      detailColor: "#9CA3AF",
    };
  }

  const enabled = Boolean(integration.enabled);
  const isPrimary = primaryProcessorId === processorId;
  const accountLabel =
    integration.merchantAccountName?.trim() ||
    `${integration.environment === "production" ? "Production" : "Test"} · ${integration.merchantKey.trim()}`;

  if (enabled && isPrimary) {
    return {
      kind: "active_primary",
      label: "Active",
      background: "#DCFCE7",
      color: "#166534",
      detail: accountLabel,
      detailColor: "#166534",
      secondaryLabel: "Primary",
      secondaryBackground: "#BBF7D0",
      secondaryColor: "#14532D",
    };
  }

  if (enabled) {
    return {
      kind: "active",
      label: "Active",
      background: "#DBEAFE",
      color: "#1D4ED8",
      detail: accountLabel,
      detailColor: "#1D4ED8",
    };
  }

  return {
    kind: "configured_inactive",
    label: "Configured",
    background: "#FEF3C7",
    color: "#92400E",
    detail: accountLabel,
    detailColor: "#B45309",
    secondaryLabel: "Inactive",
    secondaryBackground: "#FDE68A",
    secondaryColor: "#78350F",
  };
}

function StatusPill({ label, background, color }) {
  return (
    <span
      style={{
        display: "inline-block",
        padding: "4px 10px",
        borderRadius: "999px",
        fontSize: "12px",
        fontWeight: 600,
        background,
        color,
      }}
    >
      {label}
    </span>
  );
}

function ProcessorStatusBadges({ status }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
      <StatusPill label={status.label} background={status.background} color={status.color} />
      {status.secondaryLabel ? (
        <StatusPill
          label={status.secondaryLabel}
          background={status.secondaryBackground}
          color={status.secondaryColor}
        />
      ) : null}
    </div>
  );
}

function ProcessorCard({
  processor,
  selected,
  status,
  onSelect,
  onSetPrimary,
}) {
  const initials = processor.name
    .split(/\s+/)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const canSetPrimary =
    CONFIGURABLE_PROCESSOR_IDS.has(processor.id) && status.kind !== "not_configured" && status.kind !== "coming_soon";
  const isPrimary = status.kind === "active_primary";

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(processor.id)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(processor.id);
        }
      }}
      style={{
        width: "100%",
        textAlign: "left",
        cursor: "pointer",
        border: selected ? `2px solid ${processor.brandColor}` : "1px solid #E5E7EB",
        borderRadius: "12px",
        padding: "16px",
        background: selected ? processor.accentColor : "#FFFFFF",
        boxShadow: selected ? `0 0 0 1px ${processor.brandColor}22` : "none",
        transition: "border-color 0.15s ease, box-shadow 0.15s ease",
        boxSizing: "border-box",
        opacity: status.kind === "coming_soon" ? 0.88 : 1,
      }}
    >
      <div style={{ display: "flex", gap: "12px", alignItems: "flex-start" }}>
        <div
          style={{
            width: "44px",
            height: "44px",
            borderRadius: "10px",
            background: processor.brandColor,
            color: "#FFFFFF",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontWeight: 700,
            fontSize: "14px",
            flexShrink: 0,
          }}
        >
          {initials}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "4px" }}>
            <span style={{ fontSize: "16px", fontWeight: 700, color: "#111827" }}>{processor.name}</span>
            <ProcessorStatusBadges status={status} />
          </div>
          <p style={{ margin: 0, fontSize: "13px", color: "#6B7280", lineHeight: 1.45 }}>{processor.description}</p>
          <p style={{ margin: "8px 0 0", fontSize: "13px", fontWeight: 600, color: status.detailColor }}>
            {status.detail}
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "10px" }}>
            {processor.methods.map((method) => (
              <span
                key={method}
                style={{
                  fontSize: "11px",
                  fontWeight: 600,
                  padding: "3px 8px",
                  borderRadius: "6px",
                  background: "#FFFFFF",
                  border: "1px solid #E5E7EB",
                  color: "#374151",
                }}
              >
                {method}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div
        style={{ marginTop: "14px", display: "flex", justifyContent: "flex-end" }}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
        role="presentation"
      >
        {canSetPrimary ? (
          <s-button variant={isPrimary ? "primary" : "secondary"} disabled={isPrimary} onClick={() => onSetPrimary(processor.id)}>
            {isPrimary ? "Active at checkout" : "Set as primary"}
          </s-button>
        ) : (
          <s-button variant="secondary" disabled>
            {status.kind === "coming_soon" ? "Coming soon" : "Configure first"}
          </s-button>
        )}
      </div>
    </div>
  );
}

function credentialsFingerprint(merchantKey, salt, environment) {
  return `${merchantKey.trim()}|${salt.trim()}|${environment}`;
}

function EasebuzzIntegrationForm({ initial, brandColor }) {
  const validateFetcher = useFetcher();
  const [merchantKey, setMerchantKey] = useState(initial.merchantKey);
  const [salt, setSalt] = useState(initial.salt);
  const [environment, setEnvironment] = useState(initial.environment);
  const [webhookSecret, setWebhookSecret] = useState(initial.webhookSecret);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [merchantAccountName, setMerchantAccountName] = useState(initial.merchantAccountName);
  const [verification, setVerification] = useState({ status: "idle" });
  const debounceRef = useRef(null);
  const pendingFingerprintRef = useRef(null);
  const hydratedFromServerRef = useRef(false);

  const trimmedKey = merchantKey.trim();
  const trimmedSalt = salt.trim();
  const currentFingerprint = credentialsFingerprint(merchantKey, salt, environment);
  const isValidating =
    validateFetcher.state === "submitting" || validateFetcher.state === "loading";

  useEffect(() => {
    if (hydratedFromServerRef.current) return;
    hydratedFromServerRef.current = true;
    setMerchantKey(initial.merchantKey);
    setSalt(initial.salt);
    setEnvironment(initial.environment);
    setWebhookSecret(initial.webhookSecret);
    setEnabled(initial.enabled);
    setMerchantAccountName(initial.merchantAccountName);
  }, [initial]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);

    if (!trimmedKey || !trimmedSalt) {
      setVerification({ status: "idle" });
      pendingFingerprintRef.current = null;
      return;
    }

    debounceRef.current = setTimeout(() => {
      const fingerprint = credentialsFingerprint(merchantKey, salt, environment);
      pendingFingerprintRef.current = fingerprint;
      setVerification({ status: "loading" });
      validateFetcher.submit(
        JSON.stringify({ key: trimmedKey, salt: trimmedSalt, environment }),
        {
          method: "POST",
          action: "/api/payment-processors/easebuzz/validate",
          encType: "application/json",
        },
      );
    }, 800);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [merchantKey, salt, environment]);

  useEffect(() => {
    if (validateFetcher.state !== "idle" || !validateFetcher.data) return;
    if (pendingFingerprintRef.current !== currentFingerprint) return;

    const result = validateFetcher.data;
    if (result.valid) {
      setVerification({ status: "valid", ...result });
      if (result.businessName) {
        setMerchantAccountName(result.businessName);
      } else {
        setMerchantAccountName((prev) => (prev.trim() ? prev : result.accountName || prev));
      }
    } else {
      setVerification({
        status: "invalid",
        message: result.message,
        suggestedEnvironment: result.suggestedEnvironment,
        accountName: result.accountName,
        merchantKey: result.merchantKey,
        payModeLabel: result.payModeLabel,
      });
    }
  }, [validateFetcher.state, validateFetcher.data, currentFingerprint]);

  const displayAccountName =
    merchantAccountName.trim() ||
    verification.accountName ||
    "Enter account name from Easebuzz dashboard";

  const displayMerchantKey = verification.merchantKey || trimmedKey || "—";

  const canSave =
    verification.status === "valid" &&
    pendingFingerprintRef.current === currentFingerprint &&
    !isValidating;

  return (
    <Form method="post">
      <input type="hidden" name="intent" value="save-easebuzz" />
      <input type="hidden" name="merchantAccountName" value={merchantAccountName} />
      <s-box padding="base" borderWidth="base" borderRadius="base" style={{ borderLeft: `4px solid ${brandColor}` }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px", flexWrap: "wrap", marginBottom: "16px" }}>
          <div style={{ flex: 1, minWidth: "200px" }}>
            <p style={{ margin: "0 0 4px", fontSize: "13px", color: "#6B7280", fontWeight: 600 }}>Easebuzz account</p>
            <p style={{ margin: 0, fontSize: "17px", fontWeight: 700, color: "#111827" }}>{displayAccountName}</p>
            <p style={{ margin: "4px 0 0", fontSize: "14px", color: "#374151" }}>
              Merchant key: <strong>{displayMerchantKey}</strong>
              {verification.payModeLabel ? ` · ${verification.payModeLabel}` : null}
            </p>
            {verification.status === "loading" || isValidating ? (
              <p style={{ margin: "6px 0 0", fontSize: "13px", color: "#6B7280" }}>Verifying credentials…</p>
            ) : null}
            {verification.status === "valid" ? (
              <p style={{ margin: "6px 0 0", fontSize: "13px", color: "#166534" }}>{verification.message}</p>
            ) : null}
            {verification.status === "invalid" ? (
              <p style={{ margin: "6px 0 0", fontSize: "13px", color: "#B91C1C" }}>{verification.message}</p>
            ) : null}
            {verification.suggestedEnvironment ? (
              <p style={{ margin: "6px 0 0", fontSize: "13px", color: "#B45309" }}>
                Switch pay mode to{" "}
                {verification.suggestedEnvironment === "production" ? "Production" : "Test"} to match these keys.
              </p>
            ) : null}
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: "10px", cursor: "pointer", fontWeight: 600, fontSize: "14px" }}>
            <input type="checkbox" name="enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Enable Easebuzz
          </label>
        </div>

        <s-grid gap="base" columns="2">
          <s-text-field
            label="Account name"
            name="merchantAccountNameDisplay"
            value={merchantAccountName}
            onInput={(e) => setMerchantAccountName(e.target.value)}
            placeholder="e.g. Your store name in Easebuzz"
            details="From Easebuzz dashboard (Settings). Shown to identify which merchant these keys belong to."
          />
          <s-text-field
            label="Merchant key"
            name="merchantKey"
            value={merchantKey}
            onInput={(e) => setMerchantKey(e.target.value)}
            placeholder="Your Easebuzz merchant key"
            details="From Easebuzz dashboard → API credentials."
            required
          />
          <s-text-field
            label="Salt"
            name="salt"
            value={salt}
            onInput={(e) => setSalt(e.target.value)}
            placeholder="Your merchant salt"
            details="Used to sign Initiate Payment and Transaction API calls."
            required
          />
          <div>
            <label htmlFor="easebuzz-environment" style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}>
              Pay mode
            </label>
            <select
              id="easebuzz-environment"
              name="environment"
              value={environment}
              onChange={(e) => setEnvironment(e.target.value)}
              style={{ width: "100%", padding: "12px", border: "1px solid #d1d5db", borderRadius: "8px", background: "white", fontSize: "14px" }}
            >
              <option value="test">Test</option>
              <option value="production">Production</option>
            </select>
            <p style={{ margin: "6px 0 0", fontSize: "12px", color: "#6B7280" }}>Same as SDK pay_mode: test or production.</p>
          </div>
          <s-text-field
            label="Webhook secret (optional)"
            name="webhookSecret"
            value={webhookSecret}
            onInput={(e) => setWebhookSecret(e.target.value)}
            placeholder="Webhook signing secret"
            details="For verifying Easebuzz payment status callbacks."
          />
        </s-grid>

        <s-divider />

        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "8px" }}>
          <s-button type="submit" variant="primary" disabled={!canSave}>
            Save Easebuzz settings
          </s-button>
        </div>
      </s-box>
    </Form>
  );
}

function RazorpayIntegrationForm({ initial, brandColor }) {
  const validateFetcher = useFetcher();
  const [merchantKey, setMerchantKey] = useState(initial.merchantKey);
  const [salt, setSalt] = useState(initial.salt);
  const [environment, setEnvironment] = useState(initial.environment);
  const [webhookSecret, setWebhookSecret] = useState(initial.webhookSecret);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [merchantAccountName, setMerchantAccountName] = useState(initial.merchantAccountName);
  const [verification, setVerification] = useState({ status: "idle" });
  const debounceRef = useRef(null);
  const pendingFingerprintRef = useRef(null);
  const hydratedFromServerRef = useRef(false);

  const trimmedKey = merchantKey.trim();
  const trimmedSalt = salt.trim();
  const currentFingerprint = credentialsFingerprint(merchantKey, salt, environment);
  const isValidating =
    validateFetcher.state === "submitting" || validateFetcher.state === "loading";

  useEffect(() => {
    if (hydratedFromServerRef.current) return;
    hydratedFromServerRef.current = true;
    setMerchantKey(initial.merchantKey);
    setSalt(initial.salt);
    setEnvironment(initial.environment);
    setWebhookSecret(initial.webhookSecret);
    setEnabled(initial.enabled);
    setMerchantAccountName(initial.merchantAccountName);
  }, [initial]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);

    if (!trimmedKey || !trimmedSalt) {
      setVerification({ status: "idle" });
      pendingFingerprintRef.current = null;
      return;
    }

    debounceRef.current = setTimeout(() => {
      const fingerprint = credentialsFingerprint(merchantKey, salt, environment);
      pendingFingerprintRef.current = fingerprint;
      setVerification({ status: "loading" });
      validateFetcher.submit(
        JSON.stringify({ key: trimmedKey, secret: trimmedSalt, environment }),
        {
          method: "POST",
          action: "/api/payment-processors/razorpay/validate",
          encType: "application/json",
        },
      );
    }, 800);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [merchantKey, salt, environment]);

  useEffect(() => {
    if (validateFetcher.state !== "idle" || !validateFetcher.data) return;
    if (pendingFingerprintRef.current !== currentFingerprint) return;

    const result = validateFetcher.data;
    if (result.valid) {
      setVerification({ status: "valid", ...result });
      setMerchantAccountName((prev) => (prev.trim() ? prev : result.accountName || prev));
    } else {
      setVerification({
        status: "invalid",
        message: result.message,
        suggestedEnvironment: result.suggestedEnvironment,
        accountName: result.accountName,
        merchantKey: result.merchantKey,
        payModeLabel: result.payModeLabel,
      });
    }
  }, [validateFetcher.state, validateFetcher.data, currentFingerprint]);

  const displayAccountName =
    merchantAccountName.trim() ||
    verification.accountName ||
    "Enter account name from Razorpay dashboard";

  const displayMerchantKey = verification.merchantKey || trimmedKey || "—";

  const canSave =
    verification.status === "valid" &&
    pendingFingerprintRef.current === currentFingerprint &&
    !isValidating;

  return (
    <Form method="post">
      <input type="hidden" name="intent" value="save-razorpay" />
      <input type="hidden" name="merchantAccountName" value={merchantAccountName} />
      <s-box padding="base" borderWidth="base" borderRadius="base" style={{ borderLeft: `4px solid ${brandColor}` }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px", flexWrap: "wrap", marginBottom: "16px" }}>
          <div style={{ flex: 1, minWidth: "200px" }}>
            <p style={{ margin: "0 0 4px", fontSize: "13px", color: "#6B7280", fontWeight: 600 }}>Razorpay account</p>
            <p style={{ margin: 0, fontSize: "17px", fontWeight: 700, color: "#111827" }}>{displayAccountName}</p>
            <p style={{ margin: "4px 0 0", fontSize: "14px", color: "#374151" }}>
              Key ID: <strong>{displayMerchantKey}</strong>
              {verification.payModeLabel ? ` · ${verification.payModeLabel}` : null}
            </p>
            {verification.status === "loading" || isValidating ? (
              <p style={{ margin: "6px 0 0", fontSize: "13px", color: "#6B7280" }}>Verifying credentials…</p>
            ) : null}
            {verification.status === "valid" ? (
              <p style={{ margin: "6px 0 0", fontSize: "13px", color: "#166534" }}>{verification.message}</p>
            ) : null}
            {verification.status === "invalid" ? (
              <p style={{ margin: "6px 0 0", fontSize: "13px", color: "#B91C1C" }}>{verification.message}</p>
            ) : null}
            {verification.suggestedEnvironment ? (
              <p style={{ margin: "6px 0 0", fontSize: "13px", color: "#B45309" }}>
                Switch mode to{" "}
                {verification.suggestedEnvironment === "production" ? "Production" : "Test"} to match these keys.
              </p>
            ) : null}
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: "10px", cursor: "pointer", fontWeight: 600, fontSize: "14px" }}>
            <input type="checkbox" name="enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Enable Razorpay
          </label>
        </div>

        <s-grid gap="base" columns="2">
          <s-text-field
            label="Account name"
            name="merchantAccountNameDisplay"
            value={merchantAccountName}
            onInput={(e) => setMerchantAccountName(e.target.value)}
            placeholder="e.g. Your store name in Razorpay"
            details="Shown to identify which merchant these keys belong to."
          />
          <s-text-field
            label="Key ID"
            name="merchantKey"
            value={merchantKey}
            onInput={(e) => setMerchantKey(e.target.value)}
            placeholder="rzp_live_… or rzp_test_…"
            details="From Razorpay dashboard → Account & Settings → API Keys."
            required
          />
          <s-text-field
            label="Key Secret"
            name="salt"
            value={salt}
            onInput={(e) => setSalt(e.target.value)}
            placeholder="Your Razorpay key secret"
            details="Never share this secret. Used server-side to sign API calls."
            required
          />
          <div>
            <label htmlFor="razorpay-environment" style={{ display: "block", marginBottom: "8px", fontWeight: 600 }}>
              Mode
            </label>
            <select
              id="razorpay-environment"
              name="environment"
              value={environment}
              onChange={(e) => setEnvironment(e.target.value)}
              style={{ width: "100%", padding: "12px", border: "1px solid #d1d5db", borderRadius: "8px", background: "white", fontSize: "14px" }}
            >
              <option value="test">Test</option>
              <option value="production">Production</option>
            </select>
            <p style={{ margin: "6px 0 0", fontSize: "12px", color: "#6B7280" }}>Use Test for rzp_test_ keys and Production for rzp_live_ keys.</p>
          </div>
          <s-text-field
            label="Webhook secret (optional)"
            name="webhookSecret"
            value={webhookSecret}
            onInput={(e) => setWebhookSecret(e.target.value)}
            placeholder="Webhook signing secret"
            details="Razorpay Dashboard → Webhooks → URL: /api/checkout/razorpay/webhook (events: payment.captured, order.paid). Paste the signing secret here."
          />
        </s-grid>

        <s-divider />

        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "8px" }}>
          <s-button type="submit" variant="primary" disabled={!canSave}>
            Save Razorpay settings
          </s-button>
        </div>
      </s-box>
    </Form>
  );
}

function GenericProcessorPlaceholder({ processor }) {
  return (
    <s-box padding="base" borderWidth="base" borderRadius="base" style={{ borderLeft: `4px solid ${processor.brandColor}` }}>
      <s-paragraph>Integration for {processor.name} is coming soon. Select Easebuzz or Razorpay to connect now.</s-paragraph>
    </s-box>
  );
}

export default function PaymentProcessorsPage() {
  const shopify = useAppBridge();
  const {
    integrations,
    easebuzz: easebuzzInitial,
    razorpay: razorpayInitial,
    primaryProcessorId: initialPrimary,
  } = useLoaderData();
  const actionData = useActionData();
  const primaryFetcher = useFetcher();

  const defaultProcessorId =
    initialPrimary ||
    (razorpayInitial.enabled ? "razorpay" : easebuzzInitial.enabled ? "easebuzz" : "razorpay");

  const [selectedProcessorId, setSelectedProcessorId] = useState(defaultProcessorId);
  const [primaryProcessorId, setPrimaryProcessorId] = useState(initialPrimary ?? "");

  const selectedProcessor = useMemo(
    () => PAYMENT_PROCESSORS.find((processor) => processor.id === selectedProcessorId),
    [selectedProcessorId],
  );

  const processorStatuses = useMemo(() => {
    const statuses = {};
    for (const processor of PAYMENT_PROCESSORS) {
      statuses[processor.id] = resolveProcessorStatus(integrations[processor.id], {
        processorId: processor.id,
        primaryProcessorId,
      });
    }
    return statuses;
  }, [integrations, primaryProcessorId]);

  const summary = useMemo(() => {
    const configuredProcessors = PAYMENT_PROCESSORS.filter((processor) =>
      isProcessorConfigured(integrations[processor.id]),
    );
    const activeProcessors = PAYMENT_PROCESSORS.filter(
      (processor) => processorStatuses[processor.id].kind === "active" || processorStatuses[processor.id].kind === "active_primary",
    );
    const inactiveConfiguredProcessors = PAYMENT_PROCESSORS.filter(
      (processor) => processorStatuses[processor.id].kind === "configured_inactive",
    );
    const notConfiguredProcessors = PAYMENT_PROCESSORS.filter(
      (processor) =>
        processorStatuses[processor.id].kind === "not_configured" ||
        processorStatuses[processor.id].kind === "coming_soon",
    );

    return {
      configuredProcessors,
      activeProcessors,
      inactiveConfiguredProcessors,
      notConfiguredProcessors,
    };
  }, [integrations, processorStatuses]);

  useEffect(() => {
    if (actionData?.success && actionData.processor === "easebuzz") {
      shopify.toast.show("Easebuzz settings saved");
    }
    if (actionData?.success && actionData.processor === "razorpay") {
      shopify.toast.show("Razorpay settings saved");
    }
    if (actionData?.success && actionData.primaryProcessorId) {
      setPrimaryProcessorId(actionData.primaryProcessorId);
      shopify.toast.show("Primary processor updated");
    }
    if (actionData?.error) {
      shopify.toast.show(actionData.error, { isError: true });
    }
  }, [actionData, shopify]);

  useEffect(() => {
    setPrimaryProcessorId(initialPrimary ?? "");
  }, [initialPrimary]);

  const handleSetPrimary = useCallback(
    (processorId) => {
      setPrimaryProcessorId(processorId);
      setSelectedProcessorId(processorId);
      primaryFetcher.submit({ intent: "set-primary", processorId }, { method: "post" });
    },
    [primaryFetcher],
  );

  const primaryProcessor = PAYMENT_PROCESSORS.find((processor) => processor.id === primaryProcessorId);

  return (
    <s-page title="Payment processors">
      {selectedProcessor && selectedProcessorId === "easebuzz" && (
        <s-section heading="Easebuzz integration">
          <IntegrationStatusBanner status={processorStatuses.easebuzz} processorName="Easebuzz" />
          {actionData?.success && actionData.processor === "easebuzz" && (
            <s-banner tone="success" heading="Saved">
              Easebuzz settings saved for this store.
            </s-banner>
          )}
          {actionData?.error && (
            <s-banner tone="critical" heading="Could not save">
              {actionData.error}
            </s-banner>
          )}
          <div style={{ marginTop: "12px" }}>
            <EasebuzzIntegrationForm initial={easebuzzInitial} brandColor={selectedProcessor.brandColor} />
          </div>
        </s-section>
      )}

      {selectedProcessor && selectedProcessorId === "razorpay" && (
        <s-section heading="Razorpay integration">
          <IntegrationStatusBanner status={processorStatuses.razorpay} processorName="Razorpay" />
          {actionData?.success && actionData.processor === "razorpay" && (
            <s-banner tone="success" heading="Saved">
              Razorpay settings saved for this store.
            </s-banner>
          )}
          {actionData?.error && (
            <s-banner tone="critical" heading="Could not save">
              {actionData.error}
            </s-banner>
          )}
          <div style={{ marginTop: "12px" }}>
            <RazorpayIntegrationForm initial={razorpayInitial} brandColor={selectedProcessor.brandColor} />
          </div>
        </s-section>
      )}

      {selectedProcessor && !["easebuzz", "razorpay"].includes(selectedProcessorId) && (
        <s-section heading={`${selectedProcessor.name} integration`}>
          <GenericProcessorPlaceholder processor={selectedProcessor} />
        </s-section>
      )}

      <s-section slot="aside" heading="Status guide">
        <s-unordered-list>
          <s-list-item><strong>Active</strong> — enabled and used at checkout (primary).</s-list-item>
          <s-list-item><strong>Configured · Inactive</strong> — credentials saved but turned off.</s-list-item>
          <s-list-item><strong>Not configured</strong> — no API credentials saved yet.</s-list-item>
          <s-list-item><strong>Coming soon</strong> — integration not available yet.</s-list-item>
        </s-unordered-list>
      </s-section>

      <s-section heading="Available processors">
        <s-box padding="base" borderWidth="base" borderRadius="base" style={{ marginBottom: "20px" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "20px" }}>
            <div>
              <p style={{ margin: "0 0 4px", fontSize: "13px", color: "#6B7280", fontWeight: 600 }}>Active at checkout</p>
              <p style={{ margin: 0, fontSize: "18px", fontWeight: 700, color: "#111827" }}>
                {primaryProcessor ? primaryProcessor.name : "None"}
              </p>
            </div>
            <div>
              <p style={{ margin: "0 0 4px", fontSize: "13px", color: "#6B7280", fontWeight: 600 }}>Credentials saved</p>
              <p style={{ margin: 0, fontSize: "18px", fontWeight: 700, color: "#111827" }}>
                {summary.configuredProcessors.length}
              </p>
              {summary.configuredProcessors.length > 0 ? (
                <p style={{ margin: "4px 0 0", fontSize: "12px", color: "#6B7280" }}>
                  {summary.configuredProcessors.map((processor) => processor.name).join(", ")}
                </p>
              ) : null}
            </div>
            <div>
              <p style={{ margin: "0 0 4px", fontSize: "13px", color: "#6B7280", fontWeight: 600 }}>Inactive (saved)</p>
              <p style={{ margin: 0, fontSize: "18px", fontWeight: 700, color: "#111827" }}>
                {summary.inactiveConfiguredProcessors.length}
              </p>
              {summary.inactiveConfiguredProcessors.length > 0 ? (
                <p style={{ margin: "4px 0 0", fontSize: "12px", color: "#B45309" }}>
                  {summary.inactiveConfiguredProcessors.map((processor) => processor.name).join(", ")}
                </p>
              ) : null}
            </div>
            <div>
              <p style={{ margin: "0 0 4px", fontSize: "13px", color: "#6B7280", fontWeight: 600 }}>Not configured</p>
              <p style={{ margin: 0, fontSize: "18px", fontWeight: 700, color: "#111827" }}>
                {summary.notConfiguredProcessors.length}
              </p>
            </div>
          </div>
        </s-box>

        <s-grid gap="base" columns="2">
          {PAYMENT_PROCESSORS.map((processor) => (
            <ProcessorCard
              key={processor.id}
              processor={processor}
              selected={selectedProcessorId === processor.id}
              status={processorStatuses[processor.id]}
              onSelect={setSelectedProcessorId}
              onSetPrimary={handleSetPrimary}
            />
          ))}
        </s-grid>
      </s-section>
    </s-page>
  );
}
