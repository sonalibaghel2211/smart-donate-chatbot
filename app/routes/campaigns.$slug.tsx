import { useState } from "react";
import type { LoaderFunctionArgs } from "react-router";
import { redirect, useLoaderData } from "react-router";
import { authenticate, unauthenticated } from "../shopify.server";
import prisma from "../db.server";
import { isCampaignDateAvailable } from "../utils/campaign-dates";
import { generateCampaignQrDataUrl } from "../utils/campaign-qr.server";
import { getShopFormatSettings } from "../utils/shop-format.server";
import { campaignPublicSlug } from "../utils/campaign-public-slug";
import { hasActiveSubscription } from "../utils/features";
// Imported as a URL (not a side-effect import): this page is served through the
// Shopify app proxy on the *store's* domain, so React Router's root-relative
// /assets/... links resolved to the store root and 404'd. The stylesheet is
// rendered below under the app proxy prefix instead
// (https://<shop>/apps/smart-donate/assets/...), which the proxy forwards to
// the app's /assets/... — same origin as the page, so always https.
import publicCampaignCssUrl from "../styles/public-campaign.css?url";

// Server-render only. The React client bundle cannot run behind the app proxy:
// the proxied browser path (/apps/smart-donate/campaigns/...) does not match
// this route, so hydration would fail. All interactivity is handled by the
// inline script and campaign-public.js.
export const handle = { hydrate: false };

export async function loader({ request, params }: LoaderFunctionArgs) {
  let shop: string;
  try {
    const { session } = await authenticate.public.appProxy(request);
    shop = session?.shop || "";
  } catch {
    throw new Response("Not found", { status: 404 });
  }
  if (!shop || !params.slug) throw new Response("Not found", { status: 404 });
  const planSubscription = await prisma.planSubscription.findUnique({ where: { shop } });
  if (!hasActiveSubscription(planSubscription, "canUsePublicCampaignPages")) {
    throw new Response("Not found", { status: 404 });
  }
  const requestUrl = new URL(request.url);
  const appProxyPrefix = requestUrl.searchParams.get("path_prefix");
  const publicPathPrefix = appProxyPrefix?.startsWith("/apps/") ? appProxyPrefix : "/apps/smart-donate";
  const { admin } = await unauthenticated.admin(shop);
  const format = await getShopFormatSettings(admin, request);
  let campaign = await prisma.campaign.findFirst({
    where: { shop, enabled: true, OR: [{ slug: params.slug }, { id: params.slug }] },
    select: {
      id: true, name: true, slug: true, description: true, category: true, imageUrl: true,
      videoUrl: true, donationAmounts: true, allowOtherAmount: true, otherAmountTitle: true,
      shopifyVariantIds: true, isRecurringEnabled: true,
      targetAmount: true, showGoal: true, startDate: true, endDate: true,
    },
  });
  if (!campaign) {
    const candidates = await prisma.campaign.findMany({
      where: { shop, enabled: true },
      select: { id: true, name: true, slug: true },
    });
    const match = candidates.find((candidate) => campaignPublicSlug(candidate.slug, candidate.name, candidate.id) === params.slug);
    if (match) {
      campaign = await prisma.campaign.findFirst({
        where: { shop, enabled: true, id: match.id },
        select: {
          id: true, name: true, slug: true, description: true, category: true, imageUrl: true,
          videoUrl: true, donationAmounts: true, allowOtherAmount: true, otherAmountTitle: true,
          shopifyVariantIds: true, isRecurringEnabled: true,
          targetAmount: true, showGoal: true, startDate: true, endDate: true,
        },
      });
    }
  }
  if (!campaign || !isCampaignDateAvailable(campaign.startDate, campaign.endDate, new Date(), format.timeZone)) {
    throw new Response("Not found", { status: 404 });
  }
  const canonicalSlug = campaignPublicSlug(campaign.slug, campaign.name, campaign.id);
  if (params.slug !== canonicalSlug) {
    throw redirect(`${publicPathPrefix}/campaigns/${encodeURIComponent(canonicalSlug)}`);
  }
  const publicUrl = `https://${shop}${publicPathPrefix}/campaigns/${encodeURIComponent(canonicalSlug)}`;
  const [donations, roundUps, recurringConfig] = await Promise.all([
    prisma.donation.aggregate({ where: { campaignId: campaign.id, status: "active" }, _sum: { amount: true } }),
    prisma.roundUpDonationLog.aggregate({ where: { campaignId: campaign.id, status: "active" }, _sum: { donationAmount: true } }),
    prisma.recurringDonationConfig.findUnique({ where: { shop } }),
  ]);
  let amounts: string[] = [];
  try { amounts = JSON.parse(campaign.donationAmounts); } catch { amounts = []; }
  let variantIds: string[] = [];
  try { variantIds = JSON.parse(campaign.shopifyVariantIds); } catch { variantIds = []; }
  let qrDataUrl = "";
  try {
    qrDataUrl = await generateCampaignQrDataUrl(publicUrl, 480);
  } catch (error) {
    console.error("Could not generate campaign QR code", error);
  }
  return {
    campaign: { ...campaign, donationAmounts: amounts, shopifyVariantIds: variantIds },
    currency: format.currency,
    collected: (donations._sum.amount || 0) + (roundUps._sum.donationAmount || 0),
    publicUrl,
    qrDataUrl,
    // Asset base under the app proxy, e.g. "/apps/smart-donate". Using
    // request.url's origin here produced http:// URLs behind the reverse proxy
    // (blocked as mixed content).
    assetBase: publicPathPrefix,
    recurringConfig: recurringConfig ? {
      monthlyPlanId: recurringConfig.monthlyPlanId?.split("/").pop() || null,
      weeklyPlanId: recurringConfig.weeklyPlanId?.split("/").pop() || null,
    } : null,
  };
}

