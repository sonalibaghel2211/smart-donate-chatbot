import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
    const { shop, payload, topic } = await authenticate.webhook(request);

    if (topic !== "APP_SUBSCRIPTIONS_UPDATE") {
        return new Response(null, { status: 400 });
    }

    const subscription = payload.app_subscription as any;
    const status = subscription.status; // 'ACTIVE', 'CANCELLED', 'EXPIRED', 'DECLINED', etc.
    const gid = subscription.admin_graphql_api_id;

    try {
        const existingRec = await db.planSubscription.findFirst({
            where: { shop },
        });

        const planName = subscription.name.toLowerCase().includes("pro") ? "pro" :
            subscription.name.toLowerCase().includes("advanced") ? "advanced" : "basic";

        if (existingRec) {
            // Check matching IDs
            const isPendingSub = existingRec.pendingSubscriptionId === gid;
            const isActiveSub = existingRec.subscriptionId === gid;

            if (isPendingSub) {
                if (status === "ACTIVE") {
                    // New replacement subscription is ACTIVE! Finalize plan switch & clear legacy status.
                    const finalPlan = existingRec.pendingPlan || planName;
                    await db.planSubscription.update({
                        where: { id: existingRec.id },
                        data: {
                            status: "active",
                            plan: finalPlan,
                            subscriptionId: gid,
                            pendingPlan: null,
                            pendingSubscriptionId: null,
                            isLegacy: false,
                            legacyBannerDismissed: false,
                            ...(finalPlan !== "basic" ? { trialUsed: true } : {}),
                        },
                    });

                    // Send confirmation email for newly activated subscription
                    const settings = await db.emailSettings.findUnique({ where: { shop } });
                    const appSettings = await db.appSettings.findUnique({ where: { shop } });
                    const targetEmail = settings?.contactEmail || appSettings?.contactEmail;

                    if (targetEmail) {
                        const { sendPlanChangeConfirmation } = await import("../utils/sendgrid.server");
                        await sendPlanChangeConfirmation({
                            shop,
                            planName: finalPlan,
                            email: targetEmail,
                        });
                    }
                } else if (["CANCELLED", "EXPIRED", "FROZEN", "DECLINED"].includes(status)) {
                    // Merchant declined or canceled the NEW pending subscription!
                    // Clear pending fields while preserving existing active legacy subscription & isLegacy!
                    await db.planSubscription.update({
                        where: { id: existingRec.id },
                        data: {
                            pendingPlan: null,
                            pendingSubscriptionId: null,
                        },
                    });
                }
            } else if (isActiveSub) {
                if (status === "ACTIVE") {
                    if (!existingRec.pendingSubscriptionId) {
                        await db.planSubscription.update({
                            where: { id: existingRec.id },
                            data: {
                                status: "active",
                                plan: planName,
                                ...(planName !== "basic" ? { trialUsed: true } : {}),
                            },
                        });
                    }
                } else if (["CANCELLED", "EXPIRED", "FROZEN", "DECLINED"].includes(status)) {
                    // Old subscription cancelled/expired.
                    // If a replacement is pending, DO NOT clear isLegacy or downgrade plan; let new subscription's ACTIVE webhook finalize.
                    if (!existingRec.pendingSubscriptionId) {
                        await db.planSubscription.update({
                            where: { id: existingRec.id },
                            data: {
                                status: "inactive",
                                plan: "basic",
                                subscriptionId: null,
                                isLegacy: false,
                                legacyBannerDismissed: false,
                            },
                        });
                    }
                }
            } else if (status === "ACTIVE" && !existingRec.pendingSubscriptionId && !existingRec.isLegacy) {
                // Active subscription payload for this shop with unrecognized ID
                await db.planSubscription.update({
                    where: { id: existingRec.id },
                    data: {
                        status: "active",
                        plan: planName,
                        subscriptionId: gid,
                        pendingPlan: null,
                        pendingSubscriptionId: null,
                        isLegacy: false,
                        legacyBannerDismissed: false,
                        ...(planName !== "basic" ? { trialUsed: true } : {}),
                    },
                });
            }
        } else if (status === "ACTIVE") {
            await db.planSubscription.upsert({
                where: { shop },
                update: {
                    plan: planName,
                    subscriptionId: gid,
                    status: "active",
                    pendingPlan: null,
                    pendingSubscriptionId: null,
                    isLegacy: false,
                    legacyBannerDismissed: false,
                    ...(planName !== "basic" ? { trialUsed: true } : {}),
                },
                create: {
                    shop,
                    plan: planName,
                    subscriptionId: gid,
                    status: "active",
                    pendingPlan: null,
                    pendingSubscriptionId: null,
                    isLegacy: false,
                    legacyBannerDismissed: false,
                    trialUsed: planName !== "basic",
                }
            });

            const settings = await db.emailSettings.findUnique({ where: { shop } });
            const appSettings = await db.appSettings.findUnique({ where: { shop } });
            const targetEmail = settings?.contactEmail || appSettings?.contactEmail;

            if (targetEmail) {
                const { sendPlanChangeConfirmation } = await import("../utils/sendgrid.server");
                await sendPlanChangeConfirmation({
                    shop,
                    planName,
                    email: targetEmail,
                });
            }
        }
    } catch (err) {
        console.error("Error updating subscription via webhook:", err);
        return new Response("Subscription webhook processing failed", { status: 500 });
    }

    return new Response("OK", { status: 200 });
};
