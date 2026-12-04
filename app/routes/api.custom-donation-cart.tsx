/**
 * api.custom-donation-cart.tsx
 *
 * App proxy route: POST /apps/smart-donate/api/custom-donation-cart
 *
 * Handles custom-amount donations by creating a Shopify Draft Order with an
 * explicit price override on the donation variant. Returns a checkoutUrl so
 * the storefront JS can redirect the customer directly to checkout.
 *
 * Why Draft Orders?
 *   Shopify's storefront AJAX Cart API does NOT allow overriding line item
 *   prices. Draft Order + invoice URL is the only supported mechanism for a
 *   server-authorised price override while still completing via the standard
 *   Shopify checkout flow.
 */

import type { ActionFunctionArgs } from "react-router";
import { redirect } from "react-router";
import { authenticate, unauthenticated } from "../shopify.server";
import prisma from "../db.server";
import { readTributeDetails } from "../utils/tribute.server";
import { readSupporterDetails } from "../utils/supporter.server";
import { isCampaignDateAvailable } from "../utils/campaign-dates";
import { getShopFormatSettings } from "../utils/shop-format.server";
import { checkProxyRateLimit, storefrontCorsHeaders } from "../utils/rate-limit.server";

const MAX_CUSTOM_DONATION_CENTS = 10_000_000; // $100,000.00 upper cap
const MAX_REQUEST_BODY_BYTES = 32 * 1024;

// ── GET (proxy discovery) ────────────────────────────────────────────────────
export const loader = async () =>
    jsonResp({ success: false, error: "Use POST" }, 405);

