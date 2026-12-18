import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { checkProxyRateLimit, storefrontCorsHeaders } from "../utils/rate-limit.server";

const baseHeaders = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store, no-cache, must-revalidate",
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  let shop: string | undefined;
  try {
    const { session } = await authenticate.public.appProxy(request);
    shop = session?.shop;
  } catch (error) {
    console.error("[api.supporters] Proxy Auth Error:", error);
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: baseHeaders });
  }

  const url = new URL(request.url);
  const requestedLimit = Number(url.searchParams.get("limit")) || 12;
  const limit = Math.max(1, Math.min(24, Math.floor(requestedLimit)));
  const campaignId = url.searchParams.get("campaignId");
  if (!shop) {
    return Response.json({ error: "Missing shop" }, { status: 400, headers: baseHeaders });
  }

  const jsonHeaders = {
    ...baseHeaders,
    ...storefrontCorsHeaders(request, shop),
  };

  const rate = checkProxyRateLimit(request, shop, "supporters", 60, 60_000);
  if (!rate.allowed) {
    return Response.json(
      { error: "Too many requests" },
      { status: 429, headers: { ...jsonHeaders, "Retry-After": String(rate.retryAfterSec) } },
    );
  }

  try {
    if (campaignId) {
      const campaign = await db.campaign.findFirst({ where: { id: campaignId, shop, enabled: true }, select: { id: true } });
      if (!campaign) return Response.json({ error: "Campaign not found" }, { status: 404, headers: jsonHeaders });
    }

    const donationWhere = {
      status: "active",
      campaign: campaignId ? { shop, id: campaignId } : { shop },
      OR: [
        { supporterWallConsent: true },
        // Older donation rows predate the consent column. The consent migration
        // backfills those rows from explicitly saved supporter details.
        { supporterName: { not: null, notIn: [""] } },
        { supporterMessage: { not: null, notIn: [""] } },
      ],
    };
    const shopScopedWhere = {
      shop,
      ...(campaignId ? { campaignId } : {}),
      status: "active",
      OR: [
        { supporterWallConsent: true },
        { supporterName: { not: null, notIn: [""] } },
        { supporterMessage: { not: null, notIn: [""] } },
      ],
    };
    const recurringWhere = {
      shop,
      ...(campaignId ? { campaignId } : {}),
      status: "active",
      OR: [
        { supporterWallConsent: true },
        { supporterName: { not: null, notIn: [""] } },
        { supporterMessage: { not: null, notIn: [""] } },
      ],
    };
    const [donationCount, roundUpCount, recurringCount, donations, roundUps, recurring] = await Promise.all([
      db.donation.count({ where: donationWhere }),
      db.roundUpDonationLog.count({ where: shopScopedWhere }),
      db.recurringDonationLog.count({ where: recurringWhere }),
      db.donation.findMany({
        where: donationWhere,
        select: {
          id: true,
          supporterName: true,
          supporterMessage: true,
          isSupporterAnonymous: true,
          supporterWallConsent: true,
          tributeType: true,
          honoreeName: true,
          tributeMessage: true,
          isAnonymous: true,
          amount: true,
          currency: true,
          createdAt: true,
          campaign: { select: { name: true, category: true } },
        },
        orderBy: { createdAt: "desc" },
        take: limit,
      }),
      db.roundUpDonationLog.findMany({
        where: shopScopedWhere,
        select: {
          id: true,
          supporterName: true,
          supporterMessage: true,
          isSupporterAnonymous: true,
          supporterWallConsent: true,
          tributeType: true,
          honoreeName: true,
          tributeMessage: true,
          isAnonymous: true,
          donationAmount: true,
          currency: true,
          createdAt: true,
          campaign: { select: { name: true, category: true } },
        },
        orderBy: { createdAt: "desc" },
        take: limit,
      }),
      db.recurringDonationLog.findMany({
        where: recurringWhere,
        select: {
          id: true,
          supporterName: true,
          supporterMessage: true,
          isSupporterAnonymous: true,
          supporterWallConsent: true,
          tributeType: true,
          honoreeName: true,
          tributeMessage: true,
          isAnonymous: true,
          donationAmount: true,
          currency: true,
          createdAt: true,
          campaignName: true,
          campaignCategory: true,
        },
        orderBy: { createdAt: "desc" },
        take: limit,
      }),
    ]);

    const supporters = [
      ...donations.map((entry) => ({
        id: entry.id,
        name: entry.isSupporterAnonymous ? "Anonymous" : entry.supporterName || "Supporter",
        message: entry.supporterMessage || "",
        tributeType: entry.supporterWallConsent && !entry.isAnonymous ? entry.tributeType : null,
        honoreeName: entry.supporterWallConsent && !entry.isAnonymous ? entry.honoreeName : null,
        tributeMessage: entry.supporterWallConsent && !entry.isAnonymous ? entry.tributeMessage || "" : "",
        campaignName: entry.campaign.name,
        campaignCategory: entry.campaign.category,
        amount: entry.amount,
        currency: entry.currency,
        createdAt: entry.createdAt.toISOString(),
      })),
      ...roundUps.map((entry) => ({
        id: entry.id,
        name: entry.isSupporterAnonymous ? "Anonymous" : entry.supporterName || "Supporter",
        message: entry.supporterMessage || "",
        tributeType: entry.supporterWallConsent && !entry.isAnonymous ? entry.tributeType : null,
        honoreeName: entry.supporterWallConsent && !entry.isAnonymous ? entry.honoreeName : null,
        tributeMessage: entry.supporterWallConsent && !entry.isAnonymous ? entry.tributeMessage || "" : "",
        campaignName: entry.campaign?.name || "",
        campaignCategory: entry.campaign?.category || "",
        amount: entry.donationAmount,
        currency: entry.currency,
        createdAt: entry.createdAt.toISOString(),
      })),
      ...recurring.map((entry) => ({
        id: entry.id,
        name: entry.isSupporterAnonymous ? "Anonymous" : entry.supporterName || "Supporter",
        message: entry.supporterMessage || "",
        tributeType: entry.supporterWallConsent && !entry.isAnonymous ? entry.tributeType : null,
        honoreeName: entry.supporterWallConsent && !entry.isAnonymous ? entry.honoreeName : null,
        tributeMessage: entry.supporterWallConsent && !entry.isAnonymous ? entry.tributeMessage || "" : "",
        campaignName: entry.campaignName || "Recurring donation",
        campaignCategory: entry.campaignCategory || "",
        amount: entry.donationAmount,
        currency: entry.currency,
        createdAt: entry.createdAt.toISOString(),
      })),
    ]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);

    return Response.json({
      supporterCount: supporters.length ? donationCount + roundUpCount + recurringCount : 0,
      supporters,
    }, { headers: jsonHeaders });
  } catch (error) {
    console.error("[api.supporters] Failed to load shop supporters:", error);
    return Response.json({ error: "Unable to load supporters" }, { status: 500, headers: baseHeaders });
  }
};
