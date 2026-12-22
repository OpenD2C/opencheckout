import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import { useActionData, useLoaderData, useNavigation, useSubmit } from "react-router";
import { useState } from "react";
import {
  getCodHideRulesForShop,
  resolveHideProductVariantIds,
  upsertCodHideRulesForShop,
} from "../services/cod-hide-rules.server";

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const rules = await getCodHideRulesForShop(session.shop);

  return {
    shop: session.shop,
    rules,
  };
};

export const action = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const formData = await request.formData();

  const cartTotalAboveEnabled = formData.get("cartTotalAboveEnabled") === "true";
  const cartTotalBelowEnabled = formData.get("cartTotalBelowEnabled") === "true";
  const pincodeListEnabled = formData.get("pincodeListEnabled") === "true";
  const addressLengthBelowEnabled = formData.get("addressLengthBelowEnabled") === "true";
  const hideProductsEnabled = formData.get("hideProductsEnabled") === "true";
  const fullCodEnabled = formData.get("fullCodEnabled") === "true";

  const cartTotalAboveRupees = parseFloat(String(formData.get("cartTotalAboveRupees") || "0"));
  const cartTotalBelowRupees = parseFloat(String(formData.get("cartTotalBelowRupees") || "0"));
  const addressLengthBelowMin = parseInt(String(formData.get("addressLengthBelowMin") || "0"), 10);
  const pincodeList = String(formData.get("pincodeList") || "").trim();

  let hideProducts = [];
  try {
    const parsed = JSON.parse(String(formData.get("hideProductsJson") || "[]"));
    if (Array.isArray(parsed)) {
      hideProducts = parsed
        .filter((p) => p && typeof p === "object" && "id" in p)
        .map((p) => ({
          id: String(p.id),
          title: String(p.title || ""),
        }));
    }
  } catch {
    hideProducts = [];
  }

  const errors = [];

  if (cartTotalAboveEnabled && (Number.isNaN(cartTotalAboveRupees) || cartTotalAboveRupees <= 0)) {
    errors.push({ message: "Enter a valid amount for cart total above." });
  }
  if (cartTotalBelowEnabled && (Number.isNaN(cartTotalBelowRupees) || cartTotalBelowRupees <= 0)) {
    errors.push({ message: "Enter a valid amount for cart total below." });
  }
  if (addressLengthBelowEnabled && (Number.isNaN(addressLengthBelowMin) || addressLengthBelowMin <= 0)) {
    errors.push({ message: "Enter a valid minimum address length." });
  }
  if (pincodeListEnabled && !pincodeList.trim()) {
    errors.push({ message: "Enter at least one pincode when the pincode rule is enabled." });
  }
  if (hideProductsEnabled && hideProducts.length === 0) {
    errors.push({ message: "Select at least one product when the product rule is enabled." });
  }

  if (errors.length > 0) {
    return { errors };
  }

  let hideProductVariantIds = [];
  if (hideProductsEnabled && hideProducts.length > 0) {
    try {
      hideProductVariantIds = await resolveHideProductVariantIds(admin, hideProducts);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { errors: [{ message: `Could not load product variants: ${message}` }] };
    }
  }

  try {
    await upsertCodHideRulesForShop({
      shop: session.shop,
      fullCodEnabled,
      cartTotalAboveEnabled,
      cartTotalAboveMinor: Math.round(Math.max(0, cartTotalAboveRupees) * 100),
      cartTotalBelowEnabled,
      cartTotalBelowMinor: Math.round(Math.max(0, cartTotalBelowRupees) * 100),
      pincodeListEnabled,
      pincodeList,
      addressLengthBelowEnabled,
      addressLengthBelowMin: Math.max(0, addressLengthBelowMin),
      hideProductsEnabled,
      hideProducts,
      hideProductVariantIds,
    });
    return { success: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { errors: [{ message }] };
  }
};