function videoEmbed(url: string) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === "youtu.be") return `https://www.youtube-nocookie.com/embed/${parsed.pathname.slice(1)}`;
    if (["youtube.com", "www.youtube.com", "m.youtube.com"].includes(parsed.hostname)) {
      const id = parsed.searchParams.get("v") || parsed.pathname.match(/\/embed\/([^/]+)/)?.[1];
      return id ? `https://www.youtube-nocookie.com/embed/${id}` : null;
    }
    if (["vimeo.com", "www.vimeo.com"].includes(parsed.hostname)) {
      const id = parsed.pathname.match(/\/(\d+)/)?.[1];
      return id ? `https://player.vimeo.com/video/${id}` : null;
    }
  } catch { /* Invalid or unsupported URL */ }
  return null;
}

export default function PublicCampaignPage() {
  const { campaign, currency, collected, publicUrl, qrDataUrl, recurringConfig, assetBase } = useLoaderData<typeof loader>();
  const goal = Number(campaign.targetAmount || 0);
  const progress = goal > 0 ? Math.min(100, (collected / goal) * 100) : 0;
  const progressLabel = progress > 0 && progress < 1 ? `${progress.toFixed(1)}%` : `${Math.round(progress)}%`;
  const progressWidth = progress > 0 ? Math.max(1, progress) : 0;
  const embed = campaign.videoUrl ? videoEmbed(campaign.videoUrl) : null;
  const money = (value: number) =>
    new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: Number.isInteger(value) ? 0 : 2,
    }).format(value);

  const amountOptions = campaign.donationAmounts.flatMap((amount, index) => {
    const rawVariantId = campaign.shopifyVariantIds[index];
    if (!rawVariantId) return [];
    const variantId = String(rawVariantId).split("/").pop() || "";
    return [{ amount: String(amount), variantId }];
  });

  const customVariantId = amountOptions.find((option) => Number(option.amount) === 1)?.variantId;
  const presetOptions = amountOptions.filter((option) => !campaign.allowOtherAmount || Number(option.amount) !== 1);
  const displayPresets = presetOptions.length > 0 ? presetOptions : amountOptions;
  const initialVariantId = displayPresets[0]?.variantId || customVariantId || "";

  const [selectedVariantId] = useState<string>(initialVariantId);
  const [isCustom] = useState<boolean>(!displayPresets.length && Boolean(customVariantId));
  const [customQuantity] = useState<number>(25);
  const [tributeType, setTributeType] = useState("");

  const currentPreset = amountOptions.find((o) => o.variantId === selectedVariantId);
  const selectedAmountLabel = isCustom
    ? money(customQuantity)
    : currentPreset
    ? money(Number(currentPreset.amount))
    : "";

  return (
    <main className="public-campaign-page">
      <link rel="stylesheet" href={`${assetBase}${publicCampaignCssUrl}`} />
      <div className="public-campaign-layout">
        {/* Main Column */}
        <div className="public-campaign-main-col">
          {/* Headings - matching exact font, hierarchy and classes */}
          <div className="w-full public-campaign-header">
            <h1 className="text-black font-semibold text-3xl md:text-4xl public-campaign-title">
              {campaign.name}
            </h1>
            {campaign.category && (
              <h2 className="text-black mt-2 md:text-lg leading-6 md:leading-normal ml-px public-campaign-subtitle">
                {campaign.category}
              </h2>
            )}
          </div>

          {/* Mast / Media */}
          <div className="public-campaign-hero">
            {embed ? (
              <iframe
                title={`${campaign.name} video`}
                src={embed}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              />
            ) : campaign.imageUrl ? (
              <img src={campaign.imageUrl} alt={campaign.name} />
            ) : (
              <div className="public-campaign-hero-placeholder" aria-hidden="true">
                ♥
              </div>
            )}
          </div>

          {/* Story Card */}
          <article className="public-campaign-story-card">
            <div className="public-campaign-story-tab-heading">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path>
                <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>
              </svg>
              About this campaign
            </div>
            <div className="public-campaign-description">
              {campaign.description}
            </div>
            {embed && campaign.imageUrl && (
              <div className="public-campaign-inline-video">
                <img src={campaign.imageUrl} alt={`${campaign.name} visual`} />
              </div>
            )}
          </article>

          {/* Share & QR Code Card */}
          <section className="public-campaign-share" aria-labelledby="campaign-share-heading">
            <div className="public-campaign-share-copy">
              <h2 id="campaign-share-heading">Share this campaign</h2>
              <p>
                Scan the QR code or share this link to inspire others to support {campaign.name}.
              </p>
              <div className="public-campaign-share-input-row">
                <input
                  className="public-campaign-share-url-input"
                  aria-label="Public campaign URL"
                  readOnly
                  value={publicUrl}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <button className="public-campaign-copy-btn" type="button" data-copy-public-url>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                  </svg>
                  Copy link
                </button>
              </div>
            </div>
            {qrDataUrl ? (
              <div className="public-campaign-share-qr">
                <img src={qrDataUrl} alt={`QR code linking to ${campaign.name} donation page`} />
                <a href={qrDataUrl} download={`${campaign.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-donation-qr.png`}>
                  Download QR
                </a>
              </div>
            ) : (
              <p aria-live="polite">QR code is temporarily unavailable.</p>
            )}
          </section>
        </div>

        {/* Sidebar Column: Sticky Donation Card */}
        <aside className="public-campaign-sidebar-col">
          <div className="public-campaign-form-card">
            {/* Goal & Progress Display */}
            {campaign.showGoal && goal > 0 && (
              <div className="public-campaign-goal">
                <div className="public-campaign-goal-stats">
                  <div className="public-campaign-raised-amount">{money(collected)}</div>
                  <div className="public-campaign-goal-target">
                  {progressLabel} of <strong>{money(goal)}</strong> goal
                  </div>
                </div>
                <div
                  className="public-campaign-goal-track"
                  role="progressbar"
                  aria-valuenow={progress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div className="public-campaign-goal-fill" style={{ width: `${progressWidth}%` }} />
                </div>
                <div className="public-campaign-goal-meta">
                  <span className="public-campaign-impact-badge">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
                    </svg>
                    Direct Impact · 100% goes to campaign
                  </span>
                </div>
              </div>
            )}

            <h2 className="public-campaign-section-title">Support this campaign</h2>

            <form method="post" action="/cart/add" className="public-campaign-form">
              <input type="hidden" name="return_to" value="/checkout" />
              <input type="hidden" name="properties[Campaign ID]" value={campaign.id} />
              <input type="hidden" name="properties[Donation Campaign]" value={campaign.name} />
              <input type="hidden" name="properties[Donation Frequency]" value="one_time" />

              {/* Recurring Donation Frequency Tabs */}
              {campaign.isRecurringEnabled && (recurringConfig?.monthlyPlanId || recurringConfig?.weeklyPlanId) && (
                <div className="public-campaign-frequency-section">
                  <div className="public-campaign-section-label">Donation frequency</div>
                  <div className="public-campaign-frequency-tabs" role="radiogroup" aria-label="Donation frequency">
                    <label className="public-campaign-freq-btn active">
                      <input
                        type="radio"
                        name="selling_plan"
                        value=""
                        defaultChecked
                      />
                      <span>One-time</span>
                    </label>
                    {recurringConfig.monthlyPlanId && (
                      <label className="public-campaign-freq-btn">
                        <input
                          type="radio"
                          name="selling_plan"
                          value={recurringConfig.monthlyPlanId}
                        />
                        <span>Monthly</span>
                      </label>
                    )}
                    {recurringConfig.weeklyPlanId && (
                      <label className="public-campaign-freq-btn">
                        <input
                          type="radio"
                          name="selling_plan"
                          value={recurringConfig.weeklyPlanId}
                        />
                        <span>Weekly</span>
                      </label>
                    )}
                  </div>
                </div>
              )}

              {/* Amount Selection Buttons */}
              <div className="public-campaign-amount-section">
                <div className="public-campaign-section-label">Select donation amount</div>
                <div className="public-campaign-amount-grid">
                  {displayPresets.map((option, idx) => {
                    const isSelected = !isCustom && (selectedVariantId === option.variantId || (!selectedVariantId && idx === 0));
                    return (
                      <button
                        key={`${option.amount}-${option.variantId}`}
                        type="button"
                        className={`public-campaign-amount-btn ${isSelected ? "selected" : ""}`}
                        data-variant-id={option.variantId}
                        data-amount-value={option.amount}
                        data-is-custom="false"
                      >
                        {money(Number(option.amount))}
                      </button>
                    );
                  })}
                  {campaign.allowOtherAmount && customVariantId && (
                    <button
                      type="button"
                      className={`public-campaign-amount-btn public-campaign-custom-btn ${isCustom ? "selected" : ""}`}
                      data-variant-id={customVariantId}
                      data-is-custom="true"
                    >
                      {campaign.otherAmountTitle || "Other"}
                    </button>
                  )}
                </div>

                {/* Hidden input keeping active variant in sync for checkout */}
                <input type="hidden" name="id" id="public-campaign-selected-id" value={selectedVariantId} />

                {/* Always render custom amount input box in DOM so vanilla JS toggles without React */}
                {campaign.allowOtherAmount && customVariantId && (
                  <div
                    className="public-campaign-custom-input-box"
                    id="public-campaign-custom-box"
                    style={{ display: isCustom ? "block" : "none" }}
                  >
                    <label htmlFor="custom-donation-quantity" className="public-campaign-sublabel">
                      Enter custom amount ({currency})
                    </label>
                    <div className="public-campaign-currency-input-wrap">
                      <span className="public-campaign-currency-prefix">$</span>
                      <input
                        id="custom-donation-quantity"
                        name={isCustom ? "quantity" : "_disabled_quantity"}
                        type="number"
                        min="1"
                        step="1"
                        defaultValue={customQuantity || 25}
                        className="public-campaign-custom-input"
                      />
                    </div>
                    <span className="public-campaign-input-hint">
                      Enter any whole-dollar amount you wish to contribute.
                    </span>
                  </div>
                )}
                <input
                  type="hidden"
                  name={isCustom ? "_disabled_preset_quantity" : "quantity"}
                  id="public-campaign-preset-qty"
                  value="1"
                />
              </div>

              {/* Supporter Wall Dedication Disclosure */}
              <details className="public-campaign-disclosure" open>
                <summary>
                  <span className="public-campaign-disclosure-summary-text">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
                      <circle cx="12" cy="7" r="4"></circle>
                    </svg>
                    Supporter Wall message (optional)
                  </span>
                  <span className="public-campaign-disclosure-chevron">▼</span>
                </summary>
                <div className="public-campaign-disclosure-content">
                  <p>Leave a personal note with your gift to be shown on the public Supporter Wall.</p>
                  <label className="public-campaign-field">
                    Your name
                    <input
                      name="properties[Supporter Name]"
                      type="text"
                      maxLength={191}
                      autoComplete="name"
                      placeholder="E.g. Sarah Jenkins"
                    />
                  </label>
                  <label className="public-campaign-field">
                    Your message
                    <textarea
                      name="properties[Supporter Message]"
                      maxLength={500}
                      rows={3}
                      placeholder="Words of encouragement..."
                    />
                  </label>
                  <label className="public-campaign-checkbox-label" style={{ fontWeight: 600 }}>
                    <input type="checkbox" name="properties[Supporter Wall Consent]" value="true" />
                    I’m happy to share my name, message, and any tribute details on the public Supporter Wall.
                  </label>
                  <label className="public-campaign-checkbox-label">
                    <input type="checkbox" name="properties[Anonymous on Supporter Wall]" value="true" />
                    Display my message anonymously.
                  </label>
                </div>
              </details>

              {/* Tribute Dedication Disclosure */}
              <details className="public-campaign-disclosure">
                <summary>
                  <span className="public-campaign-disclosure-summary-text">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
                    </svg>
                    Dedicate this donation (optional)
                  </span>
                  <span className="public-campaign-disclosure-chevron">▼</span>
                </summary>
                <div className="public-campaign-disclosure-content">
                  <label className="public-campaign-field">
                    Tribute type
                    <input type="hidden" name="properties[Tribute Type]" value={tributeType} />
                    <span className="public-campaign-tribute-options" role="group" aria-label="Tribute type">
                      {[
                        { value: "", label: "No tribute" },
                        { value: "In Honor Of", label: "In honor of" },
                        { value: "In Memory Of", label: "In memory of" },
                      ].map((option) => (
                        <button
                          key={option.value || "none"}
                          className={`public-campaign-tribute-option${tributeType === option.value ? " selected" : ""}`}
                          type="button"
                          aria-pressed={tributeType === option.value}
                          data-tribute-value={option.value}
                          onClick={() => setTributeType(option.value)}
                        >
                          {option.label}
                        </button>
                      ))}
                    </span>
                  </label>
                  <label className="public-campaign-field">
                    Honoree name
                    <input name="properties[Honoree Name]" type="text" maxLength={191} placeholder="Honoree's name" />
                  </label>
                  <label className="public-campaign-field">
                    Personal message
                    <textarea name="properties[Personal Message]" maxLength={2000} rows={3} placeholder="Message to recipient..." />
                  </label>
                  <label className="public-campaign-field">
                    Your name
                    <input name="properties[Donor Name]" type="text" maxLength={191} autoComplete="name" placeholder="Your name" />
                  </label>
                  <label className="public-campaign-checkbox-label">
                    <input type="checkbox" name="properties[Anonymous Donation]" value="true" />
                    Keep tribute donation anonymous.
                  </label>
                </div>
              </details>

              {/* Submit Button */}
              <button
                className="public-campaign-submit"
                type="submit"
                disabled={!amountOptions.length && !customVariantId}
              >
                Donate now {selectedAmountLabel ? `· ${selectedAmountLabel}` : ""}
              </button>

              <div className="public-campaign-trust-badge">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z" />
                </svg>
                <span>Safe, secure checkout via Shopify</span>
              </div>
            </form>
          </div>
        </aside>
      </div>

      <script
        dangerouslySetInnerHTML={{
          __html: `
(function () {
  "use strict";
  function initCampaignInteractions() {
    var form = document.querySelector(".public-campaign-form");
    if (!form) return;

    var idInput = document.getElementById("public-campaign-selected-id") || form.querySelector('input[name="id"]');
    var submitBtn = form.querySelector(".public-campaign-submit");
    var customBox = document.getElementById("public-campaign-custom-box") || form.querySelector(".public-campaign-custom-input-box");
    var customInput = form.querySelector("#custom-donation-quantity");
    var presetQtyInput = document.getElementById("public-campaign-preset-qty") || form.querySelector('input[type="hidden"][name="quantity"]');
    var amountBtns = form.querySelectorAll(".public-campaign-amount-btn");
    var freqBtns = form.querySelectorAll(".public-campaign-freq-btn");
    var frequencyProperty = form.querySelector('input[name="properties[Donation Frequency]"]');
    var supporterAnonymous = form.querySelector('input[name="properties[Anonymous on Supporter Wall]"]');
    var supporterName = form.querySelector('input[name="properties[Supporter Name]"]');
    var tributeAnonymous = form.querySelector('input[name="properties[Anonymous Donation]"]');
    var tributeDonorName = form.querySelector('input[name="properties[Donor Name]"]');

    function syncAnonymousFields() {
      if (supporterAnonymous && supporterName) {
        supporterName.disabled = supporterAnonymous.checked;
        if (supporterAnonymous.checked) supporterName.value = "";
      }
      if (tributeAnonymous && tributeDonorName) {
        tributeDonorName.disabled = tributeAnonymous.checked;
        if (tributeAnonymous.checked) tributeDonorName.value = "";
      }
    }

    supporterAnonymous && supporterAnonymous.addEventListener("change", syncAnonymousFields);
    tributeAnonymous && tributeAnonymous.addEventListener("change", syncAnonymousFields);
    syncAnonymousFields();

    // Tribute type buttons (the page is not hydrated, so React state is inert).
    var tributeInput = form.querySelector('input[name="properties[Tribute Type]"]');
    var tributeBtns = form.querySelectorAll(".public-campaign-tribute-option");
    tributeBtns.forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        var value = btn.getAttribute("data-tribute-value") || "";
        if (tributeInput) tributeInput.value = value;
        tributeBtns.forEach(function (b) {
          var active = b === btn;
          b.classList.toggle("selected", active);
          b.setAttribute("aria-pressed", active ? "true" : "false");
        });
      });
    });

    function updateSubmitText(label) {
      if (!submitBtn) return;
      var clean = (label || "").trim();
      submitBtn.textContent = clean ? "Donate now · " + clean : "Donate now";
    }

    // Amount button click handling
    amountBtns.forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();

        amountBtns.forEach(function (b) { b.classList.remove("selected"); });
        btn.classList.add("selected");

        var variantId = btn.getAttribute("data-variant-id");
        var isCustom = btn.getAttribute("data-is-custom") === "true";

        if (idInput && variantId) {
          idInput.value = variantId;
        }

        if (isCustom) {
          if (customBox) customBox.style.display = "block";
          if (customInput) {
            customInput.name = "quantity";
            customInput.removeAttribute("disabled");
            customInput.focus();
            var val = parseInt(customInput.value, 10) || 0;
            updateSubmitText(val > 0 ? "$" + val : "");
          }
          if (presetQtyInput) {
            presetQtyInput.name = "_disabled_qty";
            presetQtyInput.setAttribute("disabled", "disabled");
          }
        } else {
          if (customBox) customBox.style.display = "none";
          if (customInput) {
            customInput.name = "_disabled_quantity";
            customInput.setAttribute("disabled", "disabled");
          }
          if (presetQtyInput) {
            presetQtyInput.name = "quantity";
            presetQtyInput.value = "1";
            presetQtyInput.removeAttribute("disabled");
          }
          updateSubmitText(btn.textContent.trim());
        }
      });
    });

    // Custom input real-time sync
    if (customInput) {
      customInput.addEventListener("input", function () {
        var val = parseInt(customInput.value, 10) || 0;
        updateSubmitText(val > 0 ? "$" + val : "");
      });
    }

    // Frequency tabs click handling
    freqBtns.forEach(function (fBtn) {
      fBtn.addEventListener("click", function () {
        freqBtns.forEach(function (b) { b.classList.remove("active"); });
        fBtn.classList.add("active");
        var radio = fBtn.querySelector('input[type="radio"]');
        if (radio) {
          radio.checked = true;
          radio.dispatchEvent(new Event("change", { bubbles: true }));
        }
        if (frequencyProperty) {
          var selectedFrequency = fBtn.textContent.toLowerCase();
          frequencyProperty.value = selectedFrequency.indexOf("month") >= 0
            ? "monthly"
            : selectedFrequency.indexOf("week") >= 0 ? "weekly" : "one_time";
        }
      });
    });

    // Copy campaign link
    var copyBtn = document.querySelector("[data-copy-public-url]");
    if (copyBtn) {
      copyBtn.addEventListener("click", async function () {
        var input = document.querySelector(".public-campaign-share-url-input");
        if (!input) return;
        var originalText = copyBtn.innerHTML;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(input.value);
          } else {
            input.focus();
            input.select();
            document.execCommand("copy");
          }
          copyBtn.textContent = "Copied!";
          setTimeout(function () { copyBtn.innerHTML = originalText; }, 2000);
        } catch (_) {
          input.focus();
          input.select();
          window.prompt("Copy link:", input.value);
        }
      });
    }

    // Set initial submit button text to selected button
    var selectedBtn = form.querySelector(".public-campaign-amount-btn.selected");
    if (selectedBtn) {
      if (selectedBtn.getAttribute("data-is-custom") === "true") {
        if (customBox) customBox.style.display = "block";
        var val = customInput ? (parseInt(customInput.value, 10) || 0) : 0;
        updateSubmitText(val > 0 ? "$" + val : "");
      } else {
        updateSubmitText(selectedBtn.textContent.trim());
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initCampaignInteractions);
  } else {
    initCampaignInteractions();
  }
})();
`,
        }}
      />
      <script src={`${assetBase}/campaign-public.js`} defer />
    </main>
  );
}
