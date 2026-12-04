import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

type PaidPlan = "advanced" | "pro";

function resolveVerifiedPaidPlan(appSubscription: any): PaidPlan | null {
    if (!appSubscription || appSubscription.status !== "ACTIVE") {
        return null;
    }

    const name = String(appSubscription.name || "").toLowerCase();
    const lineItems = Array.isArray(appSubscription.lineItems) ? appSubscription.lineItems : [];
    const recurringAmounts = lineItems
        .map((item: any) => Number(item?.plan?.pricingDetails?.price?.amount))
        .filter((amount: number) => Number.isFinite(amount));

    if (name.includes("pro") && recurringAmounts.some((amount: number) => amount >= 9.0)) {
        return "pro";
    }
    if (name.includes("advanced") && recurringAmounts.some((amount: number) => amount >= 4.99)) {
        return "advanced";
    }
    return null;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
    const url = new URL(request.url);
    if (url.protocol === "http:" && !url.hostname.includes("localhost")) {
        url.protocol = "https:";
    }
    const secureRequest = new Request(url.toString(), request);

    const { session, admin } = await authenticate.admin(secureRequest);
    const shop = session.shop;
    const host = url.searchParams.get("host");

    const chargeId = url.searchParams.get("charge_id");

    if (chargeId) {
        const subscriptionGid = chargeId.startsWith("gid://shopify/AppSubscription/")
            ? chargeId
            : `gid://shopify/AppSubscription/${chargeId}`;

        const existing = await prisma.planSubscription.findUnique({
            where: { shop },
        });

        const matchesPending = Boolean(existing?.pendingSubscriptionId && existing.pendingSubscriptionId === subscriptionGid);
        const alreadyActiveSameCharge = Boolean(
            existing?.subscriptionId &&
            existing.subscriptionId === subscriptionGid &&
            existing.status === "active"
        );

        let shopifySubscription: any = null;
        let shopifyStatus: string | null = null;
        let verifiedPlan: PaidPlan | null = null;

        if (matchesPending || alreadyActiveSameCharge) {
            try {
                const response = await admin.graphql(
                    `#graphql
                    query getAppSubscription($id: ID!) {
                        node(id: $id) {
                            ... on AppSubscription {
                                id
                                name
                                status
                                lineItems {
                                    plan {
                                        pricingDetails {
                                            ... on AppRecurringPricingDetails {
                                                price {
                                                    amount
                                                    currencyCode
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }`,
                    { variables: { id: subscriptionGid } }
                );
                const json: any = await response.json();
                shopifySubscription = json.data?.node;
                shopifyStatus = shopifySubscription?.status || null;
                verifiedPlan = resolveVerifiedPaidPlan(shopifySubscription);
            } catch (err) {
                console.error(`[BillingRedirect] Failed to check AppSubscription status for ${subscriptionGid}:`, err);
            }
        } else {
            console.warn(`[BillingRedirect] Ignoring mismatched charge_id ${subscriptionGid} for ${shop}`);
        }

        const isApproved =
            shopifyStatus === "ACTIVE" &&
            verifiedPlan !== null &&
            (!existing?.pendingPlan || existing.pendingPlan === verifiedPlan);

        const isLegacy = existing?.isLegacy ?? false;

        if (alreadyActiveSameCharge && !matchesPending) {
            // Webhook already finalized this exact subscription charge; leave DB state intact.
        } else if (matchesPending) {
            if (isLegacy) {
                // For legacy merchants:
                // APP_SUBSCRIPTIONS_UPDATE webhook is the sole source of truth for activating new plans and clearing isLegacy.
                // Clear pending fields ONLY on a genuine declined/cancelled billing return.
                if (shopifyStatus && shopifyStatus !== "ACTIVE" && existing) {
                    await prisma.planSubscription.update({
                        where: { shop },
                        data: {
                            pendingPlan: null,
                            pendingSubscriptionId: null,
                        },
                    });
                }
            } else if (isApproved && verifiedPlan) {
                await prisma.planSubscription.upsert({
                    where: { shop },
                    update: {
                        plan: verifiedPlan,
                        status: "active",
                        subscriptionId: subscriptionGid,
                        pendingPlan: null,
                        pendingSubscriptionId: null,
                        isLegacy: false,
                        trialUsed: true,
                    },
                    create: {
                        shop,
                        plan: verifiedPlan,
                        status: "active",
                        subscriptionId: subscriptionGid,
                        pendingPlan: null,
                        pendingSubscriptionId: null,
                        isLegacy: false,
                        trialUsed: true,
                    },
                });
            } else if (shopifyStatus && shopifyStatus !== "ACTIVE") {
                // Safeguard: Clear pending fields ONLY when returning from a genuine declined/cancelled charge return
                if (existing && existing.status === "active") {
                    await prisma.planSubscription.update({
                        where: { shop },
                        data: {
                            pendingPlan: null,
                            pendingSubscriptionId: null,
                        },
                    });
                } else {
                    await prisma.planSubscription.upsert({
                        where: { shop },
                        update: {
                            plan: "basic",
                            status: "active",
                            pendingPlan: null,
                            pendingSubscriptionId: null,
                            subscriptionId: null,
                            isLegacy: false,
                        },
                        create: {
                            shop,
                            plan: "basic",
                            status: "active",
                            pendingPlan: null,
                            pendingSubscriptionId: null,
                            subscriptionId: null,
                            isLegacy: false,
                        },
                    });
                }
            }
        }
    }

    return redirect(`/app/pricing?shop=${encodeURIComponent(shop)}${host ? `&host=${encodeURIComponent(host)}` : ""}`);
};

export default function BillingRedirect() {
    return null;
}
