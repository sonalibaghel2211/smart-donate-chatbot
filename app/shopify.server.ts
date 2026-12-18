import "dotenv/config";
import {
  AppDistribution,
  shopifyApp,
  DeliveryMethod,
} from "@shopify/shopify-app-react-router/server";
import { PrismaSessionStorage } from "@shopify/shopify-app-session-storage-prisma";
import prisma from "./db.server";

const shopify = shopifyApp({
  apiKey: process.env.SHOPIFY_API_KEY,
  apiSecretKey: process.env.SHOPIFY_API_SECRET || "",
  apiVersion: "2026-10" as any,
  scopes: process.env.SCOPES?.split(","),
  appUrl: process.env.SHOPIFY_APP_URL || "",
  hostScheme: "https",
  authPathPrefix: "/auth",
  sessionStorage: new PrismaSessionStorage(prisma) as any,
  distribution: AppDistribution.AppStore,
  isEmbeddedApp: true,
  isOnlineTokens: false,
  webhooks: {
    ORDERS_CREATE: {
      deliveryMethod: DeliveryMethod.Http,
      callbackUrl: "/webhooks/orders/create",
    },
    ORDERS_PAID: {
      deliveryMethod: DeliveryMethod.Http,
      callbackUrl: "/webhooks/orders/create",
    },
    APP_UNINSTALLED: {
      deliveryMethod: DeliveryMethod.Http,
      callbackUrl: "/webhooks/app/uninstalled",
    },
    REFUNDS_CREATE: {
      deliveryMethod: DeliveryMethod.Http,
      callbackUrl: "/webhooks/refunds/create",
    },
    ORDERS_CANCELLED: {
      deliveryMethod: DeliveryMethod.Http,
      callbackUrl: "/webhooks/orders/cancelled",
    },
    APP_SUBSCRIPTIONS_UPDATE: {
      deliveryMethod: DeliveryMethod.Http,
      callbackUrl: "/webhooks/app_subscriptions/update",
    },
    SUBSCRIPTION_BILLING_ATTEMPTS_FAILURE: {
      deliveryMethod: DeliveryMethod.Http,
      callbackUrl: "/webhooks/subscription_billing_attempts/failure",
    },
    SUBSCRIPTION_BILLING_ATTEMPTS_SUCCESS: {
      deliveryMethod: DeliveryMethod.Http,
      callbackUrl: "/webhooks/subscription_billing_attempts/success",
    },
    SUBSCRIPTION_CONTRACTS_CREATE: {
      deliveryMethod: DeliveryMethod.Http,
      callbackUrl: "/webhooks/subscription_contracts/create",
    },
    SUBSCRIPTION_CONTRACTS_UPDATE: {
      deliveryMethod: DeliveryMethod.Http,
      callbackUrl: "/webhooks/subscription_contracts/update",
    },
    CUSTOMERS_DATA_REQUEST: {
      deliveryMethod: DeliveryMethod.Http,
      callbackUrl: "/webhooks/customers/data_request",
    },
    CUSTOMERS_REDACT: {
      deliveryMethod: DeliveryMethod.Http,
      callbackUrl: "/webhooks/customers/redact",
    },
    SHOP_REDACT: {
      deliveryMethod: DeliveryMethod.Http,
      callbackUrl: "/webhooks/shop/redact",
    },
  },
  future: {
    expiringOfflineAccessTokens: true,
  },
  hooks: {
    afterAuth: async ({ session, admin }) => {
      try {
        await shopify.registerWebhooks({ session });
        // Auto-assign the Free Basic plan on install and verify any existing paid
        // subscription on reinstall so stale plans do not survive missed webhooks.
        const existingPlan = await prisma.planSubscription.findUnique({
          where: { shop: session.shop },
        });
        if (!existingPlan) {
          await prisma.planSubscription.create({
            data: {
              shop: session.shop,
              plan: "basic",
              status: "active",
              pendingPlan: null,
              subscriptionId: null,
            },
          });
        } else if (existingPlan.status !== "active" && !existingPlan.pendingSubscriptionId) {
          await prisma.planSubscription.update({
            where: { shop: session.shop },
            data: {
              plan: "basic",
              status: "active",
              pendingPlan: null,
              pendingSubscriptionId: null,
              subscriptionId: null,
              isLegacy: false,
            },
          });
        } else if (existingPlan.plan !== "basic" && !existingPlan.pendingSubscriptionId) {
          try {
            const subRes = await admin.graphql(`#graphql
              query VerifyActiveAppSubscriptions {
                currentAppInstallation {
                  activeSubscriptions {
                    id
                    status
                  }
                }
              }
            `);
            const subJson: any = await subRes.json();
            const activeSubs: Array<{ id?: string; status?: string }> =
              subJson?.data?.currentAppInstallation?.activeSubscriptions || [];
            const hasMatchingActiveSub = existingPlan.subscriptionId
              ? activeSubs.some((s) => s.id === existingPlan.subscriptionId && s.status === "ACTIVE")
              : activeSubs.some((s) => s.status === "ACTIVE");
            if (!hasMatchingActiveSub) {
              await prisma.planSubscription.update({
                where: { shop: session.shop },
                data: {
                  plan: "basic",
                  status: "active",
                  pendingPlan: null,
                  pendingSubscriptionId: null,
                  subscriptionId: null,
                  isLegacy: false,
                  ...(existingPlan.subscriptionId ? { trialUsed: true } : {}),
                },
              });
            }
          } catch (verifyErr) {
            console.warn(`[Shopify Auth] Could not verify active subscription for ${session.shop}:`, verifyErr);
          }
        }
      } catch (e) {
        console.error(`[Shopify Auth] Failed to register webhooks for ${session.shop}:`, e);
      }

      // Seed default EmailSettings with the app's built-in logo if none exist
      // for this shop yet.  This ensures every newly-installed store has a
      // valid logo ready for emails and receipts from the very first session.
      try {
        const existing = await prisma.emailSettings.findUnique({
          where: { shop: session.shop },
        });
        if (!existing) {
          const { getDefaultLogoBase64 } = await import("./utils/default-logo.server");
          const defaultLogo = getDefaultLogoBase64();
          await prisma.emailSettings.create({
            data: {
              shop: session.shop,
              logoUrl: defaultLogo,
            },
          });
          console.log(`[Shopify Auth] Default email settings (with logo) created for ${session.shop}`);
        }
      } catch (e) {
        console.error(`[Shopify Auth] Failed to seed email settings for ${session.shop}:`, e);
      }
    },
  },
  ...(process.env.SHOP_CUSTOM_DOMAIN
    ? { customShopDomains: [process.env.SHOP_CUSTOM_DOMAIN] }
    : {}),
});

export default shopify;
export const apiVersion = "2026-10";
export const addDocumentResponseHeaders = shopify.addDocumentResponseHeaders;
export const authenticate = shopify.authenticate;
export const unauthenticated = shopify.unauthenticated;
export const login = shopify.login;
export const registerWebhooks = shopify.registerWebhooks;
export const sessionStorage = shopify.sessionStorage;
