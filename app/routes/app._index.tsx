import { useEffect, useState } from "react";

import type {

  ActionFunctionArgs,

  HeadersFunction,

  LoaderFunctionArgs,

} from "react-router";

import { useFetcher, useLoaderData, useNavigate } from "react-router";

import { useAppBridge } from "@shopify/app-bridge-react";
import { ExploreMoreApps } from "../components/ExploreMoreApps";

import { authenticate } from "../shopify.server";

import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import { getShopFormatSettings } from "../utils/shop-format.server";

const goalProgressWidth = (value: number) => (value > 0 ? Math.max(1, Math.min(100, value)) : 0);
const goalProgressLabel = (value: number) => value > 0 && value < 1 ? `${value.toFixed(1)}%` : `${Math.round(value)}%`;

export const loader = async ({ request }: LoaderFunctionArgs) => {

  const { session, admin } = await authenticate.admin(request);

  const shop = session.shop;

  const shopFormat = await getShopFormatSettings(admin, request);


  const last7DaysDate = new Date();
  last7DaysDate.setDate(last7DaysDate.getDate() - 7);

  const [
    presetStats,
    presetLast7Days,
    posTotalAgg,
    posLast7Agg,
    posCountAgg,
    recurringTotalAgg,
    recurringLast7Agg,
    roundupTotalAgg,
    roundupLast7Agg,
    appSettings,
    posSettings,
    roundupSettings,
    campaignsCount,
    subscription
  ] = await Promise.all([
    prisma.donation.aggregate({
      where: { campaign: { shop }, status: "active" },
      _sum: { amount: true }
    }),
    prisma.donation.aggregate({
      where: { campaign: { shop }, createdAt: { gte: last7DaysDate }, status: "active" },
      _sum: { amount: true }
    }),
    // POS aggregates
    prisma.posDonationLog.aggregate({
      where: { shop, status: "active" },
      _sum: { donationAmount: true },
    }),
    prisma.posDonationLog.aggregate({
      where: { shop, status: "active", createdAt: { gte: last7DaysDate } },
      _sum: { donationAmount: true },
    }),
    prisma.posDonationLog.count({
      where: { shop, status: "active" },
    }),
    // Recurring aggregates (exclude one_time)
    prisma.recurringDonationLog.aggregate({
      where: { shop, status: "active", frequency: { not: "one_time" } },
      _sum: { donationAmount: true },
    }),
    prisma.recurringDonationLog.aggregate({
      where: { shop, status: "active", frequency: { not: "one_time" }, createdAt: { gte: last7DaysDate } },
      _sum: { donationAmount: true },
    }),
    // Roundup aggregates
    prisma.roundUpDonationLog.aggregate({
      where: { shop, status: "active" },
      _sum: { donationAmount: true },
    }),
    prisma.roundUpDonationLog.aggregate({
      where: { shop, status: "active", createdAt: { gte: last7DaysDate } },
      _sum: { donationAmount: true },
    }),
    prisma.appSettings.findUnique({ where: { shop } }),
    prisma.posDonationSettings.findUnique({ where: { shop } }),
    prisma.roundUpDonationSettings.findUnique({ where: { shop } }),
    prisma.campaign.count({ where: { shop, enabled: true } }),
    prisma.planSubscription.findUnique({ where: { shop } })
  ]);

  const totalPos = posTotalAgg._sum.donationAmount || 0;
  const last7DaysPos = posLast7Agg._sum.donationAmount || 0;
  const posOrderCountInt = posCountAgg;

  const totalRecurring = recurringTotalAgg._sum.donationAmount || 0;
  const last7DaysRecurring = recurringLast7Agg._sum.donationAmount || 0;

  const totalRoundup = roundupTotalAgg._sum.donationAmount || 0;
  const last7DaysRoundup = roundupLast7Agg._sum.donationAmount || 0;

  const totalPreset = (presetStats._sum.amount || 0);
  const last7DaysPreset = (presetLast7Days._sum.amount || 0);
  const totalImpact = totalPreset + totalPos + totalRoundup + totalRecurring;
  const totalLast7Days = last7DaysPreset + last7DaysPos + last7DaysRoundup + last7DaysRecurring;

  // Donation Goals & Progress for Main Dashboard
  const allShopCampaigns = await prisma.campaign.findMany({
    where: { shop: session.shop },
  });
  const campaignsWithGoals = allShopCampaigns.filter((c: any) => Boolean(c.showGoal) && Number(c.targetAmount) > 0);

  const campaignGoalIds = campaignsWithGoals.map((c) => c.id);
  const [campaignDonationsAgg, campaignRoundUpDonationsAgg] = campaignGoalIds.length > 0
    ? await Promise.all([
        prisma.donation.groupBy({
          by: ["campaignId"],
          where: {
            campaignId: { in: campaignGoalIds },
            status: "active",
          },
          _sum: { amount: true },
        }),
        prisma.roundUpDonationLog.groupBy({
          by: ["campaignId"],
          where: {
            campaignId: { in: campaignGoalIds },
            status: "active",
          },
          _sum: { donationAmount: true },
        }),
      ])
    : [[], []];

  const campaignDonationMap: Record<string, number> = {};
  campaignDonationsAgg.forEach((agg) => {
    campaignDonationMap[agg.campaignId] = agg._sum.amount || 0;
  });
  campaignRoundUpDonationsAgg.forEach((agg) => {
    if (!agg.campaignId) return;
    campaignDonationMap[agg.campaignId] =
      (campaignDonationMap[agg.campaignId] || 0) + (agg._sum.donationAmount || 0);
  });

  const campaignGoalsProgress = campaignsWithGoals.map((c) => {
    const collected = campaignDonationMap[c.id] || 0;
    const target = c.targetAmount || 0;
    const remaining = Math.max(0, target - collected);
    const percentage = target > 0 ? Math.min(100, (collected / target) * 100) : 0;
    return {
      id: c.id,
      name: c.name,
      targetAmount: target,
      totalCollected: collected,
      remainingAmount: remaining,
      completionPercentage: percentage,
    };
  });

  const posGoalProgress = posSettings?.showGoal && (posSettings.targetAmount || 0) > 0 ? {
    targetAmount: posSettings.targetAmount || 0,
    totalCollected: totalPos,
    remainingAmount: Math.max(0, (posSettings.targetAmount || 0) - totalPos),
    completionPercentage: (posSettings.targetAmount || 0) > 0
      ? Math.min(100, (totalPos / (posSettings.targetAmount || 0)) * 100)
      : 0,
  } : null;

  // Count active channels
  let activeChannels = 0;
  if (campaignsCount > 0) activeChannels++;
  if (posSettings?.enabled) activeChannels++;
  if (roundupSettings?.enabled) activeChannels++;

  return {
    enabled: appSettings?.enabled ?? true,
    showOnEmptyCart: appSettings?.showOnEmptyCart ?? false,
    shop: session.shop,
    featuredAppsSeed: Math.floor(Math.random() * 2 ** 31),
    currency: shopFormat.currency,
    locale: shopFormat.locale,
    timeZone: shopFormat.timeZone,
    currentPlan: subscription?.plan ?? "basic",
    isLegacy: subscription?.isLegacy ?? false,
    legacyBannerDismissed: subscription?.legacyBannerDismissed ?? false,
    goals: {
      campaigns: campaignGoalsProgress,
      pos: posGoalProgress,
    },
    stats: {
      totalImpact: totalImpact.toFixed(2),
      totalLast7Days: totalLast7Days.toFixed(2),
      activeChannels: activeChannels,
      preset: {
        total: totalPreset.toFixed(2),
        last7Days: last7DaysPreset.toFixed(2)
      },
      pos: {
        total: totalPos.toFixed(2),
        orderCount: posOrderCountInt,
        last7Days: last7DaysPos.toFixed(2)
      },
      roundup: {
        total: totalRoundup.toFixed(2)
      },
      recurring: {
        total: totalRecurring.toFixed(2)
      }
    }
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {

  const { session, admin } = await authenticate.admin(request);

  const shop = session.shop;

  const formData = await request.formData();

  const intentStr = formData.get("_intent");
  if (intentStr === "dismissLegacyBanner") {
    await prisma.planSubscription.update({
      where: { shop },
      data: { legacyBannerDismissed: true },
    });
    return { status: "success", action: "dismissLegacyBanner" };
  }

  const enabledStr = formData.get("enabled");
  const showOnEmptyCartStr = formData.get("showOnEmptyCart");

  const updateData: any = {};
  if (enabledStr !== null) updateData.enabled = enabledStr === "true";
  if (showOnEmptyCartStr !== null) updateData.showOnEmptyCart = showOnEmptyCartStr === "true";

  await prisma.appSettings.upsert({
    where: { shop },
    update: updateData,
    create: { shop, ...updateData },
  });

  try {
    const appResponse = await admin.graphql(`query { currentAppInstallation { id } }`);
    const appData = await appResponse.json();
    const appId = appData.data.currentAppInstallation.id;

    const metafields = [];
    if (enabledStr !== null) {
      metafields.push({
        ownerId: appId,
        namespace: "common",
        key: "enabled",
        type: "boolean",
        value: enabledStr
      });
    }
    if (showOnEmptyCartStr !== null) {
      metafields.push({
        ownerId: appId,
        namespace: "common",
        key: "show_on_empty_cart",
        type: "boolean",
        value: showOnEmptyCartStr
      });
    }

    if (metafields.length > 0) {
      await admin.graphql(`
        mutation MetafieldsSet($metafields: [MetafieldsSetInput!]!) {
          metafieldsSet(metafields: $metafields) {
            metafields { id }
            userErrors { field message }
          }
        }
      `, {
        variables: { metafields }
      });
    }

  } catch (e) {

    console.error("Error syncing global settings to Metafields:", e);

  }

  return { status: "success" };

};

export default function Index() {

  const loaderData = useLoaderData<typeof loader>();

  const fetcher = useFetcher();

  const shopify = useAppBridge();

  const navigate = useNavigate();

  const currencyCode = loaderData.currency;
  const moneyFormatter = new Intl.NumberFormat(loaderData.locale, {
    style: 'currency',
    currency: currencyCode,
  });

  const [enabled, setEnabled] = useState(loaderData?.enabled ?? true);
  const [showOnEmptyCart, setShowOnEmptyCart] = useState(loaderData?.showOnEmptyCart ?? false);

  useEffect(() => {
    if (fetcher.data?.status === "success") {
      shopify.toast.show("Settings updated successfully");
    }
  }, [fetcher.data, shopify]);

  const toggleStatus = () => {
    const nextEnabled = !enabled;
    setEnabled(nextEnabled);
    const formData = new FormData();
    formData.append("enabled", String(nextEnabled));
    fetcher.submit(formData, { method: "POST" });
  };

  const toggleEmptyCart = () => {
    const nextVal = !showOnEmptyCart;
    setShowOnEmptyCart(nextVal);
    const formData = new FormData();
    formData.append("showOnEmptyCart", String(nextVal));
    fetcher.submit(formData, { method: "POST" });
  };

  const handleContactSupport = () => {
    if (window.Tawk_API?.maximize) {
      window.Tawk_API.maximize();
    } else {
      shopify.toast.show("Support chat is loading...", { duration: 3000 });
    }
  };

  return (
    <s-page>
      <div style={{ paddingBottom: '32px' }}>
        <h1 style={{ fontSize: '28px', fontWeight: 700, margin: 0, paddingBottom: '8px', color: '#1A1C23' }}>Performance Dashboard</h1>
        <s-text color="subdued">Detailed overview of your donation channels and their individual performance.</s-text>
      </div>

      <s-stack direction="block" gap="large">

        {/* --- GLOBAL IMPACT --- */}
        <div style={{ background: 'linear-gradient(135deg, #6C4A79 0%, #4A3454 100%)', color: 'white', padding: '32px', borderRadius: '12px', marginBottom: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', textAlign: 'center' }}>
            <s-stack gap="small">
              <div style={{ color: 'rgba(255,255,255,0.8)', fontSize: '16px', fontWeight: 500 }}>Total Donation Amount</div>
              <div style={{ fontSize: '48px', fontWeight: 800, color: 'white' }}>{moneyFormatter.format(parseFloat(loaderData.stats.totalImpact))}</div>
            </s-stack>
          </div>
        </div>


        {/* --- PERFORMANCE CARDS --- */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '20px' }}>

          {/* PRESET STATS */}
          <div style={{ borderTop: '4px solid #008060', borderRadius: '12px' }}>
            <s-box padding="large" background="base" borderWidth="base" borderRadius="large" borderColor="base">
              <s-stack gap="base">
                <s-text type="strong">Preset Donation</s-text>
                <div style={{ background: '#F9FAFB', padding: '32px 24px', borderRadius: '8px', textAlign: 'center' }}>
                  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'baseline', gap: '6px' }}>
                    <span style={{ fontSize: '22px', fontWeight: 700, color: '#1A1C23' }}>{moneyFormatter.format(parseFloat(loaderData.stats.preset.total))}</span>
                  </div>
                </div>
                <s-button full-width variant="secondary" onClick={() => navigate("/app/preset-donation")}>View details</s-button>
              </s-stack>
            </s-box>
          </div>

          {/* POS STATS */}
          <div style={{ borderTop: '4px solid #D82C0D', borderRadius: '12px' }}>
            <s-box padding="large" background="base" borderWidth="base" borderRadius="large" borderColor="base">
              <s-stack gap="base">
                <s-text type="strong">Portion of Sale</s-text>
                <div style={{ background: '#F9FAFB', padding: '32px 24px', borderRadius: '8px', textAlign: 'center' }}>
                  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'baseline', gap: '6px' }}>
                    <span style={{ fontSize: '22px', fontWeight: 700, color: '#1A1C23' }}>{moneyFormatter.format(parseFloat(loaderData.stats.pos.total))}</span>
                  </div>
                </div>
                <s-button full-width variant="secondary" onClick={() => navigate("/app/portion-sale")}>View details</s-button>
              </s-stack>
            </s-box>
          </div>

          {/* ROUNDUP STATS */}
          <div style={{ borderTop: '4px solid #965A00', borderRadius: '12px' }}>
            <s-box padding="large" background="base" borderWidth="base" borderRadius="large" borderColor="base">
              <s-stack gap="base">
                <s-text type="strong">Round-Up Donation</s-text>
                <div style={{ background: '#F9FAFB', padding: '32px 24px', borderRadius: '8px', textAlign: 'center' }}>
                  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'baseline', gap: '6px' }}>
                    <span style={{ fontSize: '22px', fontWeight: 700, color: '#1A1C23' }}>{moneyFormatter.format(parseFloat(loaderData.stats.roundup.total))}</span>
                  </div>
                </div>
                <s-button full-width variant="secondary" onClick={() => navigate("/app/roundup")}>View details</s-button>
              </s-stack>
            </s-box>
          </div>

          {/* RECURRING STATS */}
          <div style={{ borderTop: '4px solid #6C4A79', borderRadius: '12px' }}>
            <s-box padding="large" background="base" borderWidth="base" borderRadius="large" borderColor="base">
              <s-stack gap="base">
                <s-text type="strong">Recurring Donation</s-text>
                <div style={{ background: '#F9FAFB', padding: '32px 24px', borderRadius: '8px', textAlign: 'center' }}>
                  <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'baseline', gap: '6px' }}>
                    <span style={{ fontSize: '22px', fontWeight: 700, color: '#1A1C23' }}>{moneyFormatter.format(parseFloat(loaderData.stats.recurring?.total || "0"))}</span>
                  </div>
                </div>
                <s-button full-width variant="secondary" onClick={() => navigate("/app/recurring-subscriptions")}>View details</s-button>
              </s-stack>
            </s-box>
          </div>
        </div>

        {/* --- DONATION GOALS & PROGRESS --- */}
        <s-box padding="large" background="base" borderWidth="base" borderRadius="large" borderColor="base">
          <s-stack gap="base">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <s-text type="strong">Donation Goals & Progress</s-text>
                <div style={{ fontSize: '13px', color: '#6D7175', marginTop: '2px' }}>
                  Real-time tracking of targets, collected amounts, and progress bars for Campaign and Portion of Sale donations.
                </div>
              </div>
            </div>

            {(!loaderData.goals?.campaigns?.length && !loaderData.goals?.pos) ? (
              <div style={{ padding: '24px', textAlign: 'center', background: '#F9FAFB', borderRadius: '8px', border: '1px dashed #DFE3E8' }}>
                <s-text color="subdued">No active donation goals configured. Set targets for your Campaigns or Portion of Sale donations to motivate donors and display progress bars.</s-text>
                <div style={{ marginTop: '12px', display: 'flex', gap: '10px', justifyContent: 'center' }}>
                  <s-button variant="secondary" onClick={() => navigate("/app/preset-donation")}>Manage Campaigns</s-button>
                  <s-button variant="secondary" onClick={() => navigate("/app/portion-sale")}>Portion of Sale</s-button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                {/* Campaign Goals */}
                {loaderData.goals?.campaigns?.map((c: any) => (
                  <div key={c.id} style={{ padding: '16px', background: '#F9FAFB', borderRadius: '8px', border: '1px solid #E1E3E5' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <s-badge tone="info">Campaign</s-badge>
                        <span style={{ fontWeight: 600, fontSize: '14px', color: '#1A1C23' }}>{c.name}</span>
                      </div>
                      <span style={{ fontSize: '13px', fontWeight: 700, color: '#008060' }}>{goalProgressLabel(c.completionPercentage)} Achieved</span>
                    </div>

                    <div style={{ width: '100%', height: '10px', background: '#E1E3E5', borderRadius: '5px', overflow: 'hidden', marginBottom: '8px' }}>
                      <div style={{ width: `${goalProgressWidth(c.completionPercentage)}%`, height: '100%', background: '#008060', borderRadius: '5px', transition: 'width 0.4s ease' }} />
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#6D7175' }}>
                      <span>Target: <strong>{moneyFormatter.format(c.targetAmount)}</strong></span>
                      <span>Collected: <strong style={{ color: '#008060' }}>{moneyFormatter.format(c.totalCollected)}</strong></span>
                      <span>Remaining: <strong>{moneyFormatter.format(c.remainingAmount)}</strong></span>
                    </div>
                  </div>
                ))}

                {/* POS Goal */}
                {loaderData.goals?.pos && (
                  <div style={{ padding: '16px', background: '#F9FAFB', borderRadius: '8px', border: '1px solid #E1E3E5' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <s-badge tone="warning">Portion of Sale</s-badge>
                        <span style={{ fontWeight: 600, fontSize: '14px', color: '#1A1C23' }}>Storewide Portion of Sale Goal</span>
                      </div>
                      <span style={{ fontSize: '13px', fontWeight: 700, color: '#6C4A79' }}>{goalProgressLabel(loaderData.goals.pos.completionPercentage)} Achieved</span>
                    </div>

                    <div style={{ width: '100%', height: '10px', background: '#E1E3E5', borderRadius: '5px', overflow: 'hidden', marginBottom: '8px' }}>
                      <div style={{ width: `${goalProgressWidth(loaderData.goals.pos.completionPercentage)}%`, height: '100%', background: 'linear-gradient(90deg, #6C4A79 0%, #8e629e 100%)', borderRadius: '5px', transition: 'width 0.4s ease' }} />
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#6D7175' }}>
                      <span>Target: <strong>{moneyFormatter.format(loaderData.goals.pos.targetAmount)}</strong></span>
                      <span>Collected: <strong style={{ color: '#6C4A79' }}>{moneyFormatter.format(loaderData.goals.pos.totalCollected)}</strong></span>
                      <span>Remaining: <strong>{moneyFormatter.format(loaderData.goals.pos.remainingAmount)}</strong></span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </s-stack>
        </s-box>

        {/* --- GLOBAL CONTROL --- */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px' }}>
          <s-box padding="large" background="base" borderWidth="base" borderRadius="large" borderColor="base">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <s-stack gap="base">
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <s-text type="strong">Global App Status</s-text>
                  <s-badge tone={enabled ? "success" : "warning"}>{enabled ? "Enabled" : "Paused"}</s-badge>
                </div>
                <s-text color="subdued">
                  {enabled
                    ? "Your donation widgets are currently visible and active on your storefront."
                    : "All donation features are currently hidden. Enable to resume collecting contributions."}
                </s-text>
              </s-stack>
              <s-button variant={enabled ? "secondary" : "primary"} onClick={toggleStatus}>
                {enabled ? "Disable All" : "Enable All"}
              </s-button>
            </div>
          </s-box>

          <s-box padding="large" background="base" borderWidth="base" borderRadius="large" borderColor="base">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <s-stack gap="base">
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <s-text type="strong">Display Settings</s-text>
                  <s-badge tone={showOnEmptyCart ? "info" : undefined}>{showOnEmptyCart ? "Always Visible" : "Smart Hidden"}</s-badge>
                </div>
                <s-text color="subdued">
                  {showOnEmptyCart
                    ? "Donation blocks are always visible, even when the cart is empty."
                    : "Donation blocks are automatically hidden when the cart has 0 items."}
                </s-text>
              </s-stack>
              <s-button variant={showOnEmptyCart ? "secondary" : "primary"} onClick={toggleEmptyCart}>
                {showOnEmptyCart ? "Hide on Empty Cart" : "Show on Empty Cart"}
              </s-button>
            </div>
          </s-box>
        </div>

        {/* --- CURRENT PLAN --- */}
        {loaderData.isLegacy && (
          <div style={{
            padding: "16px 20px",
            background: "#fff8e6",
            border: "1px solid #ffe08a",
            borderRadius: "12px",
            color: "#8a5300",
            fontSize: "14px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between"
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
              <span style={{ fontSize: "20px" }}>⚠️</span>
              <div>
                <strong style={{ color: "#5c3700", display: "block", marginBottom: "2px" }}>
                  {(loaderData.currentPlan === "basic" || loaderData.currentPlan === "basic_legacy")
                    ? "Legacy Basic Plan ($1.99/mo)"
                    : "Legacy Pro Plan ($9.99/mo)"}
                </strong>
                <span>
                  {(loaderData.currentPlan === "basic" || loaderData.currentPlan === "basic_legacy")
                    ? "You're on a legacy plan at $1.99/month with email. You can keep it or switch to our new plans."
                    : "Price drop to $9.00 available. Switch anytime."}
                </span>
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
              <s-button variant="secondary" onClick={() => navigate("/app/pricing")}>View Plans</s-button>
            </div>
          </div>
        )}

        <s-box padding="large" background="base" borderWidth="base" borderRadius="large" borderColor="base">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <s-stack gap="base">
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <s-text type="strong">Current Pricing Plan</s-text>
                <s-badge tone="info">
                  {loaderData.isLegacy
                    ? ((loaderData.currentPlan === "basic" || loaderData.currentPlan === "basic_legacy")
                      ? "Legacy Basic - $1.99/mo"
                      : "Legacy Pro - $9.99/mo")
                    : ((!loaderData.currentPlan || loaderData.currentPlan === "basic") ? "Free" : loaderData.currentPlan.charAt(0).toUpperCase() + loaderData.currentPlan.slice(1))}
                </s-badge>
              </div>
              <s-text color="subdued">
                {loaderData.isLegacy ? (
                  (loaderData.currentPlan === "basic" || loaderData.currentPlan === "basic_legacy")
                    ? "You are currently on the legacy Basic plan at $1.99/month with email functionality."
                    : "You are currently on the legacy Pro plan at $9.99/month. Price drop to $9.00/month is available."
                ) : loaderData.currentPlan === "pro" ? (
                  "You are currently on the Pro plan, which includes all available features."
                ) : (
                  `You are currently on the ${(!loaderData.currentPlan || loaderData.currentPlan === "basic") ? "Free" : loaderData.currentPlan.charAt(0).toUpperCase() + loaderData.currentPlan.slice(1)} plan. Upgrade to unlock more features.`
                )}
              </s-text>
            </s-stack>
            <s-button variant="secondary" onClick={() => navigate('/app/pricing')}>
              View Plans
            </s-button>
          </div>
        </s-box>

        {/* --- EXPLORE MORE APPS (reusable component) --- */}
        <ExploreMoreApps
          currentAppHandle="smart-donate-recurring-receipt"
          seed={loaderData.featuredAppsSeed}
        />

        {/* --- CHANNELS --- */}
        <s-stack gap="base">
          <div style={{ paddingBottom: '8px' }}>
            <s-stack gap="small">
              <s-text type="strong">Giving Channels</s-text>
              <s-text color="subdued">Configure how your customers contribute to your causes.</s-text>
            </s-stack>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '20px' }}>

            {/* PRESET */}
            <s-box padding="large" background="base" borderWidth="base" borderRadius="large" borderColor="base">
              <s-stack gap="base">
                <div style={{ background: '#E3F1DF', width: '44px', height: '44px', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <svg viewBox="0 0 20 20" style={{ width: '22px', fill: '#008060' }}><path d="M10 18.25a.75.75 0 0 1-.53-.22l-6.8-6.73a4.52 4.52 0 0 1 0-6.4 4.5 4.5 0 0 1 6.36 0L10 5.86l.97-.96a4.5 4.5 0 0 1 6.36 0 4.52 4.52 0 0 1 0 6.4l-6.8 6.73a.75.75 0 0 1-.53.22Z" /></svg>
                </div>
                <s-stack gap="base">
                  <s-text type="strong">Preset Donations</s-text>
                  <s-text color="subdued">Customers choose fixed amounts from your predefined list.</s-text>
                </s-stack>
                <div style={{ marginTop: '12px' }}>
                  <s-stack gap="small">
                    <s-button full-width variant="primary" onClick={() => navigate("/app/preset-donation")}>Manage Settings</s-button>
                    <s-button full-width variant="secondary" onClick={() => navigate("/app/preset-donation?tab=configuration")}>Configure Theme</s-button>
                  </s-stack>
                </div>
              </s-stack>
            </s-box>

            {/* POS */}
            <s-box padding="large" background="base" borderWidth="base" borderRadius="large" borderColor="base">
              <s-stack gap="base">
                <div style={{ background: '#FCEBE3', width: '44px', height: '44px', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <svg viewBox="0 0 20 20" style={{ width: '22px', fill: '#D82C0D' }}><path d="M7 14.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm6-6a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm1.28-4.78a.75.75 0 0 1 0 1.06l-10 10a.75.75 0 0 1-1.06-1.06l10-10a.75.75 0 0 1 1.06 0Z" /></svg>
                </div>
                <s-stack gap="base">
                  <s-text type="strong">Portion of Sale</s-text>
                  <s-text color="subdued">Donate a fixed amount or percentage from every order to your cause.</s-text>
                </s-stack>
                <div style={{ marginTop: '12px' }}>
                  <s-stack gap="small">
                    <s-button full-width variant="primary" onClick={() => navigate("/app/portion-sale")}>Manage Settings</s-button>
                    <s-button full-width variant="secondary" onClick={() => navigate("/app/portion-sale?tab=configuration")}>Configure Theme</s-button>
                  </s-stack>
                </div>
              </s-stack>
            </s-box>

            {/* ROUNDUP */}
            <s-box padding="large" background="base" borderWidth="base" borderRadius="large" borderColor="base">
              <s-stack gap="base">
                <div style={{ background: '#FFF4E5', width: '44px', height: '44px', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <svg viewBox="0 0 20 20" style={{ width: '22px', fill: '#965A00' }}><path d="M10 2c-3.5 0-6.5 1.5-6.5 3.5s3 3.5 6.5 3.5 6.5-1.5 6.5-3.5-3-3.5-6.5-3.5Zm0 12c-3.5 0-6.5-1.5-6.5-3.5v-2.26c1.61 1.07 3.93 1.76 6.5 1.76s4.89-.69 6.5-1.76v2.26c0 2-3 3.5-6.5 3.5Zm0 4c-3.5 0-6.5-1.5-6.5-3.5v-2.26c1.61 1.07 3.93 1.76 6.5 1.76s4.89-.69 6.5-1.76v2.26c0 2-3 3.5-6.5 3.5Z" /></svg>
                </div>
                <s-stack gap="base">
                  <s-text type="strong">Round-Up Donation</s-text>
                  <s-text color="subdued">Round up the cart total and donate the spare change to your cause.</s-text>
                </s-stack>
                <div style={{ marginTop: '12px' }}>
                  <s-stack gap="small">
                    <s-button full-width variant="primary" onClick={() => navigate("/app/roundup")}>Manage Settings</s-button>
                    <s-button full-width variant="secondary" onClick={() => navigate("/app/roundup?tab=integration")}>Configure Theme</s-button>
                  </s-stack>
                </div>
              </s-stack>
            </s-box>

          </div>
        </s-stack>

        {/* --- SUPPORT --- */}
        <s-box padding="large" background="base" borderWidth="base" borderRadius="large" borderColor="base">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ maxWidth: '600px' }}>
              <s-stack gap="base">
                <div style={{ background: '#EBEBEB', padding: '4px 12px', borderRadius: '100px', display: 'inline-block', fontSize: '11px', fontWeight: 700 }}>EXPERT ASSISTANCE</div>
                <div style={{ fontSize: '18px', fontWeight: 700 }}>Need custom integration or business strategy?</div>
                <s-text color="subdued">Our dedicated impact consultants are available to help you with store setup, technical integration, and donation strategy at no extra cost.</s-text>
                <div style={{ marginTop: '12px' }}>
                  <s-button variant="primary" onClick={handleContactSupport}>Contact Support</s-button>
                </div>
              </s-stack>
            </div>
            <div style={{ textAlign: 'center', background: '#F9FAFB', padding: '24px', borderRadius: '16px', border: '1px solid #F1F2F3', marginLeft: '20px' }}>
              <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="#6C4A79" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ marginBottom: '12px' }}>
                <path d="M4 13v-2a8 8 0 0 1 16 0v2" />
                <path d="M4 13a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2h2v-6H4Z" />
                <path d="M20 13a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-2v-6h2Z" />
                <path d="M18 19a4 4 0 0 1-4 4h-2" />
              </svg>
              <div style={{ fontWeight: 700, fontSize: '14px', color: '#1A1C23' }}>Rapid Support</div>
            </div>
          </div>
        </s-box>


      </s-stack>
    </s-page>


  );

}

export const headers: HeadersFunction = (headersArgs) => {

  return boundary.headers(headersArgs);

};
