import { useEffect, useState } from "react";
import {
  useActionData,
  useLoaderData,
  useNavigation,
  useRevalidator,
  useSubmit,
} from "react-router";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import {
  CHECKOUT_PAYMENT_METHOD_DEFINITIONS,
  CHECKOUT_PAYMENT_PROCESSORS,
  defaultCheckoutPaymentMethodPreferences,
  parseCheckoutPaymentMethodPreferences,
} from "../utils/checkout-payment-method-preferences.js";
import {
  getCheckoutPaymentMethodSettingsForShop,
  upsertCheckoutPaymentMethodSettingsForShop,
} from "../services/checkout-payment-method-settings.server.js";

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const methods = await getCheckoutPaymentMethodSettingsForShop(session.shop);
  return { shop: session.shop, methods };
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  const raw = String(formData.get("methodsJson") || "").trim();

  let methods;
  try {
    methods = parseCheckoutPaymentMethodPreferences(JSON.parse(raw || "{}"));
  } catch {
    return { errors: [{ message: "Invalid payment method settings." }] };
  }

  try {
    const saved = await upsertCheckoutPaymentMethodSettingsForShop({
      shop: session.shop,
      methods,
    });
    return { success: true, methods: saved };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { errors: [{ message }] };
  }
};

export default function CheckoutPaymentMethodsPage() {
  const loaderData = useLoaderData();
  const actionData = useActionData();
  const navigation = useNavigation();
  const revalidator = useRevalidator();
  const submit = useSubmit();
  const isLoading = navigation.state === "submitting";

  const [methods, setMethods] = useState(
    () => loaderData.methods || defaultCheckoutPaymentMethodPreferences(),
  );

  useEffect(() => {
    if (loaderData.methods) {
      setMethods(loaderData.methods);
    }
  }, [loaderData.methods]);

  useEffect(() => {
    if (actionData?.success) {
      if (actionData.methods) setMethods(actionData.methods);
      revalidator.revalidate();
    }
  }, [actionData?.success, actionData?.methods, revalidator]);

  const updateMethod = (id, patch) => {
    setMethods((prev) => {
      const current = prev[id] || defaultCheckoutPaymentMethodPreferences()[id];
      const next = { ...current, ...patch };
      if (patch.preference1 && patch.preference1 === next.preference2) {
        next.preference2 =
          CHECKOUT_PAYMENT_PROCESSORS.find((p) => p.id !== patch.preference1)?.id ??
          next.preference2;
      }
      if (patch.preference2 && patch.preference2 === next.preference1) {
        next.preference1 =
          CHECKOUT_PAYMENT_PROCESSORS.find((p) => p.id !== patch.preference2)?.id ??
          next.preference1;
      }
      return { ...prev, [id]: next };
    });
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    submit(
      { methodsJson: JSON.stringify(methods) },
      { method: "post" },
    );
  };

  const handleReset = () => {
    setMethods(loaderData.methods || defaultCheckoutPaymentMethodPreferences());
  };

  const errorBanner =
    actionData?.errors?.length > 0 ? (
      <s-banner tone="critical" heading="Could not save payment methods.">
        <ul>
          {actionData.errors.map((error, index) => (
            <li key={`${index}`}>{error.message}</li>
          ))}
        </ul>
      </s-banner>
    ) : null;

  const successBanner = actionData?.success ? (
    <s-banner tone="success" heading="Payment methods saved.">
      Checkout will use Preference 1 first, then Preference 2 as fallback. EMI defaults to
      Razorpay; other methods stay Easebuzz-first unless you change them.
    </s-banner>
  ) : null;

  return (
    <form data-save-bar onSubmit={handleSubmit} onReset={handleReset}>
      <s-page heading="Payment methods">
        <s-section heading="Payment options">
          <s-paragraph>
            These cards appear on Acme checkout. Enable a method, then set which processor
            runs first (Preference 1) and which is fallback (Preference 2). Customers do not see
            the processor name.
          </s-paragraph>

          {errorBanner}
          {successBanner}

          <s-stack direction="block" gap="base">
            {CHECKOUT_PAYMENT_METHOD_DEFINITIONS.map((card) => {
              const state = methods[card.id] || defaultCheckoutPaymentMethodPreferences()[card.id];
              const disabled = !state.enabled;

              return (
                <s-box
                  key={card.id}
                  padding="base"
                  background="base"
                  border="base"
                  borderRadius="base"
                >
                  <s-stack direction="block" gap="base">
                    <s-grid
                      gridTemplateColumns="auto 1fr auto"
                      gap="base"
                      alignItems="center"
                    >
                      <div
                        style={{
                          width: 44,
                          height: 44,
                          borderRadius: 10,
                          background: "#F3F4F6",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                          opacity: disabled ? 0.45 : 1,
                        }}
                      >
                        <img
                          src={card.iconSrc}
                          alt=""
                          width={26}
                          height={26}
                          style={{ display: "block" }}
                        />
                      </div>
                      <s-stack direction="block" gap="none">
                        <s-text type="strong">{card.label}</s-text>
                        {card.description ? (
                          <s-text color="subdued">{card.description}</s-text>
                        ) : null}
                      </s-stack>
                      <s-switch
                        label="Enable"
                        name={`${card.id}-enabled`}
                        checked={state.enabled}
                        disabled={isLoading}
                        onChange={(event) =>
                          updateMethod(card.id, {
                            enabled: Boolean(event.currentTarget.checked),
                          })
                        }
                      />
                    </s-grid>

                    <div style={{ opacity: disabled ? 0.5 : 1 }}>
                      <s-grid gridTemplateColumns="1fr 1fr" gap="base">
                        <s-select
                          label="Preference 1"
                          name={`${card.id}-pref1`}
                          value={state.preference1}
                          disabled={disabled || isLoading}
                          onChange={(event) =>
                            updateMethod(card.id, {
                              preference1: event.currentTarget.value,
                            })
                          }
                        >
                          {CHECKOUT_PAYMENT_PROCESSORS.map((processor) => (
                            <s-option key={processor.id} value={processor.id}>
                              {processor.label}
                            </s-option>
                          ))}
                        </s-select>
                        <s-select
                          label="Preference 2"
                          name={`${card.id}-pref2`}
                          value={state.preference2}
                          disabled={disabled || isLoading}
                          onChange={(event) =>
                            updateMethod(card.id, {
                              preference2: event.currentTarget.value,
                            })
                          }
                        >
                          {CHECKOUT_PAYMENT_PROCESSORS.map((processor) => (
                            <s-option key={processor.id} value={processor.id}>
                              {processor.label}
                            </s-option>
                          ))}
                        </s-select>
                      </s-grid>
                    </div>
                  </s-stack>
                </s-box>
              );
            })}
          </s-stack>
        </s-section>
      </s-page>
    </form>
  );
}

export const ErrorBoundary = boundary.error;
export const headers = (headersArgs) => boundary.headers(headersArgs);
