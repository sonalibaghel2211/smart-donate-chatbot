import { Links, Meta, Outlet, Scripts, ScrollRestoration, useMatches } from "react-router";

export default function App() {
  // Routes can opt out of client hydration with `export const handle = { hydrate: false }`.
  // Used by pages served through the Shopify app proxy (e.g. public campaign
  // pages), where the client bundle's /assets/... URLs would resolve against the
  // store's domain and 404.
  const hydrate = !useMatches().some(
    (match) => (match.handle as { hydrate?: boolean } | undefined)?.hydrate === false,
  );

  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <link rel="icon" type="image/png" href="/app-logo.png" />
        <link rel="preconnect" href="https://cdn.shopify.com/" />
        <link
          rel="stylesheet"
          href="https://cdn.shopify.com/static/fonts/inter/v4/styles.css"
        />
        <script src="https://cdn.shopify.com/shopifycloud/polaris.js"></script>
        <Meta />
        <Links />
      </head>

      <body>
        <Outlet />
        {hydrate && <ScrollRestoration />}
        {hydrate && <Scripts />}
      </body>
    </html>
  );
}