// ── POST ─────────────────────────────────────────────────────────────────────
export const action = async ({ request }: ActionFunctionArgs) => {
    if (request.method !== "POST") {
        return jsonResp({ success: false, error: "Method not allowed" }, 405);
    }

    // ── 1. Verify app proxy signature and resolve shop ────────────────────────
    let shop: string;
    try {
        const auth = await authenticate.public.appProxy(request);
        shop = auth.session?.shop || "";
        if (!shop) throw new Error("Missing shop");
    } catch (err) {
        return jsonResp({ success: false, error: "Unauthorized" }, 401);
    }

    const rate = checkProxyRateLimit(request, shop, "custom-donation-cart", 20, 60_000);
    if (!rate.allowed) {
        return jsonResp(
            { success: false, error: "Too many donation requests. Please wait a moment and try again." },
            429,
            { "Retry-After": String(rate.retryAfterSec), ...storefrontCorsHeaders(request, shop) },
        );
    }

    const contentLength = Number(request.headers.get("content-length") || "0");
    if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BODY_BYTES) {
        return jsonResp(
            { success: false, error: "Request body too large" },
            413,
            storefrontCorsHeaders(request, shop),
        );
    }

    // ── 2. Get admin client via unauthenticated (uses stored offline token) ───
    let admin: any;
    try {
        const result = await unauthenticated.admin(shop);
        admin = result.admin;
    } catch (err: any) {
        console.error("[custom-cart] Failed to get admin client:", err);
        return jsonResp(
            { success: false, error: "Could not initialise admin client" },
            500
        );
    }

    // ── 3. Parse POST body ────────────────────────────────────────────────────
    let body: Record<string, string> = {};
    try {
        const contentType = request.headers.get("content-type") || "";
        if (contentType.includes("application/json")) {
            body = await request.json();
        } else {
            const fd = await request.formData();
            fd.forEach((v, k) => {
                body[k] = String(v);
            });
        }
    } catch {
        return jsonResp({ success: false, error: "Invalid request body" }, 400);
    }

    const { campaignId, customAmount, sellingPlanId } = body;
    const tribute = readTributeDetails([], [
        { key: "Tribute Type", value: body.tributeType },
        { key: "Honoree Name", value: body.honoreeName },
        { key: "Personal Message", value: body.tributeMessage },
        { key: "Donor Name", value: body.donorName },
        { key: "Anonymous Donation", value: body.isAnonymous },
    ]);
    const supporter = readSupporterDetails([], [
        { key: "Supporter Name", value: body.supporterName || body.donorSupporterName || body["properties[Supporter Name]"] },
        { key: "Supporter Message", value: body.supporterMessage || body["properties[Supporter Message]"] },
        { key: "Supporter Wall Consent", value: body.supporterWallConsent || body["properties[Supporter Wall Consent]"] },
        { key: "Anonymous on Supporter Wall", value: body.isSupporterAnonymous || body["properties[Anonymous on Supporter Wall]"] },
    ]);

    if (body.tributeType && !tribute.tributeType) {
        return jsonResp({ success: false, error: "Select a valid tribute type and enter the honoree's name" }, 400);
    }

    if (!campaignId || customAmount === undefined || customAmount === null || customAmount === "") {
        return jsonResp(
            { success: false, error: "Missing campaignId or customAmount" },
            400
        );
    }

    const amountText = String(customAmount).trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(amountText)) {
        return jsonResp({ success: false, error: "Invalid customAmount" }, 400);
    }
    const amountCents = Math.round(Number(amountText) * 100);
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > MAX_CUSTOM_DONATION_CENTS) {
        return jsonResp({ success: false, error: "Donation amount must be between 0.01 and 100,000.00" }, 400);
    }
    const parsedAmount = amountCents / 100;

    // ── 3.5 Check global app settings ─────────────────────────────────────────
    try {
        const appSettings = await prisma.appSettings.findUnique({
            where: { shop },
        });
        if (appSettings && !appSettings.enabled) {
            return jsonResp({ success: false, error: "App is currently disabled" }, 400);
        }
    } catch (err) {
        console.error("[custom-cart] App settings check error:", err);
    }

    // ── 4. Look up campaign ────────────────────────────────────────────────────
    let campaign: any;
    try {
        campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
    } catch (err) {
        console.error("[custom-cart] DB error:", err);
        return jsonResp({ success: false, error: "Campaign lookup failed" }, 500);
    }

    if (!campaign) {
        return jsonResp({ success: false, error: "Campaign not found" }, 404);
    }
    if (campaign.shop !== shop) {
        // Return the same 404 to avoid leaking information about other stores' campaigns
        return jsonResp({ success: false, error: "Campaign not found" }, 404);
    }
    let shopTimeZone: string;
    try {
        shopTimeZone = (await getShopFormatSettings(admin, request)).timeZone;
    } catch (error) {
        console.error("[custom-cart] Failed to load store date settings:", error);
        return jsonResp({ success: false, error: "Could not load store date settings" }, 500);
    }
    if (
        !campaign.enabled ||
        !isCampaignDateAvailable(campaign.startDate, campaign.endDate, new Date(), shopTimeZone)
    ) {
        return jsonResp({ success: false, error: "Campaign is not currently available" }, 404);
    }

    // ── 5. Resolve amount and variant exclusively from campaign configuration ─
    let campaignAmounts: unknown[];
    let campaignVariants: unknown[];
    try {
        campaignAmounts = JSON.parse(campaign.donationAmounts || "[]");
        campaignVariants = JSON.parse(campaign.shopifyVariantIds || "[]");
    } catch {
        return jsonResp({ success: false, error: "Campaign donation options are unavailable" }, 422);
    }
    if (!Array.isArray(campaignAmounts) || !Array.isArray(campaignVariants)) {
        return jsonResp({ success: false, error: "Campaign donation options are unavailable" }, 422);
    }

    const amountVariantOptions = campaignAmounts.flatMap((configuredAmount, index) => {
        const configuredCents = centsFromConfiguredAmount(configuredAmount);
        const variantGid = toProductVariantGid(campaignVariants[index]);
        return configuredCents !== null && variantGid ? [{ cents: configuredCents, variantGid }] : [];
    });

    if (!campaign.shopifyProductId) {
        return jsonResp(
            { success: false, error: "No donation product is configured for this campaign" },
            422
        );
    }

    const expectedProductGid = toProductGid(campaign.shopifyProductId);
    if (!expectedProductGid) {
        return jsonResp(
            { success: false, error: "No donation product is configured for this campaign" },
            422
        );
    }

    // Without an "other amount" option, accept only configured denominations.
    // With it enabled, arbitrary positive amounts remain supported and prefer the
    // campaign's dedicated $1 variant (or Shopify product fallback when missing from DB config).
    const exactOption = amountVariantOptions.find((option) => option.cents === amountCents);
    const customAmountOption = campaign.allowOtherAmount
        ? amountVariantOptions.find((option) => option.cents === 100)
        : undefined;
    const requestedVariantGid = body.variantId ? toProductVariantGid(body.variantId) : null;
    if (body.variantId && !requestedVariantGid) {
        return jsonResp({ success: false, error: "Invalid campaign donation variant" }, 422);
    }

    if (!campaign.allowOtherAmount) {
        if (!exactOption) {
            return jsonResp(
                { success: false, error: "Donation amount is not available for this campaign" },
                422
            );
        }
        if (requestedVariantGid && requestedVariantGid !== exactOption.variantGid) {
            return jsonResp({ success: false, error: "Variant does not match this campaign donation amount" }, 422);
        }
    }

    let selectedVariantGid =
        (requestedVariantGid &&
            (requestedVariantGid === exactOption?.variantGid || requestedVariantGid === customAmountOption?.variantGid)
            ? requestedVariantGid
            : null) ||
        exactOption?.variantGid ||
        customAmountOption?.variantGid ||
        null;

    const priceOverride = parsedAmount.toFixed(2);
    const normalizedSellingPlanId = normalizeSellingPlanId(sellingPlanId);
    if (sellingPlanId) {
        if (!normalizedSellingPlanId || !campaign.isRecurringEnabled) {
            return jsonResp({ success: false, error: "Recurring donations are not available for this campaign" }, 422);
        }

        const recurringConfig = await prisma.recurringDonationConfig.findUnique({ where: { shop } });
        const monthlyPlanId = normalizeSellingPlanId(recurringConfig?.monthlyPlanId);
        const weeklyPlanId = normalizeSellingPlanId(recurringConfig?.weeklyPlanId);
        if (normalizedSellingPlanId !== monthlyPlanId && normalizedSellingPlanId !== weeklyPlanId) {
            return jsonResp({ success: false, error: "Selling plan is not configured for this campaign" }, 422);
        }
        // Shopify does not create a native SubscriptionContract when a
        // selling plan is only stored on a Draft Order. Stop before creating a
        // checkout that Shopify will process as a one-time gift.
        return jsonResp({
            success: false,
            error: "Recurring donations require the native cart checkout. Use the donation cart flow for this selling plan.",
            code: "RECURRING_DRAFT_ORDER_UNSUPPORTED",
        }, 422);
    }

    // Verify the server-selected variant (and any client-supplied variantId) belongs
    // to the configured campaign product, falling back to Shopify product variants when
    // an older allowOtherAmount campaign omitted the $1 variant from donationAmounts.
    try {
        let verifiedVariantNode: any = null;

        if (campaign.allowOtherAmount && (!selectedVariantGid || (requestedVariantGid && requestedVariantGid !== selectedVariantGid))) {
            const productResponse = await admin.graphql(`#graphql
                query VerifyCampaignProductVariants($id: ID!) {
                    product(id: $id) {
                        id
                        variants(first: 50) {
                            nodes {
                                id
                                price
                                sellingPlanGroups(first: 20) {
                                    nodes { sellingPlans(first: 50) { nodes { id } } }
                                }
                            }
                        }
                    }
                }
            `, { variables: { id: expectedProductGid } });
            const productJson: any = await productResponse.json();
            const productVariants: any[] = productJson.data?.product?.variants?.nodes || [];
            if (productJson.errors?.length || !productVariants.length) {
                return jsonResp({ success: false, error: "Campaign donation variant could not be verified" }, 422);
            }

            if (requestedVariantGid) {
                const matchedRequested = productVariants.find((v) => v.id === requestedVariantGid);
                if (!matchedRequested) {
                    return jsonResp({ success: false, error: "Variant does not match this campaign donation amount" }, 422);
                }
                if (!selectedVariantGid) {
                    verifiedVariantNode = matchedRequested;
                    selectedVariantGid = matchedRequested.id;
                }
            }

            if (!selectedVariantGid) {
                const dollarVariant = productVariants.find((v) => Math.round(Number(v.price) * 100) === 100);
                verifiedVariantNode = dollarVariant || productVariants[0];
                selectedVariantGid = verifiedVariantNode.id;
            } else if (!verifiedVariantNode) {
                verifiedVariantNode = productVariants.find((v) => v.id === selectedVariantGid) || null;
            }
        }

        if (!selectedVariantGid) {
            return jsonResp({ success: false, error: "No custom-amount variant is configured for this campaign" }, 422);
        }

        if (!verifiedVariantNode) {
            const verificationResponse = await admin.graphql(`#graphql
                query VerifyDonationVariant($id: ID!) {
                    productVariant(id: $id) {
                        id
                        product {
                            id
                        }
                        sellingPlanGroups(first: 20) {
                            nodes { sellingPlans(first: 50) { nodes { id } } }
                        }
                    }
                }
            `, { variables: { id: selectedVariantGid } });
            const verificationJson: any = await verificationResponse.json();
            const shopifyVariant = verificationJson.data?.productVariant;
            if (
                verificationJson.errors?.length ||
                !shopifyVariant?.id ||
                shopifyVariant.product?.id !== expectedProductGid
            ) {
                return jsonResp({ success: false, error: "Campaign donation variant could not be verified" }, 422);
            }
            verifiedVariantNode = shopifyVariant;
        }

        if (normalizedSellingPlanId) {
            const attachedPlanIds: string[] = (verifiedVariantNode.sellingPlanGroups?.nodes || [])
                .flatMap((group: any) => group.sellingPlans?.nodes || [])
                .map((plan: any) => normalizeSellingPlanId(plan.id))
                .filter((id: string | null): id is string => Boolean(id));
            if (!attachedPlanIds.includes(normalizedSellingPlanId)) {
                return jsonResp({ success: false, error: "Selling plan is not attached to the campaign donation product" }, 422);
            }
        }
    } catch (error) {
        console.error("[custom-cart] Could not verify campaign variant:", error);
        return jsonResp({ success: false, error: "Could not verify campaign donation options" }, 500);
    }

    // ── 6. Create Draft Order with price override ─────────────────────────────
    try {
        const response = await admin.graphql(
            `#graphql
      mutation draftOrderCreate($input: DraftOrderInput!) {
        draftOrderCreate(input: $input) {
          draftOrder {
            id
            invoiceUrl
            status
          }
          userErrors {
            field
            message
          }
        }
      }`,
            {
                variables: {
                    input: {
                        lineItems: [
                            {
                                variantId: selectedVariantGid,
                                quantity: 1,
                                originalUnitPrice: priceOverride,
                                // If a selling plan is provided, attach it to create
                                // a native Shopify SubscriptionContract on checkout
                                ...(sellingPlanId ? { appliedDiscount: undefined } : {}),
                            },
                        ],
                        tags: ["preset_donation"],
                        note: `Preset donation – Custom amount: $${priceOverride}`,
                        customAttributes: [
                            { key: "Campaign ID", value: campaign.id },
                            { key: "Donation Campaign", value: campaign.name },
                            { key: "Donation Amount", value: `$${priceOverride}` },
                            { key: "Custom Amount", value: "true" },
                            { key: "_donation_widget_active", value: "true" },
                            ...(tribute.tributeType
                                ? [
                                    { key: "Tribute Type", value: tribute.tributeType },
                                    { key: "Honoree Name", value: tribute.honoreeName || "" },
                                    { key: "Personal Message", value: tribute.tributeMessage || "" },
                                    { key: "Donor Name", value: tribute.donorName || "" },
                                    { key: "Anonymous Donation", value: String(tribute.isAnonymous) },
                                ]
                                : []),
                            { key: "Supporter Name", value: supporter.supporterName || "" },
                            { key: "Supporter Message", value: supporter.supporterMessage || "" },
                            { key: "Supporter Wall Consent", value: String(supporter.supporterWallConsent) },
                            { key: "Anonymous on Supporter Wall", value: String(supporter.isSupporterAnonymous) },
                        ],
                    },
                },
            }
        );

        const json = await response.json();
        const userErrors = json?.data?.draftOrderCreate?.userErrors || [];

        if (userErrors.length > 0) {
            console.error("[custom-cart] draftOrderCreate userErrors:", userErrors);
            return jsonResp({ success: false, error: userErrors[0].message }, 422);
        }

        const draftOrder = json?.data?.draftOrderCreate?.draftOrder;
        if (!draftOrder?.invoiceUrl) {
            return jsonResp(
                {
                    success: false,
                    error: "Draft order created but no invoiceUrl returned",
                },
                500
            );
        }


        if ((request.headers.get("accept") || "").includes("text/html")) {
            return redirect(draftOrder.invoiceUrl, 303);
        }
        return jsonResp({ success: true, checkoutUrl: draftOrder.invoiceUrl }, 200, storefrontCorsHeaders(request, shop));
    } catch (err: any) {
        console.error("[custom-cart] draftOrderCreate error:", err);
        return jsonResp({ success: false, error: String(err.message || err) }, 500, storefrontCorsHeaders(request, shop));
    }
};

function jsonResp(
    body: Record<string, unknown>,
    status = 200,
    extraHeaders: Record<string, string> = {},
) {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            ...extraHeaders,
        },
    });
}

function centsFromConfiguredAmount(value: unknown): number | null {
    const text = String(value ?? "").trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
    const cents = Math.round(Number(text) * 100);
    return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

function toProductVariantGid(value: unknown): string | null {
    const id = String(value ?? "").trim();
    const numericId = id.match(/^(?:gid:\/\/shopify\/ProductVariant\/)?(\d+)$/)?.[1];
    return numericId ? `gid://shopify/ProductVariant/${numericId}` : null;
}

function toProductGid(value: unknown): string | null {
    const id = String(value ?? "").trim();
    const numericId = id.match(/^(?:gid:\/\/shopify\/Product\/)?(\d+)$/)?.[1];
    return numericId ? `gid://shopify/Product/${numericId}` : null;
}

function normalizeSellingPlanId(value: unknown): string | null {
    if (value === undefined || value === null || value === "") return null;
    const id = String(value).trim();
    return id.match(/^(?:gid:\/\/shopify\/SellingPlan\/)?(\d+)$/)?.[1] || null;
}
