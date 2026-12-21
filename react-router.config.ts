import type { Config } from "@react-router/dev/config";

// React Router >= 7.12 rejects every action (form submit / fetcher POST) with
// "400 Bad Request" when the browser's Origin header does not match the URL the
// server reconstructs for the request. In production the app runs behind an
// HTTPS reverse proxy, so the server sees `http://...` while the browser sends
// `Origin: https://smart-donate.galaxyweblinks.com` — every action was rejected
// (plan change, campaign save, /auth/login).
// Allow the app's own public host(s). Matching is by host only, so the
// http/https difference behind the proxy no longer matters.
const PRODUCTION_HOST = "smart-donate.galaxyweblinks.com";
const RAILWAY_HOST = "smart-donate-chatbot-production.up.railway.app";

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
  allowedActionOrigins: [...new Set([PRODUCTION_HOST, RAILWAY_HOST, ...(appHost ? [appHost] : [])])],
} satisfies Config;
