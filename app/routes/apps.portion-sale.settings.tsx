import type { LoaderFunctionArgs } from "react-router";
import { data } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { hasActiveSubscription } from "../utils/features";

export const loader = async ({ request }: LoaderFunctionArgs) => {
    try {
        // Use public.appProxy for storefront access
        const { session } = await authenticate.public.appProxy(request);

        if (!session) {
            return data({ error: "Unauthorized" }, { status: 401 });
        }

        const url = new URL(request.url);
        const shop = session.shop || url.searchParams.get("shop");

        if (!shop) {
            return data({ error: "Shop parameter required" }, { status: 400 });
        }

        const subscription = await prisma.planSubscription.findUnique({
            where: { shop },
        });

        if (!subscription || subscription.status !== "active") {
            return { enabled: false };
        }

        const settings = await prisma.posDonationSettings.findUnique({
            where: { shop },
        });

        const finalSettings = settings ? { ...settings } : {
            enabled: false,
            donationType: "fixed",
            donationBasis: "order",
            donationValue: 5,
            minimumValue: 0,
            donationMessage: "{donationAmount} of {totalOrderValue} will be donated to charity",
            tooltipMessage: "A portion of your purchase supports charity",
            orderTag: "galaxy_pos_donation",
            targetAmount: 0,
            showGoal: false,
        };

        const posLogsAgg = await prisma.posDonationLog.aggregate({
            where: { shop, status: "active" },
            _sum: { donationAmount: true },
        });
        const totalCollected = posLogsAgg._sum.donationAmount || 0;
        const targetAmount = (finalSettings as any).targetAmount || 0;
        const showGoal = (finalSettings as any).showGoal || false;
        const remainingAmount = Math.max(0, targetAmount - totalCollected);
        const completionPercentage = targetAmount > 0
            ? Math.min(100, (totalCollected / targetAmount) * 100)
            : 0;

        // Enforce plan restrictions: Basic plan cannot use percentage donation
        if (finalSettings.donationType === "percentage" && !hasActiveSubscription(subscription, "canUsePercentageDonation")) {
            finalSettings.donationType = "fixed";
        }

        return {
            ...finalSettings,
            targetAmount,
            showGoal,
            totalCollected,
            remainingAmount,
            completionPercentage,
        };
    } catch (error) {
        console.error("Error fetching Portion of Sale donation settings:", error);
        return data({ error: "Internal server error" }, { status: 500 });
    }
};
