import type { LoaderFunctionArgs, HeadersFunction } from "react-router";
import { Link, Outlet, useLoaderData, useRouteError, redirect } from "react-router";
import { AppProvider } from "@shopify/shopify-app-react-router/react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider as PolarisProvider } from "@shopify/polaris";
import polarisTranslations from "@shopify/polaris/locales/en.json";
import { ChatbotSupport } from "../components/ChatbotSupport";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { STARTER_ARTICLES, UPGRADE_ARTICLE } from "../utils/chatbot-help.server";
import { suggestedQuestions } from "../utils/chatbot-matcher.server";
import polarisStyles from "@shopify/polaris/build/esm/styles.css?url";
import chatbotStyles from "../styles/chatbot.css?url";

export const links = () => [
    { rel: "stylesheet", href: polarisStyles },
    { rel: "stylesheet", href: chatbotStyles },
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
    const { session } = await authenticate.admin(request);
    const shop = session?.shop;
    let isOnHighestPlan = false;

    if (shop) {
        const url = new URL(request.url);
        const sellingPlanGroupId = url.searchParams.get("sellingPlanGroupId");
        if (sellingPlanGroupId && (url.pathname === "/app" || url.pathname === "/app/")) {
            return redirect(`/app/recurring-subscriptions/edit${url.search}`);
        }

        // Auto-assign free Basic plan for new installs or missing subscriptions
        const subscription = await prisma.planSubscription.findUnique({ where: { shop } });
        isOnHighestPlan =
            subscription?.status === "active" && subscription.plan === "pro";
        if (!subscription) {
            await prisma.planSubscription.create({
                data: {
                    shop,
                    plan: "basic",
                    status: "active",
                    pendingPlan: null,
                    subscriptionId: null,
                },
            });
        } else if (
            subscription.status !== "active" &&
            !subscription.pendingPlan &&
            !subscription.pendingSubscriptionId
        ) {
            // Only fall back to the free Basic plan when nothing is in flight.
            // A non-active record that still carries a pendingPlan /
            // pendingSubscriptionId means the merchant is mid-upgrade (sitting on
            // Shopify's charge confirmation screen). This loader revalidates right
            // after the pricing action runs, so clearing those fields here would
            // discard the upgrade before /app/billing or the
            // APP_SUBSCRIPTIONS_UPDATE webhook can confirm it.
            await prisma.planSubscription.update({
                where: { shop },
                data: {
                    plan: "basic",
                    status: "active",
                    pendingPlan: null,
                    subscriptionId: null,
                },
            });
        }
    }

    // eslint-disable-next-line no-undef
    const apiKey = process.env.SHOPIFY_API_KEY || "";
    return {
        apiKey,
        shop: shop || "",
        starterQuestions: suggestedQuestions(
            isOnHighestPlan
                ? STARTER_ARTICLES
                : [...STARTER_ARTICLES, UPGRADE_ARTICLE],
        ),
    };
};

export default function App() {
    const { apiKey, shop, starterQuestions } = useLoaderData<typeof loader>();

    return (
        <AppProvider embedded apiKey={apiKey}>
            <PolarisProvider i18n={polarisTranslations}>
                <ui-nav-menu>
                    <Link rel="home" to="/app">Home</Link>

                    <Link to="/app/preset-donation">Donation Preferences</Link>
                    <Link to="/app/roundup">Round Up Donation</Link>
                    <Link to="/app/portion-sale">Portion of Sale</Link>
                    <Link to="/app/email-settings">Email/Receipt Settings</Link>

                    <Link to="/app/donation-activity">Donation Activity</Link>
                    <Link to="/app/tribute-donations">Tribute Donations</Link>
                    <Link to="/app/track-donation">Track Donation</Link>

                    <Link to="/app/recurring-subscriptions">Subscription Management</Link>
                    <Link to="/app/payment-recovery">Payment Recovery</Link>
                    <Link to="/app/billing-attempts">Billing Attempts</Link>
                    <Link to="/app/pricing">Pricing Plans</Link>

                    <Link to="/app/help">Help</Link>
                </ui-nav-menu>
                <Outlet />
                <ChatbotSupport shop={shop} starterQuestions={starterQuestions} />
            </PolarisProvider>
        </AppProvider>
    );
}

// Shopify needs React Router to add some headers to the response for it to be rendered in the iframe
export const headers: HeadersFunction = (headersArgs) => {
    return boundary.headers(headersArgs);
};

export function ErrorBoundary() {
    return boundary.error(useRouteError());
}
