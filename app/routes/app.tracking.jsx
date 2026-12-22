import { authenticate } from "../shopify.server";
import {
  useActionData,
  useLoaderData,
  useNavigation,
  useRevalidator,
  useSubmit,
} from "react-router";
import { useEffect, useState } from "react";
import {
  getTrackingSettings,
  isMetaActive,
  isValidMetaPixelId,
  listRecentMetaEvents,
  saveTrackingSettings,
  sendMetaTestEvent,
} from "../services/meta-tracking.server";
import { getClientIpFromRequest } from "../services/device-from-request.server";
import { META_CHECKOUT_EVENTS } from "../utils/meta-tracking-events.js";

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const settings = await getTrackingSettings(session.shop);
  const recent = await listRecentMetaEvents(session.shop, 30);
  const token = String(settings.metaAccessToken || "");

  return {
    shop: session.shop,
    metaEnabled: Boolean(settings.metaEnabled),
    metaPixelId: String(settings.metaPixelId || ""),
    metaTestEventCode: String(settings.metaTestEventCode || ""),
    metaBrowserEvents: Boolean(settings.metaBrowserEvents),
    orderAttribution: Boolean(settings.orderAttribution),
    events: Object.fromEntries(
      META_CHECKOUT_EVENTS.map((event) => [event.setting, Boolean(settings[event.setting])]),
    ),
    hasAccessToken: token.length > 0,
    accessTokenHint: token ? `ending in ${token.slice(-4)}` : "",
    active: isMetaActive(settings),
    recentEvents: recent.map((row) => ({
      ...row,
      createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    })),
  };
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = String(formData.get("intent") || "save");

  if (intent === "test") {
    const result = await sendMetaTestEvent(session.shop, {
      clientIp: getClientIpFromRequest(request),
      userAgent: request.headers.get("user-agent") || "",
    });
    return { intent: "test", ok: result.ok, message: result.message };
  }

  const metaEnabled = formData.get("metaEnabled") === "true";
  const metaPixelId = String(formData.get("metaPixelId") || "").replace(/\D/g, "");
  const metaAccessToken = String(formData.get("metaAccessToken") || "").trim();
  const clearAccessToken = formData.get("clearAccessToken") === "true";
  const events = {};
  for (const event of META_CHECKOUT_EVENTS) {
    events[event.setting] = formData.get(event.setting) === "true";
  }

  const current = await getTrackingSettings(session.shop);
  const willHaveToken = clearAccessToken ? Boolean(metaAccessToken) : Boolean(metaAccessToken || current.metaAccessToken);
  const errors = [];
  if (metaPixelId && !isValidMetaPixelId(metaPixelId)) {
    errors.push({ message: "Pixel ID should be the 15–16 digit number from Meta Events Manager." });
  }
  if (metaEnabled && !isValidMetaPixelId(metaPixelId)) {
    errors.push({ message: "Add your Pixel ID before switching Meta tracking on." });
  }
  if (metaEnabled && !willHaveToken) {
    errors.push({ message: "Add the Conversions API access token before switching Meta tracking on." });
  }
  if (errors.length > 0) return { intent: "save", errors };

  try {
    await saveTrackingSettings(session.shop, {
      metaEnabled,
      metaPixelId,
      metaAccessToken: clearAccessToken ? metaAccessToken : metaAccessToken || undefined,
      clearAccessToken: clearAccessToken && !metaAccessToken,
      metaTestEventCode: String(formData.get("metaTestEventCode") || ""),
      metaBrowserEvents: formData.get("metaBrowserEvents") === "true",
      orderAttribution: formData.get("orderAttribution") === "true",
      events,
    });
    return { intent: "save", success: true };
  } catch (error) {
    return { intent: "save", errors: [{ message: error instanceof Error ? error.message : String(error) }] };
  }
};

function formStateFromLoader(data) {
  return {
    metaEnabled: Boolean(data.metaEnabled),
    metaPixelId: String(data.metaPixelId || ""),
    metaAccessToken: "",
    clearAccessToken: false,
    metaTestEventCode: String(data.metaTestEventCode || ""),
    metaBrowserEvents: Boolean(data.metaBrowserEvents),
    orderAttribution: Boolean(data.orderAttribution),
    events: { ...data.events },
  };
}

const IST_FORMAT = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

function shortMetaReply(row) {
  if (row.status === "pending") return "Sending…";
  const text = String(row.response || "");
  try {
    const parsed = JSON.parse(text);
    if (parsed?.events_received != null) return `Received (${parsed.events_received})`;
    if (parsed?.error) return String(parsed.error.error_user_msg || parsed.error.message || "Error").slice(0, 120);
  } catch {
    // not JSON
  }
  return text.slice(0, 120) || (row.status === "sent" ? "Received" : row.status);
}

const checkboxRowStyle = { display: "flex", alignItems: "flex-start", gap: "8px", cursor: "pointer" };
const hintStyle = { display: "block", color: "#616161", fontSize: "12px", marginTop: "2px" };

