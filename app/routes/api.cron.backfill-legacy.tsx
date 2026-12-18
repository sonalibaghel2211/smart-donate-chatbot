import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { isCronAuthorized, unauthorizedCronResponse } from "../utils/cron-auth.server";

const backfillLegacyPlans = async (dryRun: boolean) => {
    try {
        const activeSubscriptions = await db.planSubscription.findMany({
            where: { status: "active" },
        });

        const updatedShops: Array<{
            shop: string;
            oldPlan: string;
            newPlan: string;
            isLegacy: true;
            subscriptionId: string;
        }> = [];

        for (const sub of activeSubscriptions) {
            const subscriptionId = sub.subscriptionId?.trim();
            const hasValidSubscriptionId = Boolean(
                subscriptionId &&
                /^gid:\/\/shopify\/AppSubscription\/\d+$/.test(subscriptionId)
            );

            if (!hasValidSubscriptionId || !subscriptionId) {
                continue;
            }

            if (sub.plan === "basic") {
                updatedShops.push({
                    shop: sub.shop,
                    oldPlan: sub.plan,
                    newPlan: "basic_legacy",
                    isLegacy: true,
                    subscriptionId,
                });

                if (!dryRun) {
                    await db.planSubscription.update({
                        where: { id: sub.id },
                        data: { plan: "basic_legacy", isLegacy: true },
                    });
                }
            } else if (sub.plan === "pro") {
                updatedShops.push({
                    shop: sub.shop,
                    oldPlan: sub.plan,
                    newPlan: "pro",
                    isLegacy: true,
                    subscriptionId,
                });

                if (!dryRun) {
                    await db.planSubscription.update({
                        where: { id: sub.id },
                        data: { isLegacy: true },
                    });
                }
            }
        }

        return new Response(
            JSON.stringify({
                status: "success",
                dryRun,
                totalActive: activeSubscriptions.length,
                affectedCount: updatedShops.length,
                affectedShops: updatedShops,
            }),
            {
                status: 200,
                headers: { "Content-Type": "application/json" },
            }
        );
    } catch (err) {
        console.error("[BackfillLegacy] Error during backfill:", err);
        return new Response(
            JSON.stringify({ status: "error", message: "Backfill failed." }),
            {
                status: 500,
                headers: { "Content-Type": "application/json" },
            }
        );
    }
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
    if (!isCronAuthorized(request)) return unauthorizedCronResponse();

    const dryRun = new URL(request.url).searchParams.get("dry") !== "0";
    if (!dryRun) {
        return new Response(JSON.stringify({ error: "Mutations require POST." }), {
            status: 405,
            headers: { "Content-Type": "application/json", Allow: "GET, POST" },
        });
    }

    return backfillLegacyPlans(true);
};

export const action = async ({ request }: ActionFunctionArgs) => {
    if (request.method !== "POST") {
        return new Response(JSON.stringify({ error: "Method not allowed." }), {
            status: 405,
            headers: { "Content-Type": "application/json", Allow: "POST" },
        });
    }

    if (!isCronAuthorized(request)) return unauthorizedCronResponse();

    const dryRun = new URL(request.url).searchParams.get("dry") !== "0";
    return backfillLegacyPlans(dryRun);
};
