/**
 * api.campaigns.tsx
 *
 * Public API endpoint: GET /api/campaigns
 *
 * Serves active campaign data (name, description, shopifyProductId,
 * shopifyVariantIds, donationAmounts, allowOtherAmount, otherAmountTitle)
 * to the storefront Theme App Extension blocks.
 *
 * This route is accessed via the Shopify App Proxy
 * (e.g. /apps/donations/api/campaigns) so it is reachable from the storefront
 * without an admin session. Authentication is via the app proxy signature
 * verification handled by @shopify/shopify-app-react-router.
 */

import type { LoaderFunctionArgs } from "react-router";
import { authenticate, unauthenticated } from "../shopify.server";
import prisma from "../db.server";
import { PLAN_FEATURES, hasActiveSubscription, type PlanType } from "../utils/features";
import { isCampaignDateAvailable } from "../utils/campaign-dates";
import { getShopFormatSettings } from "../utils/shop-format.server";
import { generateCampaignQrDataUrl } from "../utils/campaign-qr.server";
import { campaignPublicSlug } from "../utils/campaign-public-slug";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  // Verify app proxy request
  let shop: string | undefined;
  try {
    const { session } = await authenticate.public.appProxy(request);
    shop = session?.shop;
  } catch (error) {
    console.error("[api.campaigns] Proxy Auth Error:", error);
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      },
    });
  }

  try {
    if (!shop) {
      throw new Error("Missing shop domain for the campaign request.");
    }
    const { admin } = await unauthenticated.admin(shop);
    const shopFormat = await getShopFormatSettings(admin, request);
    const appSettings = await prisma.appSettings.findUnique({
      where: { shop },
    });

    if (appSettings && !appSettings.enabled) {
      return new Response(
        JSON.stringify({
          success: true,
          disabled: true,
          campaigns: [],
          recurringConfig: null,
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-store, no-cache, must-revalidate",
          },
        }
      );
    }

    const now = new Date();
    const proxyUrl = new URL(request.url);
    const requestedPrefix = proxyUrl.searchParams.get("path_prefix") || "";
    const publicPathPrefix = requestedPrefix.startsWith("/apps/")
      ? requestedPrefix.replace(/\/$/, "")
      : "/apps/smart-donate";
    const campaignRecords = await prisma.campaign.findMany({
      where: {
        enabled: true,
        ...(shop ? { shop } : {}),
      },
      select: {
        id: true,
        slug: true,
        name: true,
        description: true,
        category: true,
        imageUrl: true,
        shopifyProductId: true,
        shopifyVariantIds: true,
        donationAmounts: true,
        allowOtherAmount: true,
        otherAmountTitle: true,
        displayStyle: true,
        isRecurringEnabled: true,
        targetAmount: true,
        showGoal: true,
        startDate: true,
        endDate: true,
      },
      orderBy: {
        createdAt: "desc",
      },
    });
    const campaigns = campaignRecords.filter((campaign) =>
      isCampaignDateAvailable(campaign.startDate, campaign.endDate, now, shopFormat.timeZone),
    );

    const campaignIds = campaigns.map((c) => c.id);
    const [donationAggregates, roundUpDonationAggregates] = campaignIds.length > 0
      ? await Promise.all([
          prisma.donation.groupBy({
            by: ["campaignId"],
            where: {
              campaignId: { in: campaignIds },
              status: "active",
            },
            _sum: { amount: true },
            _count: { _all: true },
          }),
          prisma.roundUpDonationLog.groupBy({
            by: ["campaignId"],
            where: {
              campaignId: { in: campaignIds },
              status: "active",
            },
            _sum: { donationAmount: true },
            _count: { _all: true },
          }),
        ])
      : [[], []];

    const donationMap: Record<string, { amount: number; count: number }> = {};
    donationAggregates.forEach((agg) => {
      donationMap[agg.campaignId] = {
        amount: agg._sum.amount || 0,
        count: agg._count._all,
      };
    });
    roundUpDonationAggregates.forEach((agg) => {
      if (!agg.campaignId) return;
      const current = donationMap[agg.campaignId] || { amount: 0, count: 0 };
      donationMap[agg.campaignId] = {
        amount: current.amount + (agg._sum.donationAmount || 0),
        count: current.count + agg._count._all,
      };
    });

    const [recurringConfig, planSubscription] = await Promise.all([
      prisma.recurringDonationConfig.findUnique({ where: { shop } }),
      prisma.planSubscription.findUnique({ where: { shop } }),
    ]);

    const plan = (planSubscription?.plan || "basic") as PlanType;
    const showBranding = PLAN_FEATURES[plan]?.showBranding ?? true;
    const canUsePublicCampaignPages = hasActiveSubscription(planSubscription, "canUsePublicCampaignPages");

    return new Response(
      JSON.stringify({
        success: true,
        showBranding,
        currency: shopFormat.currency,
        recurringConfig: recurringConfig ? {
          monthlyPlanId: recurringConfig.monthlyPlanId,
          weeklyPlanId: recurringConfig.weeklyPlanId,
        } : null,
        campaigns: await Promise.all(campaigns.map(async (c) => {
          const totals = donationMap[c.id] || { amount: 0, count: 0 };
          const publicUrl = `https://${shop}${publicPathPrefix}/campaigns/${encodeURIComponent(campaignPublicSlug(c.slug, c.name, c.id))}`;
          return {
            ...c,
            imageUrl: c.imageUrl?.startsWith("data:") && c.imageUrl.length > 32_768 ? null : c.imageUrl,
            publicUrl: canUsePublicCampaignPages ? publicUrl : null,
            qrDataUrl: canUsePublicCampaignPages ? await generateCampaignQrDataUrl(publicUrl, 480) : null,
            targetAmount: c.targetAmount || 0,
            showGoal: c.showGoal || false,
            totalCollected: totals.amount,
            donationCount: totals.count,
            remainingAmount: Math.max(0, (c.targetAmount || 0) - totals.amount),
            completionPercentage: (c.targetAmount && c.targetAmount > 0)
              ? Math.min(100, (totals.amount / c.targetAmount) * 100)
              : 0,
            donationAmounts: (() => {
              try {
                return JSON.parse(c.donationAmounts);
              } catch {
                return [];
              }
            })(),
            shopifyVariantIds: (() => {
              try {
                return JSON.parse(c.shopifyVariantIds);
              } catch {
                return [];
              }
            })(),
          };
        })),
      }),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      }
    );
  } catch (error) {
    console.error("[api.campaigns] Error:", error);
    return new Response(
      JSON.stringify({ success: false, error: "Internal server error" }),
      {
        status: 500,
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*",
        },
      }
    );
  }
};
