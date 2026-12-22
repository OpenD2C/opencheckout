import { Links, Meta, Outlet, Scripts, ScrollRestoration, useLocation } from "react-router";

export default function App() {
  const isCheckout = useLocation().pathname.startsWith("/checkout");
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {isCheckout ? null : (
          <link
            href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@300;400;500;600;700&family=Bricolage+Grotesque:wght@300;400;500;600;700;800&display=swap"
            rel="stylesheet"
          />
        )}
        <Meta />
        <Links />
        <style>{`
          html, body {
            margin: 0;
            padding: 0;
            height: 100%;
            font-family: 'Space Grotesk', sans-serif;
          }
        `}</style>
      </head>
      <body>
        <Outlet />
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}
