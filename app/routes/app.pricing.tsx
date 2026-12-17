import { useState, useEffect } from "react";
import type {
    ActionFunctionArgs,
    HeadersFunction,
    LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { PLAN_DETAILS, type PlanType } from "../utils/features";

// ─── Loader ─────────────────────────────────────────────────

export const loader = async ({ request }: LoaderFunctionArgs) => {
    const { session, admin } = await authenticate.admin(request);
    const shop = session.shop;

    const subscription = await prisma.planSubscription.findUnique({
        where: { shop },
    });

    const currentPlan = (subscription?.status === "active") ? subscription.plan : null;
    const status = subscription?.status ?? "none";
    const subscriptionId = subscription?.subscriptionId ?? null;
    const pendingSubscriptionId = subscription?.pendingSubscriptionId ?? null;
    const isLegacy = subscription?.isLegacy ?? false;
    const legacyBannerDismissed = subscription?.legacyBannerDismissed ?? false;

    let currency = "USD";
    try {
        const response = await admin.graphql(`
            query {
                shop {
                    currencyCode
                }
            }
        `);
        const shopData: any = await response.json();
        currency = shopData?.data?.shop?.currencyCode || "USD";
    } catch (error) {
        // A failing currency lookup must not take the whole pricing page down.
        console.error(`[PricingLoader] Could not read shop currency for ${shop}:`, error);
    }

    return {
        currentPlan,
        status,
        subscriptionId,
        pendingSubscriptionId,
        currency,
        isLegacy,
        legacyBannerDismissed,
    };
};

// ─── Action ─────────────────────────────────────────────────

// Tracks how far the action got, so an unexpected throw can be pinpointed in
// the server logs instead of surfacing as an opaque 500 ("Unexpected Server
// Error") in the browser.
type PricingTrace = {
    reqId: string;
    stage: string;
    shop: string;
    intent: string;
};

const logPricingFailure = (error: any, trace: PricingTrace) => {
    console.error(
        `[PricingAction:${trace.reqId}] UNHANDLED FAILURE stage="${trace.stage}" shop="${trace.shop}" intent="${trace.intent}"`,
        {
            name: error?.name,
            message: error?.message,
            // Prisma surfaces the failing column / constraint here.
            prismaCode: error?.code,
            prismaMeta: error?.meta,
            // @shopify/shopify-app-react-router attaches the raw GraphQL payload.
            graphQLStatus: error?.response?.status,
            graphQLBody: error?.body ?? error?.response?.body,
            stack: error?.stack,
        },
    );
};

export const action = async (args: ActionFunctionArgs) => {
    const trace: PricingTrace = {
        reqId: Math.random().toString(36).slice(2, 10),
        stage: "authenticate",
        shop: "unknown",
        intent: "unknown",
    };

    try {
        return await runPricingAction(args, trace);
    } catch (error) {
        // Redirects and session-token re-auth are thrown as Responses by
        // authenticate.admin and must reach the client untouched.
        if (error instanceof Response) throw error;
        logPricingFailure(error, trace);
        return {
            success: false,
            error: `Something went wrong while updating your plan (ref ${trace.reqId}). Please try again, and share this reference with support if it keeps happening.`,
        };
    }
};

const runPricingAction = async ({ request }: ActionFunctionArgs, trace: PricingTrace) => {
    const { admin, session } = await authenticate.admin(request);
    const shop = session.shop;
    trace.shop = shop;

    trace.stage = "parseFormData";
    const formData = await request.formData();
    const intent = String(formData.get("_intent") ?? "");
    trace.intent = intent;
    console.log(`[PricingAction:${trace.reqId}] shop=${shop} intent=${intent}`);

    if (!intent) {
        console.error(`[PricingAction:${trace.reqId}] Request carried no _intent field for ${shop}`);
        return { success: false, error: "No plan was selected. Please reload the page and try again." };
    }

    if (intent === "dismissLegacyBanner") {
        trace.stage = "dismissLegacyBanner";
        await prisma.planSubscription.update({
            where: { shop },
            data: { legacyBannerDismissed: true },
        });
        return { success: true, action: "dismissLegacyBanner" };
    }

    const plans = ["basic", "advanced", "pro"];
    const plan = intent.replace("select", "").toLowerCase() as PlanType;

    if (plans.includes(plan)) {
        const planDetail = PLAN_DETAILS[plan];
        const price = parseFloat(planDetail.price.replace("$", "")) || 0;
        const url = new URL(request.url);
        const shopifyHost = url.searchParams.get("host");
        const appUrl = (process.env.SHOPIFY_APP_URL || url.origin).replace(/\/$/, "");
        const returnUrl = `${appUrl}/app/billing?plan=${plan}&shop=${shop}${shopifyHost ? `&host=${encodeURIComponent(shopifyHost)}` : ""}`;

        trace.stage = "loadExistingSubscription";
        const existingSub = await prisma.planSubscription.findUnique({ where: { shop } });
        console.log(
            `[PricingAction:${trace.reqId}] plan=${plan} price=${price} existing=`,
            existingSub
                ? {
                    plan: existingSub.plan,
                    status: existingSub.status,
                    subscriptionId: existingSub.subscriptionId,
                    pendingPlan: existingSub.pendingPlan,
                    pendingSubscriptionId: existingSub.pendingSubscriptionId,
                    isLegacy: existingSub.isLegacy,
                }
                : null,
        );

        // Free plan (Basic plan with price 0)
        if (price === 0 || plan === "basic") {
            if (existingSub?.subscriptionId && existingSub?.status === "active") {
                trace.stage = "cancelExistingSubscription";
                try {
                    const cancelRes = await admin.graphql(
                        `#graphql
                        mutation appSubscriptionCancel($id: ID!) {
                            appSubscriptionCancel(id: $id) {
                                userErrors {
                                    field
                                    message
                                }
                                appSubscription {
                                    id
                                    status
                                }
                            }
                        }`,
                        { variables: { id: existingSub.subscriptionId } }
                    );
                    const cancelJson: any = await cancelRes.json();
                    const graphQLErrors = cancelJson?.errors ?? [];
                    const cancelErrors = cancelJson?.data?.appSubscriptionCancel?.userErrors ?? [];
                    const cancelledSubscription = cancelJson?.data?.appSubscriptionCancel?.appSubscription;
                    if (
                        graphQLErrors.length ||
                        cancelErrors.length ||
                        cancelledSubscription?.id !== existingSub.subscriptionId ||
                        cancelledSubscription?.status !== "CANCELLED"
                    ) {
                        const errorMessage = graphQLErrors[0]?.message ||
                            cancelErrors[0]?.message ||
                            "Shopify did not confirm that the current subscription was cancelled.";
                        return { success: false, error: errorMessage };
                    }
                } catch (e) {
                    console.error(`[PricingAction] Failed to cancel active subscription ${existingSub.subscriptionId}:`, e);
                    return { success: false, error: "Could not cancel your current paid plan. Please try again." };
                }
            }

            trace.stage = "persistBasicPlan";
            await prisma.planSubscription.upsert({
                where: { shop },
                update: {
                    plan: "basic",
                    status: "active",
                    pendingPlan: null,
                    pendingSubscriptionId: null,
                    subscriptionId: null,
                    isLegacy: false,
                    legacyBannerDismissed: false,
                    ...(existingSub?.subscriptionId ? { trialUsed: true } : {}),
                },
                create: {
                    shop,
                    plan: "basic",
                    status: "active",
                    pendingPlan: null,
                    pendingSubscriptionId: null,
                    subscriptionId: null,
                    isLegacy: false,
                    legacyBannerDismissed: false,
                    trialUsed: false,
                },
            });

            return {
                success: true,
                plan: "basic",
            };
        }

        let trialDays = 7;
        // Never grant another free trial once a merchant has used or held a paid subscription.
        if (existingSub && (existingSub.trialUsed || existingSub.subscriptionId)) {
            trialDays = 0;
        }

        // Determine whether Shopify test billing should be used:
        let isTestBilling =
            process.env.SHOPIFY_BILLING_TEST_MODE === "true" ||
            process.env.SHOPIFY_TEST_CHARGE === "true";

        if (!isTestBilling && process.env.NODE_ENV !== "production") {
            isTestBilling = true;
        }

        if (!isTestBilling && process.env.NODE_ENV === "production") {
            trace.stage = "checkPartnerDevelopment";
            try {
                const shopPlanRes = await admin.graphql(
                    `#graphql
                    query checkShopPartnerDev {
                        shop {
                            plan {
                                partnerDevelopment
                            }
                        }
                    }`
                );
                const shopPlanData: any = await shopPlanRes.json();
                if (shopPlanData?.data?.shop?.plan?.partnerDevelopment === true) {
                    isTestBilling = true;
                }
            } catch (err) {
                console.warn("[PricingAction] Could not verify shop partnerDevelopment status, defaulting to live billing in production:", err);
            }
        }

        // Check if replacing active legacy subscription
        const isReplacingLegacy = existingSub?.isLegacy && existingSub?.status === "active" && Boolean(existingSub?.subscriptionId);
        const replacementBehavior = isReplacingLegacy ? "APPLY_ON_NEXT_BILLING_CYCLE" : undefined;

        trace.stage = "appSubscriptionCreate";
        console.log(
            `[PricingAction:${trace.reqId}] creating subscription`,
            { plan, price, trialDays, isTestBilling, replacementBehavior, returnUrl, appUrl },
        );
        let responseJson: any;
        try {
            const response = await admin.graphql(
                `#graphql
            mutation appSubscriptionCreate($name: String!, $lineItems: [AppSubscriptionLineItemInput!]!, $returnUrl: URL!, $trialDays: Int, $test: Boolean, $replacementBehavior: AppSubscriptionReplacementBehavior) {
              appSubscriptionCreate(name: $name, lineItems: $lineItems, returnUrl: $returnUrl, trialDays: $trialDays, test: $test, replacementBehavior: $replacementBehavior) {
                appSubscription {
                  id
                }
                confirmationUrl
                userErrors {
                  field
                  message
                }
              }
            }`,
                {
                    variables: {
                        name: `Smart Donate - ${planDetail.name} Plan`,
                        returnUrl,
                        test: isTestBilling,
                        trialDays: trialDays,
                        replacementBehavior,
                        lineItems: [
                            {
                                plan: {
                                    appRecurringPricingDetails: {
                                        price: {
                                            amount: price,
                                            currencyCode: "USD",
                                        },
                                        interval: "EVERY_30_DAYS",
                                    },
                                },
                            },
                        ],
                    },
                },
            );
            responseJson = await response.json();
        } catch (error) {
            console.error(`[PricingAction] Shopify subscription creation failed for ${shop}:`, error);
            return {
                success: false,
                error: "Shopify could not start the plan upgrade. Please try again. If the problem continues, contact support.",
            };
        }

        const graphQLErrors = responseJson?.errors ?? [];
        if (graphQLErrors.length > 0) {
            console.error(`[PricingAction] Shopify returned GraphQL errors for ${shop}:`, graphQLErrors);
            return {
                success: false,
                error: graphQLErrors[0]?.message || "Shopify could not start the plan upgrade. Please try again.",
            };
        }

        const data = responseJson?.data?.appSubscriptionCreate;
        if (!data) {
            console.error(`[PricingAction] Shopify returned no subscription result for ${shop}:`, responseJson);
            return { success: false, error: "Failed to create subscription in Shopify." };
        }

        if (data.userErrors?.length > 0) {
            return { success: false, error: data.userErrors[0].message };
        }

        const newSubscriptionGid = data.appSubscription?.id;
        if (!newSubscriptionGid || !data.confirmationUrl) {
            console.error(`[PricingAction] Shopify returned an incomplete subscription result for ${shop}:`, data);
            return {
                success: false,
                error: "Shopify did not return a checkout link for this plan. Please try again.",
            };
        }

        // Store pendingPlan and pendingSubscriptionId separately from existing subscriptionId.
        // NOTE: isLegacy and existing subscriptionId remain untouched until ACTIVE webhook confirmation!
        trace.stage = "persistPendingSubscription";
        await prisma.planSubscription.upsert({
            where: { shop },
            update: {
                status: existingSub && existingSub.status === "active" ? "active" : "pending",
                pendingPlan: plan,
                pendingSubscriptionId: newSubscriptionGid,
            },
            create: {
                shop,
                plan: "basic",
                pendingPlan: plan,
                pendingSubscriptionId: newSubscriptionGid,
                status: "pending",
            },
        });

        let confirmationUrl = data.confirmationUrl;
        if (confirmationUrl && confirmationUrl.includes(".myshopify.com/admin/")) {
            const shopName = shop.replace(".myshopify.com", "");
            confirmationUrl = confirmationUrl.replace(`https://${shop}/admin/`, `https://admin.shopify.com/store/${shopName}/`);
        }

        return {
            success: true,
            plan: plan,
            confirmationUrl: confirmationUrl,
        };
    }

    return { success: false, error: "Unknown intent" };
};

// ─── Component ──────────────────────────────────────────────

const BASIC_FEATURES = [
    "Donation create (basic)",
    "Portion of sale (fixed only)",
    "PDF receipt download",
    "Basic UI & Design",
    "Order Tagging",
    "Community support",
];

const ADVANCED_FEATURES = [
    "Everything in Basic",
    "Receipt email notification",
    "Portion of sale (percentage based)",
    "Refund email notification",
    "Filters / pagination",
    "Advanced Analytics",
    "Priority support",
];

const PRO_FEATURES = [
    "Everything in Advanced",
    "Public campaign pages and QR codes",
    "Cancellation email notification",
    "Custom email templates",
    "Branding removal",
    "Dynamic variables",
    "Unlimited logs",
];

export default function PricingPage() {
    const { currentPlan, status, isLegacy } = useLoaderData<typeof loader>();
    const fetcher = useFetcher<typeof action>();
    const shopify = useAppBridge();

    const moneyFormatter = new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: "USD",
    });

    const isSubmitting = fetcher.state !== "idle";
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [pendingPlanToSwitch, setPendingPlanToSwitch] = useState<string | null>(null);

    useEffect(() => {
        const data = fetcher.data as any;
        if (data?.success && data?.action !== "dismissLegacyBanner") {
            if (data.confirmationUrl) {
                window.top!.location.href = data.confirmationUrl;
            } else {
                const planTitle = data.plan === "basic" ? "Free" : data.plan.charAt(0).toUpperCase() + data.plan.slice(1);
                shopify.toast.show(`You are now on the ${planTitle} plan.`);
                setErrorMessage(null);
            }
        }
        if (data?.success === false && data?.error) {
            setErrorMessage(data.error);
        }
    }, [fetcher.data, shopify]);

    const activePlan = (fetcher.data as any)?.plan ?? currentPlan;

    const selectPlan = (plan: string) => {
        const form = new FormData();
        form.append("_intent", `select${plan.charAt(0).toUpperCase() + plan.slice(1)}`);
        fetcher.submit(form, { method: "POST" });
    };

    const handlePlanButtonClick = (plan: string) => {
        if (isLegacy) {
            setPendingPlanToSwitch(plan);
        } else {
            selectPlan(plan);
        }
    };

    const isBasicLegacy = isLegacy && (activePlan === "basic" || activePlan === "basic_legacy");
    // ── Styles ────────────────────────────────────────────────

    const pageStyle: React.CSSProperties = {
        maxWidth: "1100px",
        margin: "0 auto",
        paddingBottom: "48px",
    };

    const heroStyle: React.CSSProperties = {
        textAlign: "center",
        padding: "32px 24px 24px",
    };

    const gridStyle: React.CSSProperties = {
        display: "grid",
        gridTemplateColumns: "1fr 1fr 1fr",
        gap: "20px",
        padding: "0 8px",
    };

    const cardBase: React.CSSProperties = {
        backgroundColor: "#ffffff",
        border: "1px solid #EBEBEB",
        borderRadius: "12px",
        padding: "32px 24px",
        display: "flex",
        flexDirection: "column",
        gap: "20px",
        position: "relative",
        boxShadow: "0 1px 4px rgba(0,0,0,0.06)",
        transition: "transform 0.2s ease, box-shadow 0.2s ease",
    };

    const featuredCard: React.CSSProperties = {
        ...cardBase,
        border: "2px solid #6C4A79",
        boxShadow: "0 8px 24px rgba(108,74,121,0.12)",
        transform: "scale(1.02)",
        zIndex: 1,
    };

    const popularBadge: React.CSSProperties = {
        position: "absolute",
        top: "-13px",
        left: "50%",
        transform: "translateX(-50%)",
        background: "#6C4A79",
        color: "white",
        fontSize: "11px",
        fontWeight: "700",
        padding: "4px 16px",
        borderRadius: "20px",
        letterSpacing: "0.05em",
        textTransform: "uppercase",
    };

    const featureItem: React.CSSProperties = {
        display: "flex",
        alignItems: "flex-start",
        gap: "10px",
        fontSize: "13px",
        color: "#202223",
        padding: "4px 0",
        lineHeight: "1.4",
    };

    const checkIcon = (color: string) => (
        <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            style={{ flexShrink: 0, marginTop: "2px" }}
        >
            <circle cx="8" cy="8" r="8" fill={color} fillOpacity="0.15" />
            <path
                d="M4.5 8l2.5 2.5 4.5-5"
                stroke={color}
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );

    const btnBase: React.CSSProperties = {
        width: "100%",
        padding: "12px 24px",
        borderRadius: "8px",
        fontSize: "14px",
        fontWeight: "600",
        cursor: "pointer",
        border: "none",
        transition: "filter 0.15s",
        marginTop: "auto",
    };

    const isCurrentPlanCard = (planKey: string) => {
        if (isLegacy) return false; // Legacy merchants are not on standard Free/Pro cards
        return status === "active" && activePlan === planKey;
    };
    // The chat guide highlights this card. Pro has nothing above it.
    const nextPlan = isCurrentPlanCard("pro")
        ? null
        : isCurrentPlanCard("advanced") ? "pro" : "advanced";

    const getButtonText = (planKey: string, planName: string) => {
        if (isCurrentPlanCard(planKey)) return "✓ Current Plan";
        if (status === "pending") return "Switching...";
        if (isLegacy) return `Switch to ${planName}`;

        if (!activePlan || status === "none") {
            return `Select ${planName}`;
        }

        const planRanks: Record<string, number> = { basic: 0, advanced: 1, pro: 2 };
        const currentRank = planRanks[activePlan] ?? 0;
        const targetRank = planRanks[planKey] ?? 0;

        if (targetRank > currentRank) return `Upgrade to ${planName}`;
        return `Switch to ${planName}`;
    };

    return (
        <div style={pageStyle}>
            <s-page heading="Pricing Plans">

                {/* --- LEGACY BANNER --- */}
                {isLegacy && (
                    <div style={{
                        margin: "16px 8px 0",
                        padding: "16px 20px",
                        background: "#fff8e6",
                        border: "1px solid #ffe08a",
                        borderRadius: "12px",
                        color: "#8a5300",
                        fontSize: "14px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        boxShadow: "0 2px 6px rgba(0,0,0,0.04)"
                    }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                            <span style={{ fontSize: "20px" }}>⚠️</span>
                            <div>
                                <strong style={{ color: "#5c3700", display: "block", marginBottom: "2px" }}>
                                    {isBasicLegacy ? "Legacy Basic Plan ($1.99/mo)" : "Legacy Pro Plan ($9.99/mo)"}
                                </strong>
                                <span>
                                    {isBasicLegacy
                                        ? "You're on a legacy plan at $1.99/month with email. You can keep it or switch to our new plans."
                                        : "Price drop to $9.00 available. Switch anytime."}
                                </span>
                            </div>
                        </div>
                    </div>
                )}


                <div style={heroStyle}>
                    <div style={{ fontSize: "28px", fontWeight: "700", color: "#202223", marginBottom: "12px" }}>
                        Choose the right plan for your growth
                    </div>
                    <div style={{ fontSize: "15px", color: "#6D7175", maxWidth: "540px", margin: "0 auto", lineHeight: "1.6" }}>
                        From simple donations to advanced automated receipts.
                        Scale your charitable impact with our powerful tools.
                    </div>
                </div>

                {errorMessage && (
                    <div style={{ margin: "0 8px 24px", padding: "12px 16px", background: "#fee2e2", border: "1px solid #ef4444", borderRadius: "8px", color: "#991b1b", fontSize: "14px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                            <span><strong>Error:</strong> {errorMessage}</span>
                        </div>
                    </div>
                )}

                <div data-guide="pricing-plans" style={gridStyle}>
                    {/* FREE PLAN */}
                    <div style={isCurrentPlanCard("basic") ? featuredCard : cardBase}>
                        {isCurrentPlanCard("basic") && <div style={popularBadge}>✓ Active</div>}
                        <div>
                            <div style={{ fontSize: "18px", fontWeight: "700", marginBottom: "6px" }}>Free</div>
                            <div style={{ fontSize: "13px", color: "#6D7175", marginBottom: "20px" }}>{PLAN_DETAILS.basic.description}</div>
                            <div style={{ display: "flex", alignItems: "baseline", gap: "4px" }}>
                                <span style={{ fontSize: "36px", fontWeight: "800", color: isCurrentPlanCard("basic") ? "#6C4A79" : "inherit" }}>Free</span>
                            </div>
                        </div>
                        <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                            {BASIC_FEATURES.map((f) => (
                                <div key={f} style={featureItem}>
                                    {checkIcon(isCurrentPlanCard("basic") ? "#6C4A79" : "#6D7175")}
                                    {f}
                                </div>
                            ))}
                        </div>
                        <button
                            onClick={() => handlePlanButtonClick("basic")}
                            disabled={isSubmitting || isCurrentPlanCard("basic")}
                            style={{
                                ...btnBase,
                                background: isCurrentPlanCard("basic") ? "#f4f4f4" : "#202223",
                                color: isCurrentPlanCard("basic") ? "#6D7175" : "white",
                                cursor: isCurrentPlanCard("basic") ? "default" : "pointer",
                            }}
                        >
                            {getButtonText("basic", "Free")}
                        </button>
                    </div>

                    {/* ADVANCED PLAN */}
                    <div data-guide={nextPlan === "advanced" ? "next-plan" : undefined} style={isCurrentPlanCard("advanced") ? featuredCard : cardBase}>
                        {isCurrentPlanCard("advanced") ? (
                            <div style={popularBadge}>✓ Active</div>
                        ) : (
                            <div style={popularBadge}>⭐ Recommended</div>
                        )}
                        <div>
                            <div style={{ fontSize: "18px", fontWeight: "700", marginBottom: "6px" }}>Advanced</div>
                            <div style={{ fontSize: "13px", color: "#6D7175", marginBottom: "20px" }}>{PLAN_DETAILS.advanced.description}</div>
                            <div style={{ display: "flex", alignItems: "baseline", gap: "4px" }}>
                                <span style={{ fontSize: "36px", fontWeight: "800", color: "#6C4A79" }}>{moneyFormatter.format(4.99)}</span>
                                <span style={{ fontSize: "14px", color: "#6D7175" }}>/ month</span>
                            </div>
                        </div>
                        <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                            {ADVANCED_FEATURES.map((f) => (
                                <div key={f} style={featureItem}>
                                    {checkIcon("#6C4A79")}
                                    {f}
                                </div>
                            ))}
                        </div>
                        <button
                            onClick={() => handlePlanButtonClick("advanced")}
                            disabled={isSubmitting || isCurrentPlanCard("advanced")}
                            style={{
                                ...btnBase,
                                background: isCurrentPlanCard("advanced") ? "#f4f4f4" : "#6C4A79",
                                color: isCurrentPlanCard("advanced") ? "#6D7175" : "white",
                                cursor: isCurrentPlanCard("advanced") ? "default" : "pointer",
                            }}
                        >
                            {getButtonText("advanced", "Advanced")}
                        </button>
                    </div>

                    {/* PRO PLAN */}
                    <div data-guide={nextPlan === "pro" ? "next-plan" : undefined} style={isCurrentPlanCard("pro") ? featuredCard : cardBase}>
                        {isCurrentPlanCard("pro") && <div style={popularBadge}>✓ Active</div>}
                        <div>
                            <div style={{ fontSize: "18px", fontWeight: "700", marginBottom: "6px" }}>Pro</div>
                            <div style={{ fontSize: "13px", color: "#6D7175", marginBottom: "20px" }}>{PLAN_DETAILS.pro.description}</div>
                            <div style={{ display: "flex", alignItems: "baseline", gap: "4px" }}>
                                <span style={{ fontSize: "36px", fontWeight: "800", color: isCurrentPlanCard("pro") ? "#6C4A79" : "inherit" }}>{moneyFormatter.format(9.00)}</span>
                                <span style={{ fontSize: "14px", color: "#6D7175" }}>/ month</span>
                            </div>
                        </div>
                        <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                            {PRO_FEATURES.map((f) => (
                                <div key={f} style={featureItem}>
                                    {checkIcon(isCurrentPlanCard("pro") ? "#6C4A79" : "#202223")}
                                    {f}
                                </div>
                            ))}
                        </div>
                        <button
                            onClick={() => handlePlanButtonClick("pro")}
                            disabled={isSubmitting || isCurrentPlanCard("pro")}
                            style={{
                                ...btnBase,
                                background: isCurrentPlanCard("pro") ? "#f4f4f4" : "#202223",
                                color: isCurrentPlanCard("pro") ? "#6D7175" : "white",
                                cursor: isCurrentPlanCard("pro") ? "default" : "pointer",
                            }}
                        >
                            {getButtonText("pro", "Pro")}
                        </button>
                    </div>
                </div>

                {/* --- CONFIRMATION MODAL FOR LEGACY MERCHANTS --- */}
                {pendingPlanToSwitch && (
                    <div style={{
                        position: "fixed",
                        top: 0,
                        left: 0,
                        right: 0,
                        bottom: 0,
                        backgroundColor: "rgba(0,0,0,0.5)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        zIndex: 9999,
                        padding: "20px"
                    }}>
                        <div style={{
                            backgroundColor: "#ffffff",
                            borderRadius: "16px",
                            maxWidth: "520px",
                            width: "100%",
                            padding: "28px 24px 24px",
                            boxShadow: "0 20px 40px rgba(0,0,0,0.2)",
                            display: "flex",
                            flexDirection: "column",
                            gap: "16px"
                        }}>
                            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                                <div style={{ background: "#fee2e2", padding: "10px", borderRadius: "50%", display: "flex" }}>
                                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>
                                </div>
                                <div style={{ fontSize: "18px", fontWeight: "700", color: "#111827" }}>
                                    Switch from Legacy Plan?
                                </div>
                            </div>

                            <div style={{ fontSize: "14px", color: "#4b5563", lineHeight: "1.6" }}>
                                {isBasicLegacy ? (
                                    <>
                                        You are currently on the legacy Basic plan at <strong>$1.99/month</strong> with email functionality.
                                        <br /><br />
                                        {pendingPlanToSwitch === "basic" && (
                                            <>
                                                By switching to the <strong>Free</strong> plan:
                                                <ul style={{ margin: "8px 0 0 20px", padding: 0, listStyleType: "disc" }}>
                                                    <li>You will leave the legacy <strong>$1.99/month</strong> Basic plan and move to <strong>Free ($0/month)</strong>.</li>
                                                    <li>You will lose the legacy $1.99/month pricing.</li>
                                                    <li>Receipt email functionality will no longer be available on Free.</li>
                                                    <li>You cannot return to the legacy $1.99/month Basic plan later.</li>
                                                </ul>
                                            </>
                                        )}
                                        {pendingPlanToSwitch === "advanced" && (
                                            <>
                                                By switching to the <strong>Advanced</strong> plan:
                                                <ul style={{ margin: "8px 0 0 20px", padding: 0, listStyleType: "disc" }}>
                                                    <li>You will leave the legacy <strong>$1.99/month</strong> Basic plan with email.</li>
                                                    <li>You will move to <strong>Advanced at $4.99/month</strong>.</li>
                                                    <li>You cannot return to the legacy $1.99/month Basic plan later.</li>
                                                </ul>
                                            </>
                                        )}
                                        {pendingPlanToSwitch === "pro" && (
                                            <>
                                                By switching to the <strong>Pro</strong> plan:
                                                <ul style={{ margin: "8px 0 0 20px", padding: 0, listStyleType: "disc" }}>
                                                    <li>You will leave the legacy <strong>$1.99/month</strong> Basic plan with email.</li>
                                                    <li>You will move to <strong>Pro at $9.00/month</strong>.</li>
                                                    <li>You cannot return to the legacy $1.99/month Basic plan later.</li>
                                                </ul>
                                            </>
                                        )}
                                    </>
                                ) : (
                                    <>
                                        You are currently on the legacy Pro plan at <strong>$9.99/month</strong>.
                                        <br /><br />
                                        {pendingPlanToSwitch === "basic" && (
                                            <>
                                                By switching to the <strong>Free</strong> plan:
                                                <ul style={{ margin: "8px 0 0 20px", padding: 0, listStyleType: "disc" }}>
                                                    <li>You will leave the legacy <strong>$9.99/month</strong> Pro plan and move to <strong>Free ($0/month)</strong>.</li>
                                                    <li>You will lose legacy pricing and benefits.</li>
                                                    <li>Receipt email functionality will no longer be available on Free.</li>
                                                    <li>You cannot return to the legacy $9.99/month Pro plan later.</li>
                                                </ul>
                                            </>
                                        )}
                                        {pendingPlanToSwitch === "advanced" && (
                                            <>
                                                By switching to the <strong>Advanced</strong> plan:
                                                <ul style={{ margin: "8px 0 0 20px", padding: 0, listStyleType: "disc" }}>
                                                    <li>You will leave the legacy <strong>$9.99/month</strong> Pro plan.</li>
                                                    <li>You will move to <strong>Advanced at $4.99/month</strong>.</li>
                                                    <li>You cannot return to the legacy $9.99/month Pro plan later.</li>
                                                </ul>
                                            </>
                                        )}
                                        {pendingPlanToSwitch === "pro" && (
                                            <>
                                                By switching to the new <strong>Pro</strong> plan:
                                                <ul style={{ margin: "8px 0 0 20px", padding: 0, listStyleType: "disc" }}>
                                                    <li>You will leave the legacy <strong>$9.99/month</strong> Pro plan.</li>
                                                    <li>You will move to the new <strong>Pro plan at $9.00/month</strong>.</li>
                                                    <li>You cannot return to the legacy $9.99/month Pro plan later.</li>
                                                </ul>
                                            </>
                                        )}
                                    </>
                                )}
                                <br />
                                Are you sure you want to continue?
                            </div>

                            <div style={{ display: "flex", justifyContent: "flex-end", gap: "12px", marginTop: "12px" }}>
                                <button
                                    onClick={() => setPendingPlanToSwitch(null)}
                                    style={{
                                        padding: "10px 20px",
                                        borderRadius: "8px",
                                        border: "1px solid #d1d5db",
                                        background: "#ffffff",
                                        color: "#374151",
                                        fontWeight: "600",
                                        fontSize: "14px",
                                        cursor: "pointer"
                                    }}
                                >
                                    Cancel
                                </button>
                                <button
                                    onClick={() => {
                                        const target = pendingPlanToSwitch;
                                        setPendingPlanToSwitch(null);
                                        selectPlan(target);
                                    }}
                                    style={{
                                        padding: "10px 20px",
                                        borderRadius: "8px",
                                        border: "none",
                                        background: "#dc2626",
                                        color: "#ffffff",
                                        fontWeight: "600",
                                        fontSize: "14px",
                                        cursor: "pointer"
                                    }}
                                >
                                    Continue / Switch Plan
                                </button>
                            </div>
                        </div>
                    </div>
                )}

            </s-page>
        </div>
    );
}

export const headers: HeadersFunction = (headersArgs) => {
    return boundary.headers(headersArgs);
};