export default function TrackingPage() {
  const loaderData = useLoaderData();
  const actionData = useActionData();
  const navigation = useNavigation();
  const revalidator = useRevalidator();
  const submit = useSubmit();
  const busy = navigation.state === "submitting";

  const [form, setForm] = useState(() => formStateFromLoader(loaderData));
  const update = (patch) => setForm((prev) => ({ ...prev, ...patch }));

  useEffect(() => {
    if (actionData?.success || actionData?.intent === "test") revalidator.revalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionData]);

  useEffect(() => {
    if (actionData?.success) setForm(formStateFromLoader(loaderData));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaderData]);

  const handleSubmit = (event) => {
    event.preventDefault();
    const payload = {
      intent: "save",
      metaEnabled: form.metaEnabled ? "true" : "false",
      metaPixelId: form.metaPixelId,
      metaAccessToken: form.metaAccessToken,
      clearAccessToken: form.clearAccessToken ? "true" : "false",
      metaTestEventCode: form.metaTestEventCode,
      metaBrowserEvents: form.metaBrowserEvents ? "true" : "false",
      orderAttribution: form.orderAttribution ? "true" : "false",
    };
    for (const item of META_CHECKOUT_EVENTS) {
      payload[item.setting] = form.events[item.setting] ? "true" : "false";
    }
    submit(payload, { method: "post" });
  };

  const handleReset = () => setForm(formStateFromLoader(loaderData));

  const sendTestEvent = () => submit({ intent: "test" }, { method: "post" });

  const saveErrors =
    actionData?.intent === "save" && Array.isArray(actionData.errors) && actionData.errors.length > 0 ? (
      <s-banner tone="critical" heading="Could not save tracking settings.">
        <ul>
          {actionData.errors.map((error, index) => (
            <li key={`${index}`}>{error.message}</li>
          ))}
        </ul>
      </s-banner>
    ) : null;

  const saveSuccess =
    actionData?.intent === "save" && actionData?.success ? (
      <s-banner tone="success" heading="Tracking settings saved.">
        Changes apply to new checkouts right away.
      </s-banner>
    ) : null;

  const testResult =
    actionData?.intent === "test" ? (
      <s-banner
        tone={actionData.ok ? "success" : "critical"}
        heading={actionData.ok ? "Test event sent to Meta." : "Meta rejected the test event."}
      >
        {actionData.message}
        {actionData.ok
          ? " Check Events Manager → your pixel → Test events (when a test event code is saved) or Overview for a custom event named AcmeTest."
          : ""}
      </s-banner>
    ) : null;

  return (
    <form data-save-bar onSubmit={handleSubmit} onReset={handleReset}>
      <s-page heading="Tracking">
        <s-section heading="Meta pixel and Conversions API">
          <s-paragraph>
            Sends checkout steps to Meta Ads from this checkout: from the shopper&apos;s browser on your
            store page and from our server (Conversions API), with the same event ID so Meta counts each
            one once. Purchase goes out from the server when the Shopify order is created, so it counts
            even if the shopper pays through a redirect or closes the tab. Page views, product views and
            add-to-cart keep coming from Shopify&apos;s Facebook &amp; Instagram app.
          </s-paragraph>

          {saveErrors}
          {saveSuccess}
          {testResult}
          {loaderData.active ? (
            <s-banner tone="success" heading="Meta tracking is on">
              Pixel {loaderData.metaPixelId}
              {loaderData.metaTestEventCode ? " · test event code is set (remove it when you're done testing)" : ""}
            </s-banner>
          ) : null}

          <s-grid gap="base">
            <label style={checkboxRowStyle}>
              <input
                type="checkbox"
                checked={form.metaEnabled}
                onChange={(e) => update({ metaEnabled: e.target.checked })}
                disabled={busy}
              />
              <span>Send checkout events to Meta</span>
            </label>

            <s-text-field
              label="Pixel ID"
              name="metaPixelId"
              value={form.metaPixelId}
              onInput={(e) => update({ metaPixelId: e.currentTarget.value })}
              placeholder="e.g. 2338699893356079"
              details="Events Manager → your dataset (pixel) → Settings. Use the same pixel as your Shopify Facebook & Instagram app."
              disabled={busy}
            />

            <s-password-field
              label="Conversions API access token"
              name="metaAccessToken"
              value={form.metaAccessToken}
              onInput={(e) => update({ metaAccessToken: e.currentTarget.value })}
              placeholder={
                loaderData.hasAccessToken
                  ? `Saved (${loaderData.accessTokenHint}). Leave blank to keep it.`
                  : "Paste the token from Events Manager"
              }
              details="Events Manager → Settings → Conversions API → Generate access token. Stored on our server only."
              disabled={busy}
            />

            {loaderData.hasAccessToken ? (
              <label style={checkboxRowStyle}>
                <input
                  type="checkbox"
                  checked={form.clearAccessToken}
                  onChange={(e) => update({ clearAccessToken: e.target.checked })}
                  disabled={busy}
                />
                <span>Remove the saved access token</span>
              </label>
            ) : null}

            <s-text-field
              label="Test event code (optional)"
              name="metaTestEventCode"
              value={form.metaTestEventCode}
              onInput={(e) => update({ metaTestEventCode: e.currentTarget.value })}
              placeholder="e.g. TEST12345"
              details="From Events Manager → Test events. While set, server events also appear there. Clear it after testing."
              disabled={busy}
            />

            <div>
              <p style={{ margin: "8px 0 6px", fontWeight: 600, fontSize: "13px" }}>Events to send</p>
              <s-grid gap="small">
                {META_CHECKOUT_EVENTS.map((item) => (
                  <label key={item.setting} style={checkboxRowStyle}>
                    <input
                      type="checkbox"
                      checked={Boolean(form.events[item.setting])}
                      onChange={(e) =>
                        update({ events: { ...form.events, [item.setting]: e.target.checked } })
                      }
                      disabled={busy}
                    />
                    <span>
                      {item.label}
                      <span style={hintStyle}>{item.hint}</span>
                    </span>
                  </label>
                ))}
              </s-grid>
            </div>

            <label style={checkboxRowStyle}>
              <input
                type="checkbox"
                checked={form.metaBrowserEvents}
                onChange={(e) => update({ metaBrowserEvents: e.target.checked })}
                disabled={busy}
              />
              <span>
                Also fire the browser pixel on the store page
                <span style={hintStyle}>
                  Uses the pixel already on your store. Same event ID as the server copy, so Meta merges them.
                </span>
              </span>
            </label>
          </s-grid>
        </s-section>

        <s-section heading="Ad click data on orders">
          <s-grid gap="base">
            <label style={checkboxRowStyle}>
              <input
                type="checkbox"
                checked={form.orderAttribution}
                onChange={(e) => update({ orderAttribution: e.target.checked })}
                disabled={busy}
              />
              <span>
                Save UTMs, fbclid and landing page on Shopify orders
                <span style={hintStyle}>
                  The store remembers the shopper&apos;s last ad click for 7 days. Orders get them as additional
                  details (utm_source, utm_campaign, fbclid, landing_page…) plus tags like utm:facebook and
                  ad-click:meta.
                </span>
              </span>
            </label>
          </s-grid>
        </s-section>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "12px", margin: "16px 0" }}>
          <button
            type="submit"
            disabled={busy}
            style={{
              padding: "10px 20px",
              fontSize: "14px",
              fontWeight: 600,
              color: "#fff",
              background: busy ? "#8c9196" : "#008060",
              border: "none",
              borderRadius: "8px",
              cursor: busy ? "wait" : "pointer",
            }}
          >
            {busy ? "Saving…" : "Save settings"}
          </button>
          <button
            type="button"
            onClick={sendTestEvent}
            disabled={busy || !loaderData.metaPixelId || !loaderData.hasAccessToken}
            style={{
              padding: "10px 20px",
              fontSize: "14px",
              fontWeight: 600,
              color: "#202223",
              background: "#fff",
              border: "1px solid #c9cccf",
              borderRadius: "8px",
              cursor: busy ? "wait" : "pointer",
            }}
          >
            Send test event
          </button>
        </div>

        <s-section heading="Recent events sent to Meta">
          {loaderData.recentEvents.length === 0 ? (
            <s-paragraph>No events yet.</s-paragraph>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid #e1e3e5" }}>
                    <th style={{ padding: "6px 8px" }}>Time (IST)</th>
                    <th style={{ padding: "6px 8px" }}>Event</th>
                    <th style={{ padding: "6px 8px" }}>Order / checkout</th>
                    <th style={{ padding: "6px 8px" }}>Value</th>
                    <th style={{ padding: "6px 8px" }}>Browser</th>
                    <th style={{ padding: "6px 8px" }}>Meta</th>
                  </tr>
                </thead>
                <tbody>
                  {loaderData.recentEvents.map((row) => (
                    <tr key={row.eventId} style={{ borderBottom: "1px solid #f1f2f3" }}>
                      <td style={{ padding: "6px 8px", whiteSpace: "nowrap" }}>
                        {IST_FORMAT.format(new Date(row.createdAt))}
                      </td>
                      <td style={{ padding: "6px 8px" }}>
                        {row.eventName}
                        {row.test ? " (test)" : ""}
                      </td>
                      <td style={{ padding: "6px 8px" }}>
                        {row.orderName || (row.checkoutSessionId ? `…${String(row.checkoutSessionId).slice(-6)}` : "—")}
                      </td>
                      <td style={{ padding: "6px 8px" }}>
                        {row.valueMinor != null ? `₹${(row.valueMinor / 100).toLocaleString("en-IN")}` : "—"}
                      </td>
                      <td style={{ padding: "6px 8px" }}>{row.browserFired ? "Yes" : "—"}</td>
                      <td
                        style={{
                          padding: "6px 8px",
                          color: row.status === "failed" ? "#b42318" : row.status === "sent" ? "#067647" : "#616161",
                        }}
                      >
                        {shortMetaReply(row)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </s-section>
      </s-page>
    </form>
  );
}
