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
  getPartialCodSettingsForShop,
  upsertPartialCodSettingsForShop,
} from "../services/partial-cod-settings.server";

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const settings = await getPartialCodSettingsForShop(session.shop);

  return {
    shop: session.shop,
    enabled: settings?.enabled ?? false,
    chargeType: settings?.chargeType ?? "fixed",
    chargeValueMinor: settings?.chargeValueMinor ?? 0,
    chargePercent: settings?.chargePercent ?? 0,
  };
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();

  const enabled = formData.get("enabled") === "true";
  const chargeType = String(formData.get("chargeType") || "fixed").trim().toLowerCase();
  const chargeAmountRupees = parseFloat(String(formData.get("chargeAmountRupees") || "0"));
  const chargePercent = parseFloat(String(formData.get("chargePercent") || "0"));

  const errors = [];

  if (enabled) {
    if (chargeType === "percent") {
      if (Number.isNaN(chargePercent) || chargePercent <= 0 || chargePercent > 100) {
        errors.push({ message: "Enter a valid percentage between 1 and 100." });
      }
    } else if (Number.isNaN(chargeAmountRupees) || chargeAmountRupees <= 0) {
      errors.push({ message: "Enter a valid fixed upfront amount greater than zero." });
    }
  }

  if (errors.length > 0) {
    return { errors };
  }

  try {
    await upsertPartialCodSettingsForShop({
      shop: session.shop,
      enabled,
      chargeType: chargeType === "percent" ? "percent" : "fixed",
      chargeValueMinor:
        chargeType === "percent" ? 0 : Math.round(Math.max(0, chargeAmountRupees) * 100),
      chargePercent: chargeType === "percent" ? chargePercent : 0,
    });

    return { success: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { errors: [{ message }] };
  }
};

function formStateFromLoader(loaderData) {
  return {
    enabled: Boolean(loaderData.enabled),
    chargeType: loaderData.chargeType === "percent" ? "percent" : "fixed",
    chargeAmountRupees:
      loaderData.chargeValueMinor > 0 ? String(loaderData.chargeValueMinor / 100) : "",
    chargePercent: loaderData.chargePercent > 0 ? String(loaderData.chargePercent) : "",
  };
}

export default function PartialCodSettingsPage() {
  const loaderData = useLoaderData();
  const actionData = useActionData();
  const navigation = useNavigation();
  const revalidator = useRevalidator();
  const submit = useSubmit();
  const isLoading = navigation.state === "submitting";

  const initial = formStateFromLoader(loaderData);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [chargeType, setChargeType] = useState(initial.chargeType);
  const [chargeAmountRupees, setChargeAmountRupees] = useState(initial.chargeAmountRupees);
  const [chargePercent, setChargePercent] = useState(initial.chargePercent);

  useEffect(() => {
    if (actionData?.success) {
      revalidator.revalidate();
    }
  }, [actionData?.success, revalidator]);

  const errorBanner =
    actionData?.errors && Array.isArray(actionData.errors) && actionData.errors.length > 0 ? (
      <s-banner tone="critical" heading="Could not save partial COD settings.">
        <ul>
          {actionData.errors.map((error, index) => (
            <li key={`${index}`}>{error.message}</li>
          ))}
        </ul>
      </s-banner>
    ) : null;

  const successBanner = actionData?.success ? (
    <s-banner tone="success" heading="Partial COD settings saved.">
      Changes apply to the Acme checkout modal for this store.
    </s-banner>
  ) : null;

  const handleSubmit = (event) => {
    event.preventDefault();
    submit(
      {
        enabled: enabled ? "true" : "false",
        chargeType,
        chargeAmountRupees,
        chargePercent,
      },
      { method: "post" },
    );
  };

  const handleReset = () => {
    const next = formStateFromLoader(loaderData);
    setEnabled(next.enabled);
    setChargeType(next.chargeType);
    setChargeAmountRupees(next.chargeAmountRupees);
    setChargePercent(next.chargePercent);
  };

  return (
    <form data-save-bar onSubmit={handleSubmit} onReset={handleReset}>
      <s-page title="Partial COD">
      <s-section heading="Partial COD (checkout modal)">
        <s-paragraph>
          Customers pay part of the order online via Easebuzz (all payment methods) and pay the rest
          on delivery. Orders are created in Shopify as partially paid.
        </s-paragraph>

        {errorBanner}
        {successBanner}

          <s-grid gap="base">
            <label style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                disabled={isLoading}
              />
              <span>Enable Partial COD in checkout</span>
            </label>

            {enabled ? (
              <>
                <div>
                  <p style={{ margin: "0 0 8px", fontWeight: 600, fontSize: "13px" }}>
                    Upfront charge type
                  </p>
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      marginBottom: "6px",
                      cursor: isLoading ? "not-allowed" : "pointer",
                    }}
                  >
                    <input
                      type="radio"
                      name="chargeTypeUi"
                      value="fixed"
                      checked={chargeType === "fixed"}
                      onChange={() => setChargeType("fixed")}
                      disabled={isLoading}
                    />
                    <span>Fixed amount (₹)</span>
                  </label>
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      cursor: isLoading ? "not-allowed" : "pointer",
                    }}
                  >
                    <input
                      type="radio"
                      name="chargeTypeUi"
                      value="percent"
                      checked={chargeType === "percent"}
                      onChange={() => setChargeType("percent")}
                      disabled={isLoading}
                    />
                    <span>Percentage of cart total (%)</span>
                  </label>
                </div>

                {chargeType === "fixed" ? (
                  <s-number-field
                    name="chargeAmountRupees"
                    label="Fixed upfront amount (₹)"
                    value={chargeAmountRupees}
                    onInput={(e) => setChargeAmountRupees(e.target.value)}
                    disabled={isLoading}
                    min="1"
                    step="1"
                    required
                    details="Collected online now; remainder is due on delivery."
                  />
                ) : (
                  <s-number-field
                    name="chargePercent"
                    label="Percentage of total (%)"
                    value={chargePercent}
                    onInput={(e) => setChargePercent(e.target.value)}
                    disabled={isLoading}
                    min="1"
                    max="100"
                    step="1"
                    required
                    details="Share of cart total paid online via Easebuzz."
                  />
                )}
              </>
            ) : null}

            <div style={{ marginTop: "8px", display: "flex", flexWrap: "wrap", gap: "12px", alignItems: "center" }}>
              <button
                type="submit"
                disabled={isLoading}
                style={{
                  padding: "10px 20px",
                  fontSize: "14px",
                  fontWeight: 600,
                  color: "#fff",
                  background: isLoading ? "#8c9196" : "#008060",
                  border: "none",
                  borderRadius: "8px",
                  cursor: isLoading ? "wait" : "pointer",
                }}
              >
                {isLoading ? "Saving…" : "Save settings"}
              </button>
              <button
                type="reset"
                disabled={isLoading}
                style={{
                  padding: "10px 20px",
                  fontSize: "14px",
                  fontWeight: 600,
                  color: "#202223",
                  background: "#fff",
                  border: "1px solid #c9cccf",
                  borderRadius: "8px",
                  cursor: isLoading ? "not-allowed" : "pointer",
                }}
              >
                Discard changes
              </button>
            </div>
          </s-grid>

        {loaderData.enabled ? (
          <s-banner tone="info" heading="Partial COD is enabled">
            The Partial COD card is visible in the checkout payment sheet for this store.
          </s-banner>
        ) : null}
      </s-section>
    </s-page>
    </form>
  );
}
