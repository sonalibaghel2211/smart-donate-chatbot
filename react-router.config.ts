import type { Config } from "@react-router/dev/config";

// React Router >= 7.12 rejects every action (form submit / fetcher POST) with
// "400 Bad Request" when the browser's Origin header does not match the URL the
// server reconstructs for the request. In production the app runs behind an
// HTTPS reverse proxy, so the server sees `http://...` while the browser sends
// `Origin: https://smart-donate.galaxyweblinks.com` — every action was rejected
// (plan change, campaign save, /auth/login).
// The allowlist matches exact hostnames when the origins differ. Include both
// public deployment hosts so they are available even in Docker builds where
// SHOPIFY_APP_URL is supplied only at runtime.
const productionHosts = [
  "smart-donate.galaxyweblinks.com",
  "smart-donate-chatbot-production.up.railway.app",
];

function hostFromUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`).host;
  } catch {
    return undefined;
  }
}

// SHOPIFY_APP_URL covers the Shopify CLI dev tunnel and any other deployment.
const appHost = hostFromUrl(process.env.SHOPIFY_APP_URL);

export default {
  allowedActionOrigins: appHost && !productionHosts.includes(appHost)
    ? [...productionHosts, appHost]
    : productionHosts,
} satisfies Config;