function RuleToggle({ enabled, onChange, disabled, label, description, children }) {
  return (
    <div
      style={{
        border: "1px solid #e5e7eb",
        borderRadius: "12px",
        padding: "14px",
        background: "#fff",
      }}
    >
      <label style={{ display: "flex", alignItems: "flex-start", gap: "10px", cursor: disabled ? "not-allowed" : "pointer" }}>
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => onChange(e.target.checked)}
          disabled={disabled}
          style={{ marginTop: "3px" }}
        />
        <span style={{ flex: 1 }}>
          <span style={{ display: "block", fontWeight: 600, fontSize: "14px", color: "#111827" }}>{label}</span>
          {description ? (
            <span style={{ display: "block", marginTop: "4px", fontSize: "12px", color: "#6b7280", lineHeight: 1.4 }}>
              {description}
            </span>
          ) : null}
        </span>
      </label>
      {enabled && children ? <div style={{ marginTop: "12px", paddingLeft: "26px" }}>{children}</div> : null}
    </div>
  );
}

export default function CodHideRulesPage() {
  const { rules: initial } = useLoaderData();
  const actionData = useActionData();
  const navigation = useNavigation();
  const submit = useSubmit();
  const shopify = useAppBridge();
  const isLoading = navigation.state === "submitting";

  const [fullCodEnabled, setFullCodEnabled] = useState(initial.fullCodEnabled !== false);
  const [cartTotalAboveEnabled, setCartTotalAboveEnabled] = useState(initial.cartTotalAboveEnabled);
  const [cartTotalAboveRupees, setCartTotalAboveRupees] = useState(
    initial.cartTotalAboveMinor > 0 ? String(initial.cartTotalAboveMinor / 100) : "",
  );
  const [cartTotalBelowEnabled, setCartTotalBelowEnabled] = useState(initial.cartTotalBelowEnabled);
  const [cartTotalBelowRupees, setCartTotalBelowRupees] = useState(
    initial.cartTotalBelowMinor > 0 ? String(initial.cartTotalBelowMinor / 100) : "",
  );
  const [pincodeListEnabled, setPincodeListEnabled] = useState(initial.pincodeListEnabled);
  const [pincodeList, setPincodeList] = useState(initial.pincodeList || "");
  const [addressLengthBelowEnabled, setAddressLengthBelowEnabled] = useState(
    initial.addressLengthBelowEnabled,
  );
  const [addressLengthBelowMin, setAddressLengthBelowMin] = useState(
    initial.addressLengthBelowMin > 0 ? String(initial.addressLengthBelowMin) : "",
  );
  const [hideProductsEnabled, setHideProductsEnabled] = useState(initial.hideProductsEnabled);
  const [hideProducts, setHideProducts] = useState(initial.hideProducts || []);

  const openProductPicker = async () => {
    try {
      const selection = await shopify.resourcePicker({
        type: "product",
        multiple: true,
        selectionIds: hideProducts.map((p) => ({ id: p.id })),
      });
      if (!selection || !Array.isArray(selection)) return;
      const next = selection.map((item) => ({
        id: String(item.id),
        title: String(item.title || "Product"),
      }));
      setHideProducts(next);
    } catch {
      // picker dismissed
    }
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    submit(
      {
        fullCodEnabled: fullCodEnabled ? "true" : "false",
        cartTotalAboveEnabled: cartTotalAboveEnabled ? "true" : "false",
        cartTotalAboveRupees,
        cartTotalBelowEnabled: cartTotalBelowEnabled ? "true" : "false",
        cartTotalBelowRupees,
        pincodeListEnabled: pincodeListEnabled ? "true" : "false",
        pincodeList,
        addressLengthBelowEnabled: addressLengthBelowEnabled ? "true" : "false",
        addressLengthBelowMin,
        hideProductsEnabled: hideProductsEnabled ? "true" : "false",
        hideProductsJson: JSON.stringify(hideProducts),
      },
      { method: "post" },
    );
  };

  return (
    <s-page title="COD hide rules">
      <s-section heading="Cash on Delivery (COD)">
        <s-paragraph>
          Turn off COD to hide it completely in the Acme checkout modal. Conditional hide rules below
          only apply when COD is enabled. Partial COD is configured separately.
        </s-paragraph>

        {actionData?.errors?.length ? (
          <s-banner tone="critical" heading="Could not save COD rules.">
            <ul>
              {actionData.errors.map((error, index) => (
                <li key={index}>{error.message}</li>
              ))}
            </ul>
          </s-banner>
        ) : null}

        {actionData?.success ? (
          <s-banner tone="success" heading="COD settings saved.">
            Changes apply on the next checkout modal open.
          </s-banner>
        ) : null}

        <form onSubmit={handleSubmit}>
          <div style={{ display: "flex", flexDirection: "column", gap: "12px", maxWidth: "640px" }}>
            <RuleToggle
              enabled={fullCodEnabled}
              onChange={setFullCodEnabled}
              disabled={isLoading}
              label="Enable Cash on Delivery (COD)"
              description="When off, the COD payment option is hidden for all customers."
            />

            <s-divider />

            <s-paragraph>
              Optional rules — when COD is enabled, hide it if <strong>any</strong> rule matches:
            </s-paragraph>

            <RuleToggle
              enabled={cartTotalAboveEnabled}
              onChange={setCartTotalAboveEnabled}
              disabled={isLoading || !fullCodEnabled}
              label="Hide COD when cart total is above"
              description="Uses order total before COD fee (₹)."
            >
              <s-number-field
                label="Amount (₹)"
                value={cartTotalAboveRupees}
                onInput={(e) => setCartTotalAboveRupees(e.target.value)}
                disabled={isLoading}
                min="1"
                step="1"
                required
              />
            </RuleToggle>

            <RuleToggle
              enabled={cartTotalBelowEnabled}
              onChange={setCartTotalBelowEnabled}
              disabled={isLoading || !fullCodEnabled}
              label="Hide COD when cart total is below"
              description="Uses order total before COD fee (₹)."
            >
              <s-number-field
                label="Amount (₹)"
                value={cartTotalBelowRupees}
                onInput={(e) => setCartTotalBelowRupees(e.target.value)}
                disabled={isLoading}
                min="1"
                step="1"
                required
              />
            </RuleToggle>

            <RuleToggle
              enabled={pincodeListEnabled}
              onChange={setPincodeListEnabled}
              disabled={isLoading || !fullCodEnabled}
              label="Hide COD for pincode list"
              description="Matches the selected delivery address pincode (6 digits)."
            >
              <label style={{ display: "block" }}>
                <span style={{ display: "block", marginBottom: "6px", fontSize: "13px", fontWeight: 600 }}>
                  Pincodes (comma or newline separated)
                </span>
                <textarea
                  value={pincodeList}
                  onChange={(e) => setPincodeList(e.target.value)}
                  disabled={isLoading}
                  rows={4}
                  placeholder="110001, 400001"
                  style={{
                    width: "100%",
                    padding: "10px",
                    borderRadius: "8px",
                    border: "1px solid #d1d5db",
                    fontSize: "13px",
                    fontFamily: "inherit",
                    resize: "vertical",
                  }}
                />
              </label>
            </RuleToggle>

            <RuleToggle
              enabled={addressLengthBelowEnabled}
              onChange={setAddressLengthBelowEnabled}
              disabled={isLoading || !fullCodEnabled}
              label="Hide COD when address is shorter than"
              description="Counts house, landmark, locality, and city (spaces excluded)."
            >
              <s-number-field
                label="Minimum characters"
                value={addressLengthBelowMin}
                onInput={(e) => setAddressLengthBelowMin(e.target.value)}
                disabled={isLoading}
                min="1"
                step="1"
                required
              />
            </RuleToggle>

            <RuleToggle
              enabled={hideProductsEnabled}
              onChange={setHideProductsEnabled}
              disabled={isLoading || !fullCodEnabled}
              label="Hide COD when cart contains product"
              description="Any variant of the selected products triggers this rule."
            >
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={openProductPicker}
                  style={{
                    alignSelf: "flex-start",
                    padding: "8px 14px",
                    fontSize: "13px",
                    fontWeight: 600,
                    borderRadius: "8px",
                    border: "1px solid #c9cccf",
                    background: "#fff",
                    cursor: isLoading ? "not-allowed" : "pointer",
                  }}
                >
                  Select products
                </button>
                {hideProducts.length > 0 ? (
                  <ul style={{ margin: 0, paddingLeft: "18px", fontSize: "13px", color: "#374151" }}>
                    {hideProducts.map((product) => (
                      <li key={product.id}>{product.title || product.id}</li>
                    ))}
                  </ul>
                ) : (
                  <p style={{ margin: 0, fontSize: "12px", color: "#6b7280" }}>No products selected.</p>
                )}
              </div>
            </RuleToggle>

            <button
              type="submit"
              disabled={isLoading}
              style={{
                marginTop: "8px",
                alignSelf: "flex-start",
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
              {isLoading ? "Saving…" : "Save COD rules"}
            </button>
          </div>
        </form>
      </s-section>
    </s-page>
  );
}
