import { Outlet, useLoaderData, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }) => {
  await authenticate.admin(request);

  // eslint-disable-next-line no-undef
  return { apiKey: process.env.SHOPIFY_API_KEY || "" };
};

export default function App() {
  const { apiKey } = useLoaderData();

  return (
    <AppProvider embedded apiKey={apiKey}>
      <s-app-nav>
        <s-link href="/app">Checkout customisations</s-link>
        <s-link href="/app/abandoned-checkouts">WhatsApp</s-link>
        <s-link href="/app/partial-cod">Partial COD</s-link>
        <s-link href="/app/cod-hide-rules">COD hide rules</s-link>
        <s-link href="/app/checkout-payment-methods">Payment methods</s-link>
        <s-link href="/app/payment-processors">Payment processors</s-link>
        <s-link href="/app/tracking">Tracking</s-link>
      </s-app-nav>
      <Outlet />
    </AppProvider>
  );
}

// Shopify needs React Router to catch some thrown responses, so that their headers are included in the response.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};
