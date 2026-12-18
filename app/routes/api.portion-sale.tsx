import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
    try {
        // This is for the app proxy - use public.appProxy
        const { session } = await authenticate.public.appProxy(request);

        if (!session) {
            return new Response(
                JSON.stringify({ error: "Unauthorized" }),
                { status: 401, headers: { "Content-Type": "application/json" } }
            );
        }

        const url = new URL(request.url);
        const shop = session.shop || url.searchParams.get("shop");

        if (!shop) {
            return new Response(
                JSON.stringify({ error: "Missing shop" }),
                { status: 400, headers: { "Content-Type": "application/json" } }
            );
        }

        const settings = await prisma.posDonationSettings.findUnique({
            where: { shop },
        });

        if (!settings) {
            return new Response(
                JSON.stringify({
                    enabled: false,
                    donationType: "percentage",
                    donationValue: 5,
                    minimumValue: 0,
                    donationMessage: "{donationAmount} of {totalOrderValue} will be donated to charity",
                    tooltipMessage: "A portion of your purchase supports charity",
                    orderTag: "galaxy_pos_donation",
                    targetAmount: 0,
                    showGoal: false,
                    totalCollected: 0,
                    remainingAmount: 0,
                    completionPercentage: 0,
                }),
                {
                    headers: {
                        "Content-Type": "application/json",
                        "Access-Control-Allow-Origin": "*",
                        "Cache-Control": "no-store, no-cache, must-revalidate",
                    }
                }
            );
        }

        const posLogsAgg = await prisma.posDonationLog.aggregate({
            where: { shop, status: "active" },
            _sum: { donationAmount: true },
        });
        const totalCollected = posLogsAgg._sum?.donationAmount || 0;
        const targetAmount = settings.targetAmount || 0;
        const showGoal = settings.showGoal || false;
        const remainingAmount = Math.max(0, targetAmount - totalCollected);
        const completionPercentage = targetAmount > 0
            ? Math.min(100, (totalCollected / targetAmount) * 100)
            : 0;

        const {
            id: _id,
            createdAt: _createdAt,
            updatedAt: _updatedAt,
            shop: _shop,
            ...publicSettings
        } = settings;

        return new Response(
            JSON.stringify({
                ...publicSettings,
                targetAmount,
                showGoal,
                totalCollected,
                remainingAmount,
                completionPercentage,
            }),
            {
                headers: {
                    "Content-Type": "application/json",
                    "Access-Control-Allow-Origin": "*",
                    "Cache-Control": "no-store, no-cache, must-revalidate",
                }
            }
        );
    } catch (error) {
        console.error("Error fetching POS donation settings:", error);
        return new Response(
            JSON.stringify({ error: "Internal server error" }),
            { status: 500, headers: { "Content-Type": "application/json" } }
        );
    }
};
