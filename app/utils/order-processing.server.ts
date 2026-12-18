import { enqueueBackgroundJob, drainBackgroundJobs } from "./background-jobs.server";
import db from "../db.server";
import { sendDonationReceipt } from "../utils/sendgrid.server";
import { hasActiveSubscription } from "../utils/features";
import { readTributeDetails } from "../utils/tribute.server";
import { readSupporterDetails } from "../utils/supporter.server";
import { getShopFormatSettings } from "../utils/shop-format.server";
import type { Prisma } from "@prisma/client";
import type { authenticate } from "../shopify.server";

type AdminContext = Awaited<ReturnType<typeof authenticate.admin>>["admin"];

type ShopifyOrderAttribute = {
    name?: string;
    key?: string;
    value?: string;
};

type ShopifyOrderLineItem = {
    title?: string;
    product_id?: number | string | null;
    variant_id?: number | string | null;
    price?: string;
    total_discount?: string;
    quantity?: number;
    properties?: ShopifyOrderAttribute[] | null;
    selling_plan_allocation?: {
        selling_plan_id?: string | number | null;
        selling_plan_name?: string | null;
        subscription_contract_id?: string | null;
    } | null;
};

type ShopifyOrderAddress = {
    name?: string | null;
    address1?: string | null;
    address2?: string | null;
    city?: string | null;
    province_code?: string | null;
    zip?: string | null;
    country?: string | null;
};

export type ShopifyOrderWebhookPayload = {
    id?: number | string;
    admin_graphql_api_id?: string;
    name?: string;
    email?: string | null;
    contact_email?: string | null;
    currency?: string | null;
    created_at?: string | null;
    financial_status?: string | null;
    source_name?: string | null;
    source_identifier?: number | string | null;
    total_price?: string;
    line_items?: ShopifyOrderLineItem[] | null;
    note_attributes?: ShopifyOrderAttribute[] | null;
    custom_attributes?: ShopifyOrderAttribute[] | null;
    customer?: {
        id?: number | string;
        admin_graphql_api_id?: string | null;
        first_name?: string | null;
        last_name?: string | null;
        email?: string | null;
    } | null;
    customer_gql_id?: string;
    billing_address?: ShopifyOrderAddress | null;
    shipping_address?: ShopifyOrderAddress | null;
    payment_details?: { credit_card_number?: string | null } | null;
    payment_gateway_names?: string[] | null;
    donation_product_image?: string;
};

type GraphQLResult<Data> = {
    data?: Data | null;
    errors?: Array<{ message: string }> | null;
};

type GraphQLConnection<Node> = {
    edges?: Array<{ node: Node } | null> | null;
};

type GraphQLOrderLineItem = {
    variant?: {
        product?: {
            id?: string | null;
            featuredImage?: { url?: string | null } | null;
        } | null;
    } | null;
};

async function syncDonationTags(
    admin: AdminContext,
    id: string,
    tagsToAdd: string[],
    monthlyTag: string,
    weeklyTag: string,
    exclusiveOrderType = false,
) {
    let tags = [...new Set(tagsToAdd.map((tag) => tag.trim()).filter(Boolean))];
    if (!tags.length) return;
    const hasMonthly = tags.includes(monthlyTag);
    const hasWeekly = tags.includes(weeklyTag);
    const staleTags = new Set<string>();
    if (hasMonthly && !hasWeekly) staleTags.add(weeklyTag);
    if (hasWeekly && !hasMonthly) staleTags.add(monthlyTag);
    if (exclusiveOrderType && (hasMonthly || hasWeekly)) {
        staleTags.add("preset_donation");
        staleTags.add("galaxy_pos_donation");
        tags = tags.filter((tag) => tag !== "preset_donation" && tag !== "galaxy_pos_donation");
    } else if (exclusiveOrderType && tags.includes("preset_donation")) {
        staleTags.add(monthlyTag);
        staleTags.add(weeklyTag);
        staleTags.add("galaxy_pos_donation");
        tags = tags.filter((tag) => tag !== monthlyTag && tag !== weeklyTag && tag !== "galaxy_pos_donation");
    }
    const errors: string[] = [];
    if (staleTags.size) {
        const removeResponse = await admin.graphql(`#graphql
            mutation RemoveContradictoryDonationTags($id: ID!, $tags: [String!]!) {
                tagsRemove(id: $id, tags: $tags) { node { id } userErrors { field message } }
            }
        `, { variables: { id, tags: [...staleTags] } });
        const removeResult = await removeResponse.json() as GraphQLResult<{
            tagsRemove?: { userErrors?: Array<{ message: string }> | null } | null;
        }>;
        errors.push(
            ...(removeResult.errors || []).map((error) => error.message),
            ...(removeResult.data?.tagsRemove?.userErrors || []).map((error) => error.message),
        );
    }
    const addResponse = await admin.graphql(`#graphql
        mutation AddDonationTags($id: ID!, $tags: [String!]!) {
            tagsAdd(id: $id, tags: $tags) { node { id } userErrors { field message } }
        }
    `, { variables: { id, tags } });
    const addResult = await addResponse.json() as GraphQLResult<{
        tagsAdd?: { userErrors?: Array<{ message: string }> | null } | null;
    }>;
    errors.push(
        ...(addResult.errors || []).map((error) => error.message),
        ...(addResult.data?.tagsAdd?.userErrors || []).map((error) => error.message),
    );
    if (errors.length) throw new Error(errors.join("; "));
}

async function addDonationOrderTags(admin: AdminContext, orderId: string, tagsToAdd: string[]) {
    return syncDonationTags(admin, orderId, tagsToAdd, "recurring_monthly_donation", "recurring_weekly_donation", true);
}

async function addDonationCustomerTags(admin: AdminContext, customerId: string, tags: string[]) {
    return syncDonationTags(admin, customerId, tags, "recurring_donor_monthly", "recurring_donor_weekly");
}

async function updateDonationTypeNote(admin: AdminContext, orderId: string, order: ShopifyOrderWebhookPayload, types: string[]) {
    const source = Array.isArray(order.note_attributes)
        ? order.note_attributes
        : Array.isArray(order.custom_attributes) ? order.custom_attributes : [];
    const attributes = source
        .filter((attribute) => String(attribute.name ?? attribute.key ?? "").trim().toLowerCase() !== "donation type")
        .map((attribute) => ({
            key: String(attribute.name ?? attribute.key ?? ""),
            value: String(attribute.value ?? ""),
        }))
        .filter((attribute) => attribute.key);
    attributes.push({ key: "Donation Type", value: types.join(", ") });
    const response = await admin.graphql(`#graphql
        mutation UpdateDonationTypeNote($input: OrderInput!) {
            orderUpdate(input: $input) { order { id } userErrors { field message } }
        }
    `, { variables: { input: { id: orderId, customAttributes: attributes } } });
    const result = await response.json() as GraphQLResult<{
        orderUpdate?: { userErrors?: Array<{ message: string }> | null } | null;
    }>;
    const errors = [
        ...(result.errors || []).map((error) => error.message),
        ...(result.data?.orderUpdate?.userErrors || []).map((error) => error.message),
    ];
    if (errors.length) throw new Error(errors.join("; "));
}

function recurringFrequencyFromOrder(order: ShopifyOrderWebhookPayload, storedFrequency: unknown): "monthly" | "weekly" {
    const selectedFrequency = (order.line_items || [])
        .flatMap((item) => item.properties || [])
        .find((property) => String(property.name || "").trim().toLowerCase() === "donation frequency")
        ?.value?.toString().trim().toLowerCase();
    if (selectedFrequency === "monthly" || selectedFrequency === "weekly") return selectedFrequency;
    const sellingPlanName = (order.line_items || [])
        .map((item) => String(item.selling_plan_allocation?.selling_plan_name || ""))
        .join(" ")
        .toLowerCase();
    if (sellingPlanName.includes("month")) return "monthly";
    if (sellingPlanName.includes("week")) return "weekly";
    return String(storedFrequency || "").toLowerCase().includes("month") ? "monthly" : "weekly";
}

export function readLineSellingPlanId(lineItem: ShopifyOrderLineItem): string | null {
    const allocationId = lineItem.selling_plan_allocation?.selling_plan_id;
    const sellingPlanProperty = (lineItem.properties || []).find((property) =>
        ["selling_plan", "_selling_plan_id"].includes(String(property.name || "").trim().toLowerCase()),
    );
    const rawId = allocationId || sellingPlanProperty?.value;
    return rawId ? String(rawId).split("/").pop() || null : null;
}

export async function processOrderDonationInBackground(
    shop: string,
    admin: AdminContext | null,
    topic: string,
    payload: ShopifyOrderWebhookPayload,
): Promise<void> {
    try {
        if (!admin) {
            console.error("Admin context is not available for this webhook request.");
            return;
        }
        const shopFormat = await getShopFormatSettings(admin);

        const order = payload;
        const orderId = payload.id?.toString();
        const orderIdStr = order.admin_graphql_api_id || `gid://shopify/Order/${order.id}`;

        if (!orderIdStr || !orderId) {
            return;
        }

        // Orders/paid is often a second delivery for an order already recorded by
        // orders/create. Sync opted-in supporter details before the idempotency
        // checks so webhook redelivery can repair older activity rows as well.
        const orderAttributes = Array.isArray(order.note_attributes)
            ? order.note_attributes
            : Array.isArray(order.custom_attributes)
                ? order.custom_attributes
                : [];
        const orderSupporter = (order.line_items || [])
            .map((item) => readSupporterDetails(item.properties || [], orderAttributes))
            .find((details: ReturnType<typeof readSupporterDetails>) => details.supporterWallConsent)
            || readSupporterDetails([], orderAttributes);
        const readOrderSupporter = (properties: ShopifyOrderAttribute[] = []) => {
            const itemSupporter = readSupporterDetails(properties, orderAttributes);
            return itemSupporter.supporterWallConsent ? itemSupporter : orderSupporter;
        };
        if (orderSupporter.supporterWallConsent) {
            const supporterName = orderSupporter.isSupporterAnonymous
                ? null
                : orderSupporter.supporterName || (order.customer
                    ? `${order.customer.first_name || ""} ${order.customer.last_name || ""}`.trim()
                    : order.billing_address?.name || "Anonymous");
            const supporterData = {
                supporterName,
                supporterMessage: orderSupporter.supporterMessage,
                isSupporterAnonymous: orderSupporter.isSupporterAnonymous,
                supporterWallConsent: true,
            };
            await Promise.all([
                db.donation.updateMany({ where: { orderId }, data: supporterData }),
                db.recurringDonationLog.updateMany({ where: { orderId: orderIdStr }, data: supporterData }),
                db.roundUpDonationLog.updateMany({ where: { orderId: orderIdStr }, data: supporterData }),
            ]);
            console.info("[Webhook] Synced opted-in supporter details", { orderName: order.name, shop });
        }

        // COD Guard: Skip pending payments; processed via orders/paid webhook
        if (topic === "ORDERS_CREATE" && order.financial_status === "pending") {
            return;
        }

        // Check 1: Skip if order was already logged/sent in DB to prevent duplicate emails
        const [posExists, recExists, roundExists, presetExists] = await Promise.all([
            db.posDonationLog.findFirst({ where: { orderId: orderIdStr } }),
            db.recurringDonationLog.findFirst({ where: { orderId: orderIdStr } }),
            db.roundUpDonationLog.findFirst({ where: { orderId: orderIdStr } }),
            db.donation.findFirst({ where: { orderId: orderId } }),
        ]);

        if (posExists || recExists || roundExists || presetExists) {
            const hasSentEmail = (posExists?.receiptStatus === "sent") ||
                (recExists?.receiptStatus === "sent") ||
                (roundExists?.receiptStatus === "sent") ||
                (presetExists?.receiptStatus === "sent");

            if (hasSentEmail || topic === "ORDERS_PAID") {
                // Activity may have been saved even if Shopify rejected the
                // tag mutation. Repair the missing order/customer tags on any
                // later delivery before returning from this idempotent path.
                const retryTags: string[] = [];
                const retryCustomerTags: string[] = [];
                if (recExists) {
                    const isMonthly = recurringFrequencyFromOrder(order, recExists.frequency) === "monthly";
                    retryTags.push(isMonthly ? "recurring_monthly_donation" : "recurring_weekly_donation");
                    retryCustomerTags.push(isMonthly ? "recurring_donor_monthly" : "recurring_donor_weekly");
                } else if (presetExists) {
                    retryTags.push("preset_donation");
                    retryCustomerTags.push("onetime_donor");
                }
                try {
                    if (roundExists) {
                        const roundupSettings = await db.roundUpDonationSettings.findUnique({ where: { shop } });
                        retryTags.push(roundupSettings?.donationOrderTag || "roundup_donation");
                    }
                    if (posExists && !recExists && !presetExists) {
                        const posSettings = await db.posDonationSettings.findUnique({ where: { shop } });
                        retryTags.push(posSettings?.orderTag || "galaxy_pos_donation");
                    }
                    await addDonationOrderTags(admin, orderIdStr, retryTags);
                    const customerId = order.customer_gql_id || order.customer?.admin_graphql_api_id ||
                        (order.customer?.id ? `gid://shopify/Customer/${order.customer.id}` : null);
                    if (customerId) await addDonationCustomerTags(admin, customerId, retryCustomerTags);
                    if (recExists) {
                        const types = [recurringFrequencyFromOrder(order, recExists.frequency) === "monthly" ? "Monthly" : "Weekly"];
                        if (presetExists && !recExists) types.push("Preset");
                        if (roundExists) types.push("Round-Up");
                        if (posExists && !recExists && !presetExists) types.push("POS");
                        await updateDonationTypeNote(admin, orderIdStr, order, types);
                    }
                } catch (tagError) {
                    console.error(`[Webhook] Could not repair donation tags for ${order.name || orderIdStr}:`, tagError);
                }
                console.log(`[Webhook] Skipped duplicate order webhook for ${order.name || orderIdStr} (topic: ${topic}) — already processed in DB`);
                return;
            }
        }

        // Check 2: Atomic Database Lock to prevent concurrent race conditions (ORDERS_CREATE vs ORDERS_PAID or parallel retries)
        try {
            await db.webhookProcessingLock.create({
                data: {
                    orderId: orderIdStr,
                    shop,
                    topic,
                },
            });
        } catch {
            const [persistedPreset, persistedRecurring, persistedRoundUp, persistedPos] = await Promise.all([
                db.donation.findFirst({ where: { orderId } }),
                db.recurringDonationLog.findFirst({ where: { orderId: orderIdStr } }),
                db.roundUpDonationLog.findFirst({ where: { orderId: orderIdStr } }),
                db.posDonationLog.findFirst({ where: { orderId: orderIdStr } }),
            ]);
            if (persistedPreset || persistedRecurring || persistedRoundUp || persistedPos) {
                const retryTags: string[] = [];
                const retryCustomerTags: string[] = [];
                if (persistedPreset && !persistedRecurring) {
                    retryTags.push("preset_donation");
                    retryCustomerTags.push("onetime_donor");
                }
                if (persistedRecurring) {
                    const isMonthly = recurringFrequencyFromOrder(order, persistedRecurring.frequency) === "monthly";
                    retryTags.push(isMonthly ? "recurring_monthly_donation" : "recurring_weekly_donation");
                    retryCustomerTags.push(isMonthly ? "recurring_donor_monthly" : "recurring_donor_weekly");
                }
                if (persistedRoundUp) {
                    const roundupSettings = await db.roundUpDonationSettings.findUnique({ where: { shop } });
                    retryTags.push(roundupSettings?.donationOrderTag || "roundup_donation");
                }
                if (persistedPos && !persistedRecurring && !persistedPreset) {
                    const posSettings = await db.posDonationSettings.findUnique({ where: { shop } });
                    retryTags.push(posSettings?.orderTag || "galaxy_pos_donation");
                }
                try {
                    await addDonationOrderTags(admin, orderIdStr, retryTags);
                    const customerId = order.customer_gql_id || order.customer?.admin_graphql_api_id ||
                        (order.customer?.id ? `gid://shopify/Customer/${order.customer.id}` : null);
                    if (customerId) await addDonationCustomerTags(admin, customerId, retryCustomerTags);
                    if (persistedRecurring) {
                        const types = [recurringFrequencyFromOrder(order, persistedRecurring.frequency) === "monthly" ? "Monthly" : "Weekly"];
                        if (persistedPreset && !persistedRecurring) types.push("Preset");
                        if (persistedRoundUp) types.push("Round-Up");
                        if (persistedPos && !persistedRecurring && !persistedPreset) types.push("POS");
                        await updateDonationTypeNote(admin, orderIdStr, order, types);
                    }
                } catch (tagError) {
                    console.error(`[Webhook] Could not repair tags for concurrently processed order ${order.name || orderIdStr}:`, tagError);
                }
                return;
            }

            const lock = await db.webhookProcessingLock.findUnique({ where: { orderId: orderIdStr } });
            const lockAgeMs = lock ? Date.now() - lock.createdAt.getTime() : 0;
            if (!lock || lockAgeMs > 2 * 60 * 1000) {
                // A prior handler can fail after acquiring this lock. Reclaim stale locks
                // only when no donation record exists, so Shopify retries can recover.
                if (lock) await db.webhookProcessingLock.deleteMany({ where: { orderId: orderIdStr } });
                await db.webhookProcessingLock.create({ data: { orderId: orderIdStr, shop, topic } });
            } else {
                console.warn(`[Webhook] Order ${order.name || orderIdStr} is still being processed; requesting Shopify retry`);
                throw new Error("Order processing in progress");
            }
        }

        const appSettings = await db.appSettings.findUnique({ where: { shop } });
        const isAppEnabled = appSettings?.enabled ?? true;
        if (!isAppEnabled) {
            return;
        }

        let subscription = await db.planSubscription.findUnique({ where: { shop } });
        if (!subscription) {
            // No row yet (e.g. order arrives before any admin page load / afterAuth
            // hasn't run for this shop): default to the Free Basic plan rather than
            // silently skipping tagging, logging and everything else below.
            subscription = await db.planSubscription.create({
                data: { shop, plan: "basic", status: "active", pendingPlan: null, subscriptionId: null },
            });
        } else if (subscription.status !== "active") {
            // Any non-active row (pending/declined/expired/frozen) still gets the
            // Free Basic plan's access — Basic is the floor now, not a paywall.
            subscription = await db.planSubscription.update({
                where: { shop },
                data: { plan: "basic", status: "active", pendingPlan: null, subscriptionId: null },
            });
        }

        const customerName = payload.customer
            ? `${payload.customer.first_name || ""} ${payload.customer.last_name || ""}`.trim()
            : (order.billing_address?.name || "Anonymous");
        const customerEmail = payload.email || payload.contact_email || payload.customer?.email || "No Email provided";
        const currency = payload.currency || shopFormat.currency;
        const createdAt = payload.created_at ? new Date(payload.created_at) : new Date();
        let hasCampaignDonation = false;
        let hasCampaignRecurring = false;  // campaign product ordered WITH a selling plan
        const campaignRecurringNames: string[] = [];    // carry campaign names from HEAD LOGIC to STAGING (supports multi-product)
        let campaignRecurringId: string | null = null;
        let campaignRecurringCategory: string | null = null;
        let donationAmtCents = 0;

        let hasDirectDonationProduct = false;
        let directDonationName = "Charity Donation";
        let directDonationAmountCents = 0;
        let hasRoundUpDonation = false;
        let roundUpAmountCents = 0;
        let roundUpCampaignId: string | null = null;
        let roundUpTribute = readTributeDetails();
        let recurringTribute = readTributeDetails();
        let roundUpSupporter = orderSupporter;
        let recurringSupporter = orderSupporter;
        let directOneTimeDonationAmtCents = 0;
        let recurringDonationAmtCents = 0;

        // Collect all donation line items for multi-product email support
        const donationLineItems: Array<{ title: string; amount: string; image?: string; sellingPlan?: string }> = [];

        const config = await db.recurringDonationConfig.findUnique({ where: { shop } });

        // -------------------------
        // HEAD LOGIC: Campaign Donations
        // -------------------------
        if (payload.line_items && Array.isArray(payload.line_items)) {
            for (const item of payload.line_items) {
                if (!item.product_id) continue;

                if (config && String(item.product_id) === String(config.productId)) {
                    continue;
                }

                try {
                    const productIdStr = item.product_id.toString();
                    const variantIdStr = item.variant_id?.toString() || null;

                    const campaignIdProp = (item.properties || []).find(
                        (property) => String(property.name || "").trim().toLowerCase() === "campaign id",
                    );
                    const matchingCampaign = (campaignIdProp?.value
                        ? await db.campaign.findFirst({ where: { id: String(campaignIdProp.value), shop } })
                        : null) || await db.campaign.findFirst({
                        where: {
                            shop: shop,
                            shopifyProductId: { endsWith: productIdStr },
                        },
                    });

                    if (matchingCampaign) {
                        const hasSellingPlan = !!(item.selling_plan_allocation);
                        const hasSellingPlanProp = (item.properties || []).some(
                            (p) => ["selling_plan", "_selling_plan_id"].includes(p.name || "")
                        );
                        if (hasSellingPlan || hasSellingPlanProp) {
                            const basePrice = parseFloat(item.price || "0") * (item.quantity || 1);
                            const lineDiscount = parseFloat(item.total_discount || "0");
                            const recurringAmt = Math.max(0, basePrice - lineDiscount);
                            donationAmtCents += Math.round(recurringAmt * 100);
                            recurringDonationAmtCents += Math.round(recurringAmt * 100);
                            hasCampaignDonation = true;
                            hasCampaignRecurring = true;
                            campaignRecurringNames.push(matchingCampaign.name || "Campaign Donation");
                            campaignRecurringId ||= matchingCampaign.id;
                            campaignRecurringCategory ||= matchingCampaign.category;
                            // Collect for multi-product email
                            donationLineItems.push({
                                title: item.title || matchingCampaign.name || "Campaign Donation",
                                amount: recurringAmt.toFixed(2),
                                sellingPlan: item.selling_plan_allocation?.selling_plan_name || "Recurring Donation",
                            });
                            continue;
                        }

                        const basePrice = parseFloat(item.price || "0") * (item.quantity || 1);
                        const lineDiscount = parseFloat(item.total_discount || "0");
                        const donationAmount = Math.max(0, basePrice - lineDiscount);
                        donationAmtCents += Math.round(donationAmount * 100);
                        const tribute = readTributeDetails(item.properties || [], orderAttributes);
                        const supporter = readOrderSupporter(item.properties || []);

                        try {
                            await db.donation.upsert({
                                where: {
                                    orderId_shopifyVariantId: {
                                        orderId: orderId,
                                        shopifyVariantId: variantIdStr || "unknown",
                                    },
                                },
                                create: {
                                    campaignId: matchingCampaign.id,
                                    orderId: orderId,
                                    orderNumber: order.name,
                                    amount: donationAmount,
                                    currency: currency,
                                    donorName: tribute.isAnonymous ? null : tribute.donorName || customerName,
                                    donorEmail: tribute.isAnonymous ? null : customerEmail,
                                    tributeType: tribute.tributeType,
                                    honoreeName: tribute.honoreeName,
                                    tributeMessage: tribute.tributeMessage,
                                    isAnonymous: tribute.isAnonymous,
                                    supporterName: supporter.supporterWallConsent
                                        ? (supporter.isSupporterAnonymous ? null : supporter.supporterName || customerName)
                                        : null,
                                    supporterMessage: supporter.supporterWallConsent ? supporter.supporterMessage : null,
                                    isSupporterAnonymous: supporter.supporterWallConsent && supporter.isSupporterAnonymous,
                                    supporterWallConsent: supporter.supporterWallConsent,
                                    shopifyProductId: productIdStr,
                                    shopifyVariantId: variantIdStr || "unknown",
                                    createdAt: createdAt,
                                },
                                update: {
                                    amount: donationAmount,
                                    orderNumber: order.name,
                                    donorName: tribute.isAnonymous ? null : tribute.donorName || customerName,
                                    donorEmail: tribute.isAnonymous ? null : customerEmail,
                                    tributeType: tribute.tributeType,
                                    honoreeName: tribute.honoreeName,
                                    tributeMessage: tribute.tributeMessage,
                                    isAnonymous: tribute.isAnonymous,
                                    supporterName: supporter.supporterWallConsent
                                        ? (supporter.isSupporterAnonymous ? null : supporter.supporterName || customerName)
                                        : null,
                                    supporterMessage: supporter.supporterWallConsent ? supporter.supporterMessage : null,
                                    isSupporterAnonymous: supporter.supporterWallConsent && supporter.isSupporterAnonymous,
                                    supporterWallConsent: supporter.supporterWallConsent,
                                },
                            });
                            hasCampaignDonation = true;
                            // Set a descriptive name for consolidated email
                            if (!hasDirectDonationProduct && !hasRoundUpDonation) {
                                directDonationName = matchingCampaign.name || "Preset Donation";
                            }
                            // Collect for multi-product email
                            donationLineItems.push({
                                title: item.title || matchingCampaign.name || "Preset Donation",
                                amount: donationAmount.toFixed(2),
                            });
                        } catch (dbError) {
                            console.error(`[Webhook] Failed to save campaign donation for order ${order.name || orderId}:`, dbError);
                            throw dbError;
                        }
                    }
                } catch (error) {
                    console.error(`[Webhook] Error processing donation line item for order ${order.name || orderId}:`, error);
                    throw error;
                }
            }
        }

        // -------------------------
        // STAGING LOGIC: POS / Recurring / Round-up
        // -------------------------
        const settings = await db.posDonationSettings.findUnique({ where: { shop } });
        const roundupSettings = await db.roundUpDonationSettings.findUnique({ where: { shop } });

        const defaultSettings = {
            enabled: true, // Default to true for POS discovery if settings missing
            donationType: "fixed",
            donationBasis: "order",
            donationValue: 5,
            minimumValue: 0,
            orderTag: "galaxy_pos_donation"
        };

        const effectiveSettings = settings || defaultSettings;
        const isSettingsEnabled = effectiveSettings.enabled;
        const DONATION_PRODUCT_ID = config?.productId || "9946640679159";

        let isRecurring = false;
        let recurringSellingPlanId: string | null = null;
        let subscriptionContractId: string | null = null;
        // hasDirectDonationProduct, directDonationName, directDonationAmountCents,
        // hasRoundUpDonation, roundUpAmountCents are now declared before HEAD LOGIC (line ~52)

        // Detection Loop
        for (const lineItem of (order.line_items || [])) {
            const isItemRecurring = !!(lineItem.selling_plan_allocation) || (lineItem.properties || []).some(
                (p) => ["selling_plan", "_selling_plan_id"].includes(p.name || "")
            );
            if (isItemRecurring) {
                const tribute = readTributeDetails(lineItem.properties || [], orderAttributes);
                if (tribute.tributeType) recurringTribute = tribute;
                const supporter = readOrderSupporter(lineItem.properties || []);
                if (supporter.supporterWallConsent || supporter.supporterName || supporter.supporterMessage || supporter.isSupporterAnonymous) {
                    recurringSupporter = supporter;
                }
            }

            // Check for explicit donation product (Preset/Recurring)
            if (String(lineItem.product_id) === String(DONATION_PRODUCT_ID)) {
                hasDirectDonationProduct = true;
                directDonationName = lineItem.title || "Charity Donation";
                const itemPriceCents = Math.round(parseFloat(lineItem.price || "0") * 100) * (lineItem.quantity || 1);
                directDonationAmountCents += itemPriceCents;

                if (isItemRecurring) {
                    recurringDonationAmtCents += itemPriceCents;
                } else {
                    directOneTimeDonationAmtCents += itemPriceCents;
                }

                // Collect for multi-product email
                const itemAmt = (parseFloat(lineItem.price || "0") * (lineItem.quantity || 1)).toFixed(2);
                donationLineItems.push({
                    title: lineItem.title || "Charity Donation",
                    amount: itemAmt,
                    sellingPlan: isItemRecurring ? (lineItem.selling_plan_allocation?.selling_plan_name || "Recurring Donation") : undefined,
                });
            } else if (isItemRecurring) {
                // Robust Fallback: Any other product with a selling plan that was not captured by campaign logic
                const alreadyProcessed = donationLineItems.some(dl => dl.title === lineItem.title);
                if (!alreadyProcessed) {
                    const itemPriceCents = Math.round(parseFloat(lineItem.price || "0") * 100) * (lineItem.quantity || 1);
                    donationAmtCents += itemPriceCents;
                    recurringDonationAmtCents += itemPriceCents;

                    const itemAmt = (parseFloat(lineItem.price || "0") * (lineItem.quantity || 1)).toFixed(2);
                    donationLineItems.push({
                        title: lineItem.title || "Charity Donation",
                        amount: itemAmt,
                        sellingPlan: lineItem.selling_plan_allocation?.selling_plan_name || "Recurring Donation",
                    });
                }
            }

            // Check for Round-Up properties (Standard 'roundup' or Custom 'extra')
            const typeProp = (lineItem.properties || []).find((p) => {
                const nameLower = String(p.name).toLowerCase();
                return nameLower === "type" || nameLower === "_type";
            });

            if (typeProp) {
                const valLower = String(typeProp.value).toLowerCase();
                if (valLower === "roundup" || valLower === "extra") {
                    hasRoundUpDonation = true;
                    const tribute = readTributeDetails(lineItem.properties || [], orderAttributes);
                    if (tribute.tributeType) roundUpTribute = tribute;
                    const supporter = readOrderSupporter(lineItem.properties || []);
                    if (supporter.supporterWallConsent || supporter.supporterName || supporter.supporterMessage || supporter.isSupporterAnonymous) {
                        roundUpSupporter = supporter;
                    }
                    const campaignIdProp = (lineItem.properties || []).find(
                        (p) => ["campaign id", "campaign_id"].includes(String(p.name).toLowerCase()),
                    );
                    if (campaignIdProp && !roundUpCampaignId) {
                        roundUpCampaignId = String(campaignIdProp.value);
                    }
                    const basePrice = parseFloat(lineItem.price || "0") * (lineItem.quantity || 1);
                    const lineDiscount = parseFloat(lineItem.total_discount || "0");
                    roundUpAmountCents += Math.round(Math.max(0, basePrice - lineDiscount) * 100);
                }
            }

            if (lineItem.selling_plan_allocation) {
                isRecurring = true;
                const planId = readLineSellingPlanId(lineItem);
                recurringSellingPlanId = planId ? `gid://shopify/SellingPlan/${planId}` : null;

                if (lineItem.selling_plan_allocation.subscription_contract_id) {
                    subscriptionContractId = lineItem.selling_plan_allocation.subscription_contract_id.includes("gid://")
                        ? lineItem.selling_plan_allocation.subscription_contract_id
                        : `gid://shopify/SubscriptionContract/${lineItem.selling_plan_allocation.subscription_contract_id}`;
                }
            } else {
                const spProp = (lineItem.properties || []).find((p) => p.name === "selling_plan" || p.name === "_selling_plan_id");
                if (spProp) {
                    isRecurring = true;
                    const planId = readLineSellingPlanId(lineItem);
                    recurringSellingPlanId = planId ? `gid://shopify/SellingPlan/${planId}` : null;
                }

                const subProp = (lineItem.properties || []).find((p) => p.name === "subscription_id" || p.name === "_subscription_id");
                if (subProp) {
                    isRecurring = true;
                    subscriptionContractId = String(subProp.value).includes("gid://") ? String(subProp.value) : `gid://shopify/SubscriptionContract/${subProp.value}`;
                }
            }
        }

        // Apply Tagging and Logic (Consolidated Section)
        let isApplicable = false;
        let isPosDonationSource = false;
        let frequency: "one_time" | "monthly" | "weekly" = "one_time";
        let samplePriceCents = 0;

        // Check if this is a renewal order from a billing attempt
        // Shopify uses "subscription_contract" in docs but actually sends
        // "subscription_contract_checkout_one" for auto-renewal orders.
        const isSubscriptionRenewal = order.source_name === "subscription_contract"
            || order.source_name === "subscription_contract_checkout_one";
        if (isSubscriptionRenewal) {
            isRecurring = true;
            isApplicable = true;

            // Shopify renewal orders store contract numeric ID in source_identifier
            if (!subscriptionContractId && order.source_identifier) {
                const sourceId = String(order.source_identifier);
                subscriptionContractId = sourceId.startsWith("gid://")
                    ? sourceId
                    : `gid://shopify/SubscriptionContract/${sourceId}`;
                console.log(`[Webhook] Extracted subscriptionContractId from source_identifier: ${subscriptionContractId}`);
            }

            // Try to find the billing attempt log to copy frequency and contract details
            try {
                // Build search criteria — subscriptionContractId is most reliable
                // Include "pending" status since the billing success webhook may not have fired yet
                const searchCriteria: Prisma.BillingAttemptLogWhereInput[] = [];
                if (subscriptionContractId) {
                    searchCriteria.push({ subscriptionContractId, shop, status: { in: ["success", "pending"] } });
                }
                searchCriteria.push({ orderId: orderIdStr });
                if (customerEmail && customerEmail !== "No Email provided") {
                    searchCriteria.push({ customerEmail, shop, status: { in: ["success", "pending"] } });
                }

                const billingLog = await db.billingAttemptLog.findFirst({
                    where: { OR: searchCriteria },
                    orderBy: { createdAt: "desc" }
                });

                if (billingLog) {
                    subscriptionContractId = subscriptionContractId || billingLog.subscriptionContractId;
                    if (billingLog.frequency?.toLowerCase().includes("week")) {
                        frequency = "weekly";
                    } else if (billingLog.frequency?.toLowerCase().includes("month")) {
                        frequency = "monthly";
                    }
                    console.log(`[Webhook] Renewal frequency from billingLog: ${frequency}`);
                } else {
                    if (subscriptionContractId) {
                        const recLog = await db.recurringDonationLog.findFirst({
                            where: { shop, subscriptionContractId },
                            orderBy: { createdAt: "desc" }
                        });
                        if (recLog) {
                            if (recLog.frequency === "weekly") frequency = "weekly";
                            else if (recLog.frequency === "monthly") frequency = "monthly";
                            console.log(`[Webhook] Renewal frequency from RecurringDonationLog: ${frequency}`);
                        }
                    }
                }

                // Fallback: Query Shopify for contract frequency
                if (frequency === "one_time" && subscriptionContractId && admin) {
                    try {
                        const contractResp = await admin.graphql(`#graphql
                            query getContractFrequency($id: ID!) {
                                subscriptionContract(id: $id) {
                                    id
                                    status
                                    billingPolicy {
                                        interval
                                        intervalCount
                                    }
                                    lines(first: 1) {
                                        edges {
                                            node {
                                                sellingPlanName
                                                currentPrice { amount }
                                            }
                                        }
                                    }
                                }
                            }`, { variables: { id: subscriptionContractId } });
                        const contractJson = await contractResp.json() as GraphQLResult<{
                            subscriptionContract?: {
                                billingPolicy?: { interval?: string | null } | null;
                                lines?: GraphQLConnection<{ sellingPlanName?: string | null }> | null;
                            } | null;
                        }>;
                        const contractData = contractJson.data?.subscriptionContract;
                        const sellingPlanName = contractData?.lines?.edges?.[0]?.node?.sellingPlanName || "";
                        const billingInterval = contractData?.billingPolicy?.interval || "";

                        // Try selling plan name first (e.g. "Weekly Donation", "Monthly Donation")
                        if (sellingPlanName.toLowerCase().includes("week")) {
                            frequency = "weekly";
                        } else if (sellingPlanName.toLowerCase().includes("month")) {
                            frequency = "monthly";
                        }
                        // Fallback to billingPolicy.interval ("WEEK" or "MONTH")
                        else if (billingInterval.toUpperCase() === "WEEK") {
                            frequency = "weekly";
                        } else if (billingInterval.toUpperCase() === "MONTH") {
                            frequency = "monthly";
                        }
                        console.log(`[Webhook] Renewal frequency from GraphQL contract (sellingPlan: "${sellingPlanName}", billingInterval: "${billingInterval}"): ${frequency}`);
                    } catch (gqlErr) {
                        console.error("[Webhook] Error querying contract for frequency:", gqlErr);
                    }
                }
            } catch (err) {
                console.error("Error matching renewal order details from db:", err);
            }
        }

        if (isRecurring && recurringSellingPlanId) {
            isApplicable = true; // Subscriptions are always donations
            if (config) {
                const spId = recurringSellingPlanId.split('/').pop() || "";
                if (config.monthlyPlanId?.includes(spId)) frequency = "monthly";
                else if (config.weeklyPlanId?.includes(spId)) frequency = "weekly";
            }
        }

        // Shopify's subscription contract is the authoritative fallback when a
        // checkout line has no usable selling plan name or allocation ID.
        if (!isSubscriptionRenewal && isRecurring && subscriptionContractId) {
            try {
                const contractResp = await admin.graphql(`#graphql
                    query getCheckoutContractFrequency($id: ID!) {
                        subscriptionContract(id: $id) {
                            billingPolicy { interval }
                            lines(first: 1) { edges { node { sellingPlanName } } }
                        }
                    }
                `, { variables: { id: subscriptionContractId } });
                const contractJson = await contractResp.json() as GraphQLResult<{
                    subscriptionContract?: {
                        billingPolicy?: { interval?: string | null } | null;
                        lines?: GraphQLConnection<{ sellingPlanName?: string | null }> | null;
                    } | null;
                }>;
                const contract = contractJson.data?.subscriptionContract;
                const contractPlanName = String(contract?.lines?.edges?.[0]?.node?.sellingPlanName || "").toLowerCase();
                const contractInterval = String(contract?.billingPolicy?.interval || "").toUpperCase();
                if (contractPlanName.includes("month") || contractInterval === "MONTH") frequency = "monthly";
                else if (contractPlanName.includes("week") || contractInterval === "WEEK") frequency = "weekly";
                console.info("[Webhook] Resolved checkout subscription frequency", {
                    orderName: order.name,
                    planName: contract?.lines?.edges?.[0]?.node?.sellingPlanName || null,
                    interval: contractInterval || null,
                    frequency,
                });
            } catch (error) {
                console.warn("[Webhook] Could not read checkout subscription contract frequency:", error);
            }
        }

        // Detect properties-based subscriptions
        for (const lineItem of (order.line_items || [])) {
            const spProp = (lineItem.properties || []).find((p) => p.name === "selling_plan" || p.name === "_selling_plan_id");
            if (spProp) {
                isRecurring = true;
                isApplicable = true;
            }
            const subProp = (lineItem.properties || []).find((p) => p.name === "subscription_id" || p.name === "_subscription_id");
            if (subProp) {
                isRecurring = true;
                isApplicable = true;
            }
        }
        const checkoutSellingPlanName = (order.line_items || [])
            .map((item) => String(item.selling_plan_allocation?.selling_plan_name || ""))
            .join(" ")
            .toLowerCase();
        if (checkoutSellingPlanName.includes("month")) frequency = "monthly";
        else if (checkoutSellingPlanName.includes("week")) frequency = "weekly";
        const selectedFrequency = (order.line_items || [])
            .flatMap((item) => item.properties || [])
            .find((property) => String(property.name || "").trim().toLowerCase() === "donation frequency")
            ?.value?.toString().trim().toLowerCase();
        if (selectedFrequency === "monthly" || selectedFrequency === "weekly") {
            frequency = selectedFrequency;
        }
        // donationAmtCents already initialized at top
        const totalCents = parseFloat(order.total_price || "0") * 100;
        const minValCents = (effectiveSettings.minimumValue || 0) * 100;

        // Flow A: Explicit Product (Preset/Recurring)
        if (hasDirectDonationProduct) {
            isApplicable = true;
            donationAmtCents += directDonationAmountCents;
            samplePriceCents = totalCents;
        }

        // Flow B: Round-Up Donation
        if (hasRoundUpDonation) {
            isApplicable = true;
            donationAmtCents += roundUpAmountCents;
            if (!hasDirectDonationProduct) {
                directDonationName = roundupSettings?.campaignTitle || "Round-Up Donation";
            }
        }

        if (!isApplicable && isSettingsEnabled) {
            if (!(effectiveSettings.donationType === "percentage" && !hasActiveSubscription(subscription, "canUsePercentageDonation"))) {
                const widgetActive = (order.note_attributes || []).some((attr) => attr.name === "_donation_widget_active" && attr.value === "true");
                const isWeb = order.source_name === "web";
                const isPos = order.source_name === "pos";

                if (isWeb && !widgetActive) {
                    // Skip
                } else if (isPos || widgetActive) {
                    if (effectiveSettings.donationBasis === 'product') {
                        for (const lineItem of (order.line_items || [])) {
                            const itemPriceCents = parseFloat(lineItem.price || "0") * 100;
                            const quantity = lineItem.quantity || 1;
                            const lineTotalCents = itemPriceCents * quantity;

                            if (lineTotalCents >= minValCents) {
                                isApplicable = true;
                                isPosDonationSource = true;
                                donationAmtCents += effectiveSettings.donationType === "percentage"
                                    ? (effectiveSettings.donationValue / 100) * lineTotalCents
                                    : effectiveSettings.donationValue * 100 * quantity;
                            }
                        }
                    } else if (totalCents >= minValCents) {
                        isApplicable = true;
                        isPosDonationSource = true;
                        samplePriceCents = totalCents;
                        const calculatedDonation = effectiveSettings.donationType === "percentage" ? (effectiveSettings.donationValue / 100) * samplePriceCents : effectiveSettings.donationValue * 100;
                        donationAmtCents += calculatedDonation;
                    }
                }
            }
        }

        // Tag donation orders before receipt/activity processing. Keep this
        // mutation independent from the later custom-attribute update so an
        // unrelated OrderInput error cannot prevent donation tags being saved.
        if (admin) {
            const donationOrderTags: string[] = [];
            const donationCustomerTags: string[] = [];
            const isRecurringDonation = isRecurring || hasCampaignRecurring || isSubscriptionRenewal || frequency !== "one_time";
            const planName = (order.line_items || [])
                .map((item) => item.selling_plan_allocation?.selling_plan_name || "")
                .join(" ")
                .toLowerCase();
            const monthlyPlanId = String(config?.monthlyPlanId || "").split("/").pop();
            const weeklyPlanId = String(config?.weeklyPlanId || "").split("/").pop();
            const allocatedPlanIds = (order.line_items || [])
                .map((item) => readLineSellingPlanId(item))
                .filter((id: string | null): id is string => Boolean(id));
            const planNameFrequency = planName.includes("month")
                ? "monthly"
                : planName.includes("week") ? "weekly" : null;
            const configuredPlanFrequency = allocatedPlanIds.some((id: string) => monthlyPlanId && id === monthlyPlanId)
                ? "monthly"
                : allocatedPlanIds.some((id: string) => weeklyPlanId && id === weeklyPlanId) ? "weekly" : null;
            const donationFrequency = frequency !== "one_time"
                ? frequency
                : planNameFrequency || configuredPlanFrequency || null;

            if (hasDirectDonationProduct || hasCampaignRecurring || isSubscriptionRenewal || hasCampaignDonation) {
                if (isRecurringDonation) {
                    if (donationFrequency) {
                        donationOrderTags.push(donationFrequency === "monthly" ? "recurring_monthly_donation" : "recurring_weekly_donation");
                        donationCustomerTags.push(donationFrequency === "monthly" ? "recurring_donor_monthly" : "recurring_donor_weekly");
                    } else {
                        console.error("[Webhook] Recurring donation frequency is unknown; skipped weekly/monthly tags", { orderName: order.name });
                    }
                } else {
                    donationOrderTags.push("preset_donation");
                    donationCustomerTags.push("onetime_donor");
                }
            }
            if (hasRoundUpDonation) donationOrderTags.push(roundupSettings?.donationOrderTag || "roundup_donation");
            const hasPrimaryDonationType = hasDirectDonationProduct || hasCampaignDonation || hasCampaignRecurring || isSubscriptionRenewal;
            if (isPosDonationSource && !hasPrimaryDonationType) {
                donationOrderTags.push(effectiveSettings.orderTag || "galaxy_pos_donation");
            }

            try {
                await addDonationOrderTags(admin, orderIdStr, donationOrderTags);
            } catch (tagError) {
                console.error(`[Webhook] Could not add donation order tags for ${order.name || orderIdStr}:`, tagError);
            }
            const customerId = order.customer_gql_id || order.customer?.admin_graphql_api_id ||
                (order.customer?.id ? `gid://shopify/Customer/${order.customer.id}` : null);
            if (customerId && donationCustomerTags.length) {
                try {
                    await addDonationCustomerTags(admin, customerId, donationCustomerTags);
                } catch (tagError) {
                    console.error(`[Webhook] Could not add donation customer tags for ${order.name || orderIdStr}:`, tagError);
                }
            }
        }

        if (isApplicable || hasCampaignDonation) {
            // Skip if email was already sent
            const [posSent, recSent, roundSent, presetSent] = await Promise.all([
                db.posDonationLog.findFirst({ where: { orderId: orderIdStr, receiptStatus: "sent" } }),
                db.recurringDonationLog.findFirst({ where: { orderId: orderIdStr, receiptStatus: "sent" } }),
                db.roundUpDonationLog.findFirst({ where: { orderId: orderIdStr, receiptStatus: "sent" } }),
                db.donation.findFirst({ where: { orderId: orderId, receiptStatus: "sent" } }),
            ]);

            if (posSent || recSent || roundSent || presetSent) {
                return;
            }

            const donationAmtFormatted = (donationAmtCents / 100).toFixed(2);
           let emailStatus = "pending";
            let sentDate = null;
            let currentCustomerEmail = customerEmail;
            let currentCustomerName = customerName;

            if (admin) {
                try {
                    const resp = await admin.graphql(`#graphql
                        query getOrder($id: ID!) {
                          order(id: $id) {
                            email
                            customer { id }
                            billingAddress { firstName lastName }
                            lineItems(first: 20) {
                              edges {
                                node {
                                  variant {
                                    product {
                                      id
                                      featuredImage {
                                        url
                                      }
                                    }
                                  }
                                }
                              }
                            }
                          }
                        }`,
                        { variables: { id: orderIdStr } }
                    );
                    const data = await resp.json() as GraphQLResult<{
                        order?: {
                            email?: string | null;
                            customer?: { id?: string | null } | null;
                            billingAddress?: { firstName?: string | null; lastName?: string | null } | null;
                            lineItems?: GraphQLConnection<GraphQLOrderLineItem> | null;
                        } | null;
                    }>;
                    const fresh = data.data?.order;
                    if (fresh) {
                        if (fresh.customer?.id) order.customer_gql_id = fresh.customer.id;
                        if (fresh.email) currentCustomerEmail = fresh.email;
                        if (fresh.billingAddress) currentCustomerName = `${fresh.billingAddress.firstName || ""} ${fresh.billingAddress.lastName || ""}`.trim();

                        const gqlLineItems = fresh.lineItems?.edges?.flatMap((edge) => edge ? [edge.node] : []) || [];
                        // Find donation product image to avoid showing wrong product image in mixed carts
                        let gqlDonationItem = gqlLineItems.find((li) => {
                            const productGid = li.variant?.product?.id || "";
                            return productGid.endsWith(`/${DONATION_PRODUCT_ID}`) && li.variant?.product?.featuredImage?.url;
                        });
                        // Fallback: match against donation/campaign line items from webhook payload only
                        if (!gqlDonationItem) {
                            // Collect product IDs of known donation items (global donation product + campaign products)
                            const donationProductIds: string[] = [String(DONATION_PRODUCT_ID)];
                            for (const dli of donationLineItems) {
                                const matchedLi = (order.line_items || []).find((li) => li.title === dli.title);
                                if (matchedLi?.product_id) donationProductIds.push(String(matchedLi.product_id));
                            }
                            gqlDonationItem = gqlLineItems.find((li) => {
                                const productGid = li.variant?.product?.id || "";
                                return donationProductIds.some((pid: string) => productGid.endsWith(`/${pid}`)) && li.variant?.product?.featuredImage?.url;
                            });
                        }
                        if (gqlDonationItem?.variant?.product?.featuredImage?.url) {
                            order.donation_product_image = gqlDonationItem.variant.product.featuredImage.url;
                        }
                    }
                } catch (e) {
                    console.error("GQL Refresh Error:", e);
                }
            }

            // isSubscriptionRenewal is already resolved at the outer scope (line ~307)
            // No re-declaration needed — renewal orders are detected by source_name,
            // while manual checkout recurring orders are handled via hasDirectDonationProduct / hasCampaignRecurring.

            try {
                let loggedAny = false;

                // 1. Recurring Donation (Global subscription product, Campaign with selling plan, OR subscription renewal)
                if ((hasDirectDonationProduct && frequency !== "one_time") || (hasCampaignRecurring && frequency !== "one_time") || (isSubscriptionRenewal && isRecurring)) {
                    // For renewal orders, frequency should already be detected from DB/GraphQL lookups above.
                    // Only as an absolute last resort (all 3 detection methods failed), keep the detected frequency.
                    const logFrequency = frequency;
                    const logAmount = recurringDonationAmtCents > 0
                        ? recurringDonationAmtCents / 100
                        : (directDonationAmountCents > 0 ? directDonationAmountCents / 100 : parseFloat(order.total_price || "0"));
                    if (!recurringTribute.tributeType && subscriptionContractId) {
                        const priorTribute = await db.recurringDonationLog.findFirst({
                            where: {
                                shop,
                                subscriptionContractId,
                                tributeType: { not: null },
                            },
                            orderBy: { createdAt: "desc" },
                        });
                        if (priorTribute?.tributeType && priorTribute.honoreeName) {
                            recurringTribute = {
                                tributeType: priorTribute.tributeType,
                                honoreeName: priorTribute.honoreeName,
                                tributeMessage: priorTribute.tributeMessage,
                                donorName: priorTribute.donorName,
                                isAnonymous: priorTribute.isAnonymous,
                            };
                        }
                    }
                    if (!campaignRecurringId && subscriptionContractId) {
                        const priorCampaignRecurring = await db.recurringDonationLog.findFirst({
                            where: { shop, subscriptionContractId, campaignId: { not: null } },
                            orderBy: { createdAt: "desc" },
                            select: { campaignId: true, campaignName: true, campaignCategory: true },
                        });
                        if (priorCampaignRecurring) {
                            campaignRecurringId = priorCampaignRecurring.campaignId;
                            campaignRecurringCategory = priorCampaignRecurring.campaignCategory;
                            if (priorCampaignRecurring.campaignName && !campaignRecurringNames.length) {
                                campaignRecurringNames.push(priorCampaignRecurring.campaignName);
                            }
                        }
                    }
                    await db.recurringDonationLog.upsert({
                        where: { orderId: orderIdStr },
                        update: {
                            subscriptionContractId: subscriptionContractId,
                            campaignId: campaignRecurringId,
                            campaignName: campaignRecurringNames.join(", ") || null,
                            campaignCategory: campaignRecurringCategory,
                            type: "recurring",
                            frequency: logFrequency,
                            donorName: recurringTribute.isAnonymous ? null : recurringTribute.donorName || currentCustomerName,
                            donorEmail: recurringTribute.isAnonymous ? null : currentCustomerEmail,
                            tributeType: recurringTribute.tributeType,
                            honoreeName: recurringTribute.honoreeName,
                            tributeMessage: recurringTribute.tributeMessage,
                            isAnonymous: recurringTribute.isAnonymous,
                            supporterName: recurringSupporter.supporterWallConsent
                                ? (recurringSupporter.isSupporterAnonymous ? null : recurringSupporter.supporterName || currentCustomerName)
                                : null,
                            supporterMessage: recurringSupporter.supporterWallConsent ? recurringSupporter.supporterMessage : null,
                            isSupporterAnonymous: recurringSupporter.supporterWallConsent && recurringSupporter.isSupporterAnonymous,
                            supporterWallConsent: recurringSupporter.supporterWallConsent,
                        },
                        create: {
                            shop,
                            orderId: orderIdStr,
                            orderNumber: order.name,
                            donationAmount: logAmount,
                            orderTotal: parseFloat(order.total_price || "0"),
                            currency: order.currency || shopFormat.currency,
                            receiptStatus: emailStatus,
                            receiptSentAt: sentDate,
                            sellingPlanId: recurringSellingPlanId,
                            frequency: logFrequency,
                            subscriptionContractId: subscriptionContractId,
                            campaignId: campaignRecurringId,
                            campaignName: campaignRecurringNames.join(", ") || null,
                            campaignCategory: campaignRecurringCategory,
                            type: "recurring",
                            donorName: recurringTribute.isAnonymous ? null : recurringTribute.donorName || currentCustomerName,
                            donorEmail: recurringTribute.isAnonymous ? null : currentCustomerEmail,
                            tributeType: recurringTribute.tributeType,
                            honoreeName: recurringTribute.honoreeName,
                            tributeMessage: recurringTribute.tributeMessage,
                            isAnonymous: recurringTribute.isAnonymous,
                            supporterName: recurringSupporter.supporterWallConsent
                                ? (recurringSupporter.isSupporterAnonymous ? null : recurringSupporter.supporterName || currentCustomerName)
                                : null,
                            supporterMessage: recurringSupporter.supporterWallConsent ? recurringSupporter.supporterMessage : null,
                            isSupporterAnonymous: recurringSupporter.supporterWallConsent && recurringSupporter.isSupporterAnonymous,
                            supporterWallConsent: recurringSupporter.supporterWallConsent,
                        },
                    });
                    // Update frequency variable for downstream tagging/notes if it was defaulted
                    if (isSubscriptionRenewal && frequency === "one_time") {
                        frequency = logFrequency as typeof frequency;
                    }
                    loggedAny = true;
                    console.log(`[Webhook] RecurringDonationLog created for order ${order.name}, frequency: ${logFrequency}`);
                }

                // Guard: skip for subscription renewal orders
                if (hasDirectDonationProduct && frequency === "one_time" && !isSubscriptionRenewal) {
                    try {
                        const donationItem = (order.line_items || []).find((li) => String(li.product_id) === String(DONATION_PRODUCT_ID));
                        const campaignIdProp = donationItem?.properties?.find(
                            (p) => ["campaign id", "campaign_id"].includes(String(p.name).toLowerCase()),
                        ) || orderAttributes.find(
                            (p) => ["campaign id", "campaign_id"].includes(String(p.name || p.key).toLowerCase()),
                        );
                        const campaignIdFromProp = campaignIdProp ? String(campaignIdProp.value) : "";
                        let campaignNameFromProp = "";
                        if (donationItem && donationItem.properties) {
                            const prop = donationItem.properties.find((p) => p.name === "Donation Campaign");
                            if (prop) {
                                campaignNameFromProp = prop.value ?? "";
                            }
                        }
                        if (!campaignNameFromProp) {
                            const campaignNameAttribute = orderAttributes.find(
                                (p) => String(p.name || p.key).toLowerCase() === "donation campaign",
                            );
                            campaignNameFromProp = campaignNameAttribute?.value || "";
                        }

                        let campaign = null;
                        if (campaignIdFromProp) {
                            campaign = await db.campaign.findFirst({
                                where: { id: campaignIdFromProp, shop },
                            });
                        }
                        if (campaignNameFromProp) {
                            campaign = campaign || await db.campaign.findFirst({
                                where: { shop, name: campaignNameFromProp },
                            });
                        }

                        if (!campaign) {
                            campaign = await db.campaign.findFirst({
                                where: {
                                    shop: shop,
                                    OR: [
                                        { name: { contains: "General" } },
                                        { name: { contains: "One-time" } },
                                        { name: { contains: "Donation" } }
                                    ]
                                }
                            });
                        }

                        if (!campaign) {
                            campaign = await db.campaign.findFirst({ where: { shop } });
                        }

                        if (campaign) {
                            const variantIdStr = donationItem?.variant_id?.toString() || "unknown";
                            const tribute = readTributeDetails(donationItem?.properties || [], orderAttributes);
                            const supporter = readOrderSupporter(donationItem?.properties || []);

                            await db.donation.upsert({
                                where: {
                                    orderId_shopifyVariantId: {
                                        orderId: orderId,
                                        shopifyVariantId: variantIdStr,
                                    },
                                },
                                create: {
                                    campaignId: campaign.id,
                                    orderId: orderId,
                                    orderNumber: order.name,
                                    amount: directOneTimeDonationAmtCents / 100,
                                    currency: currency,
                                    donorName: tribute.isAnonymous ? null : tribute.donorName || currentCustomerName,
                                    donorEmail: tribute.isAnonymous ? null : currentCustomerEmail,
                                    tributeType: tribute.tributeType,
                                    honoreeName: tribute.honoreeName,
                                    tributeMessage: tribute.tributeMessage,
                                    isAnonymous: tribute.isAnonymous,
                                    supporterName: supporter.supporterWallConsent
                                        ? (supporter.isSupporterAnonymous ? null : supporter.supporterName || currentCustomerName)
                                        : null,
                                    supporterMessage: supporter.supporterWallConsent ? supporter.supporterMessage : null,
                                    isSupporterAnonymous: supporter.supporterWallConsent && supporter.isSupporterAnonymous,
                                    supporterWallConsent: supporter.supporterWallConsent,
                                    shopifyProductId: String(DONATION_PRODUCT_ID),
                                    shopifyVariantId: variantIdStr,
                                    createdAt: createdAt,
                                    receiptStatus: emailStatus,
                                },
                                update: {
                                    amount: directOneTimeDonationAmtCents / 100,
                                    orderNumber: order.name,
                                    receiptStatus: emailStatus,
                                    donorName: tribute.isAnonymous ? null : tribute.donorName || currentCustomerName,
                                    donorEmail: tribute.isAnonymous ? null : currentCustomerEmail,
                                    tributeType: tribute.tributeType,
                                    honoreeName: tribute.honoreeName,
                                    tributeMessage: tribute.tributeMessage,
                                    isAnonymous: tribute.isAnonymous,
                                    supporterName: supporter.supporterWallConsent
                                        ? (supporter.isSupporterAnonymous ? null : supporter.supporterName || currentCustomerName)
                                        : null,
                                    supporterMessage: supporter.supporterWallConsent ? supporter.supporterMessage : null,
                                    isSupporterAnonymous: supporter.supporterWallConsent && supporter.isSupporterAnonymous,
                                    supporterWallConsent: supporter.supporterWallConsent,
                                },
                            });
                            hasCampaignDonation = true;
                            loggedAny = true;
                        }
                    } catch (dbErr) {
                        console.error("[Webhook] Error saving preset donation to DB:", dbErr);
                    }
                }

                // 3. Round-up Donation
                if (hasRoundUpDonation) {
                    const roundupCampaign = roundUpCampaignId
                        ? await db.campaign.findFirst({ where: { id: roundUpCampaignId, shop } })
                        : null;
                    await db.roundUpDonationLog.upsert({
                        where: { orderId: orderIdStr },
                        update: {
                            type: "roundup",
                            campaignId: roundupCampaign?.id ?? null,
                            donorName: roundUpTribute.isAnonymous ? null : roundUpTribute.donorName || currentCustomerName,
                            donorEmail: roundUpTribute.isAnonymous ? null : currentCustomerEmail,
                            tributeType: roundUpTribute.tributeType,
                            honoreeName: roundUpTribute.honoreeName,
                            tributeMessage: roundUpTribute.tributeMessage,
                            isAnonymous: roundUpTribute.isAnonymous,
                            supporterName: roundUpSupporter.supporterWallConsent
                                ? (roundUpSupporter.isSupporterAnonymous ? null : roundUpSupporter.supporterName || currentCustomerName)
                                : null,
                            supporterMessage: roundUpSupporter.supporterWallConsent ? roundUpSupporter.supporterMessage : null,
                            isSupporterAnonymous: roundUpSupporter.supporterWallConsent && roundUpSupporter.isSupporterAnonymous,
                            supporterWallConsent: roundUpSupporter.supporterWallConsent,
                        },
                        create: {
                            shop,
                            campaignId: roundupCampaign?.id ?? null,
                            orderId: orderIdStr,
                            orderNumber: order.name,
                            donationAmount: roundUpAmountCents / 100,
                            orderTotal: parseFloat(order.total_price || "0"),
                            currency: order.currency || shopFormat.currency,
                            status: "active",
                            receiptStatus: emailStatus,
                            receiptSentAt: sentDate,
                            isResent: false,
                            type: "roundup",
                            donorName: roundUpTribute.isAnonymous ? null : roundUpTribute.donorName || currentCustomerName,
                            donorEmail: roundUpTribute.isAnonymous ? null : currentCustomerEmail,
                            tributeType: roundUpTribute.tributeType,
                            honoreeName: roundUpTribute.honoreeName,
                            tributeMessage: roundUpTribute.tributeMessage,
                            isAnonymous: roundUpTribute.isAnonymous,
                            supporterName: roundUpSupporter.supporterWallConsent
                                ? (roundUpSupporter.isSupporterAnonymous ? null : roundUpSupporter.supporterName || currentCustomerName)
                                : null,
                            supporterMessage: roundUpSupporter.supporterWallConsent ? roundUpSupporter.supporterMessage : null,
                            isSupporterAnonymous: roundUpSupporter.supporterWallConsent && roundUpSupporter.isSupporterAnonymous,
                            supporterWallConsent: roundUpSupporter.supporterWallConsent,
                        },
                    });
                    loggedAny = true;
                }

                // 4. One-time Campaign Preset Donation (updating its status if written during line-items loop)
                if (hasCampaignDonation) {
                    try {
                        await db.donation.updateMany({
                            where: { orderId: orderId, receiptStatus: { not: "sent" } },
                            data: { receiptStatus: emailStatus },
                        });
                        loggedAny = true;
                    } catch (updateErr) {
                        console.warn("[Webhook] Could not update donation receipt status (non-fatal):", updateErr);
                    }
                }

                // 5. Fallback POS Donation (only if no other donation types logged)
                if (!loggedAny) {
                    await db.posDonationLog.upsert({
                        where: { orderId: orderIdStr },
                        update: {
                            type: "pos",
                        },
                        create: {
                            shop,
                            orderId: orderIdStr,
                            orderNumber: order.name,
                            donationAmount: parseFloat(donationAmtFormatted),
                            orderTotal: parseFloat(order.total_price || "0"),
                            currency: order.currency || shopFormat.currency,
                            status: "active",
                            receiptStatus: emailStatus,
                            receiptSentAt: sentDate,
                            isResent: false,
                            type: "pos",
                        },
                    });
                }
            } catch (e) {
                console.error(`[Webhook] Failed to persist donation activity for order ${order.name || orderId}:`, e);
                throw e;
            }

            if (admin) {
                try {
                    const currentAttrs = (order.note_attributes || [])
                        .filter((a) => a.name !== "POS Donation Amount")
                        .map((a) => ({ key: a.name ?? a.key ?? "", value: a.value ?? "" }));

                    const donationLabel = "Donation Amount";
                    const donationTypeLabel = "Donation Type";

                    const activeTypes: string[] = [];
                    if (hasCampaignRecurring && frequency !== "one_time") {
                        activeTypes.push(frequency === "monthly" ? "Monthly" : "Weekly");
                    }
                    if (((hasCampaignDonation && !hasCampaignRecurring) || (hasDirectDonationProduct && frequency === "one_time")) && !isSubscriptionRenewal) {
                        activeTypes.push("Preset");
                    }
                    if (hasDirectDonationProduct && frequency !== "one_time") {
                        activeTypes.push(frequency === "monthly" ? "Monthly" : "Weekly");
                    }
                    if (hasRoundUpDonation) {
                        activeTypes.push("Round-Up");
                    }

                    // ── Fix: Subscription renewal orders should show Weekly/Monthly, not POS ──
                    if (isSubscriptionRenewal && activeTypes.length === 0) {
                        // Use the detected frequency directly (weekly or monthly)
                        activeTypes.push(frequency === "monthly" ? "Monthly" : "Weekly");
                    }

                    if (activeTypes.length === 0) {
                        activeTypes.push("POS");
                    }

                    // Deduplicate and join with comma
                    const uniqueTypes = Array.from(new Set(activeTypes));
                    const typeValue = uniqueTypes.join(", ");

                    // Remove existing if any to ensure fresh values
                    const finalAttrs = currentAttrs.filter((a) => a.key !== donationLabel && a.key !== donationTypeLabel);

                    finalAttrs.push({ key: donationLabel, value: `${order.currency || "$"}${donationAmtFormatted}` });
                    finalAttrs.push({ key: donationTypeLabel, value: typeValue });

                    const orderUpdateResponse = await admin.graphql(`#graphql
                        mutation orderUpdate($input: OrderInput!) { orderUpdate(input: $input) { order { id } userErrors { field message } } }`,
                        { variables: { input: { id: orderIdStr, customAttributes: finalAttrs } } }
                    );
                    const orderUpdateResult = await orderUpdateResponse.json() as GraphQLResult<{
                        orderUpdate?: { userErrors?: Array<{ message: string }> | null } | null;
                    }>;
                    const taggingErrors = [
                        ...(orderUpdateResult.errors || []).map((error) => error.message),
                        ...(orderUpdateResult.data?.orderUpdate?.userErrors || []).map((error) => error.message),
                    ];
                    if (taggingErrors.length) throw new Error(taggingErrors.join("; "));
                } catch (e) {
                    console.error("Tagging Error:", e);
                }
            }

            // --- Send Receipt Email and Update Status ---
            if (currentCustomerEmail !== "No Email provided" && hasActiveSubscription(subscription, "canSendReceiptEmail")) {
                const freqLabel = frequency === "weekly" ? "Weekly" : frequency === "monthly" ? "Monthly" : "One-time";

                const shippingAddr = order.shipping_address
                    ? `${order.shipping_address.name}\n${order.shipping_address.address1}${order.shipping_address.address2 ? ` ${order.shipping_address.address2}` : ""}\n${order.shipping_address.city}, ${order.shipping_address.province_code || ""} ${order.shipping_address.zip}\n${order.shipping_address.country}`
                    : "";
                const billingAddr = order.billing_address
                    ? `${order.billing_address.name}\n${order.billing_address.address1}${order.billing_address.address2 ? ` ${order.billing_address.address2}` : ""}\n${order.billing_address.city}, ${order.billing_address.province_code || ""} ${order.billing_address.zip}\n${order.billing_address.country}`
                    : "";

                // Look for the global donation product first, then fall back to any campaign product
                let donationItem = (order.line_items || []).find((li) => String(li.product_id) === String(DONATION_PRODUCT_ID));
                if (!donationItem && (hasCampaignDonation || donationLineItems.length > 0)) {
                    // For campaign products: find the first line item that matched a campaign
                    donationItem = (order.line_items || []).find((li) => {
                        return li.properties?.some((p) => p.name === "Donation Campaign") || false;
                    }) || (order.line_items || []).find((li) => {
                        // Fallback: check if any line item's product matches a known campaign product or processed list
                        return donationLineItems.some(dl => dl.title === li.title);
                    });
                }

                let interval = frequency === "weekly" ? "WEEK" : "MONTH";
                let intervalCount = 1;

                if (admin) {
                    try {
                        if (recurringSellingPlanId) {
                            const planResp = await admin.graphql(`#graphql
                                query getSellingPlan($id: ID!) {
                                    node(id: $id) {
                                        ... on SellingPlan {
                                            billingPolicy {
                                                ... on SellingPlanRecurringBillingPolicy {
                                                    interval
                                                    intervalCount
                                                }
                                            }
                                        }
                                    }
                                }`, { variables: { id: recurringSellingPlanId } });
                            const planJson = await planResp.json();
                            const policy = planJson.data?.node?.billingPolicy;
                            if (policy) {
                                interval = policy.interval || interval;
                                intervalCount = policy.intervalCount || 1;
                            }
                        } else if (subscriptionContractId) {
                            const contractResp = await admin.graphql(`#graphql
                                query getContract($id: ID!) {
                                    node(id: $id) {
                                        ... on SubscriptionContract {
                                            billingPolicy {
                                                interval
                                                intervalCount
                                            }
                                        }
                                    }
                                }`, { variables: { id: subscriptionContractId } });
                            const contractJson = await contractResp.json() as GraphQLResult<{
                                node?: {
                                    billingPolicy?: {
                                        interval?: string | null;
                                        intervalCount?: number | null;
                                    } | null;
                                } | null;
                            }>;
                            const policy = contractJson.data?.node?.billingPolicy;
                            if (policy) {
                                interval = policy.interval || interval;
                                intervalCount = policy.intervalCount || 1;
                            }
                        }
                    } catch (err) {
                        console.error("[Webhook] Error querying billing policy:", err);
                    }
                }

                let nextBillingDate = "";
                const today = new Date();
                if (interval.toUpperCase() === "WEEK") {
                    today.setDate(today.getDate() + (intervalCount * 7));
                    nextBillingDate = new Intl.DateTimeFormat(shopFormat.locale, { month: "short", day: "numeric", year: "numeric", timeZone: shopFormat.timeZone }).format(today);
                } else if (interval.toUpperCase() === "MONTH") {
                    today.setMonth(today.getMonth() + intervalCount);
                    nextBillingDate = new Intl.DateTimeFormat(shopFormat.locale, { month: "short", day: "numeric", year: "numeric", timeZone: shopFormat.timeZone }).format(today);
                }

                let paymentMethod = "Ending in card";
                if (order.payment_details?.credit_card_number) {
                    const last4 = order.payment_details.credit_card_number.slice(-4);
                    paymentMethod = `Ending in ${last4}`;
                } else if (order.payment_gateway_names?.[0]) {
                    paymentMethod = order.payment_gateway_names[0];
                }

                // Resolve product title: prefer actual line item title, then campaign name
                const resolvedProductTitle = donationItem?.title || campaignRecurringNames[0] || (donationLineItems[0]?.title) || directDonationName;
                const resolvedDonationName = campaignRecurringNames.join(", ") || (donationLineItems.map(d => d.title).join(", ")) || directDonationName;
                const receiptTribute = (order.line_items || [])
                    .map((item) => readTributeDetails(item.properties || [], orderAttributes))
                    .find((details: ReturnType<typeof readTributeDetails>) => details.tributeType)
                    || (recurringTribute.tributeType ? recurringTribute : null)
                    || (roundUpTribute.tributeType ? roundUpTribute : null);

                const res = await sendDonationReceipt({
                    email: currentCustomerEmail,
                    name: currentCustomerName,
                    amount: donationAmtFormatted,
                    orderNumber: order.name || orderIdStr,
                    type: isSubscriptionRenewal ? "renewal" : "receipt",
                    shop,
                    donationName: resolvedDonationName,
                    frequency: freqLabel,
                    shippingAddress: shippingAddr,
                    billingAddress: billingAddr,
                    productTitle: resolvedProductTitle,
                    manageUrl: frequency !== "one_time" ? `https://${shop}/apps/smart-donate/subscriptions` : undefined,
                    nextBillingDate: nextBillingDate,
                    currencyCode: order.currency || shopFormat.currency,
                    locale: shopFormat.locale,
                    timeZone: shopFormat.timeZone,
                    paymentMethod: paymentMethod,
                    tributeType: receiptTribute?.tributeType,
                    honoreeName: receiptTribute?.honoreeName,
                    tributeMessage: receiptTribute?.tributeMessage,
                    productImage: order.donation_product_image,
                    // Pass all donation line items for multi-product email
                    lineItems: donationLineItems.length > 1 ? donationLineItems : undefined,
                });
                if (res.success) {
                    emailStatus = "sent";
                    sentDate = new Date();
                } else {
                    emailStatus = "failed";
                }
            } else {
                emailStatus = currentCustomerEmail !== "No Email provided" ? "skipped" : "failed";
            }

            // Update receiptStatus in DB to final status
            try {
                const updateData = { receiptStatus: emailStatus, receiptSentAt: sentDate };
                await Promise.all([
                    db.posDonationLog.update({ where: { orderId: orderIdStr }, data: updateData }).catch(() => {}),
                    db.recurringDonationLog.update({ where: { orderId: orderIdStr }, data: updateData }).catch(() => {}),
                    db.roundUpDonationLog.update({ where: { orderId: orderIdStr }, data: updateData }).catch(() => {}),
                    db.donation.updateMany({ where: { orderId: orderId }, data: { receiptStatus: emailStatus } }).catch(() => {}),
                ]);
            } catch (err) {
                console.error("[Webhook] Failed to update receipt status:", err);
            }
        }
    } catch (err) {
        console.error("[OrderDonationJob] Fatal processing error:", err);
        throw err;
    }
}

export async function enqueueOrderDonationJob(
    shop: string,
    topic: string,
    payload: ShopifyOrderWebhookPayload,
): Promise<{ id: string } | null> {
    const orderId = payload?.id?.toString();
    if (!orderId) return null;
    const payloadKey = `${shop}:${topic}:${orderId}`;
    return enqueueBackgroundJob({
        shop,
        type: "order_donation",
        payloadKey,
        payloadJson: JSON.stringify({
            order_id: payload.id,
            topic,
            order: payload,
        }),
    });
}

export async function processPendingOrderDonationJobs(options?: {
    maxJobs?: number;
    targetJobId?: string;
}) {
    return drainBackgroundJobs({
        type: "order_donation",
        maxJobs: options?.maxJobs ?? 10,
        targetJobId: options?.targetJobId,
        handler: async ({ shop, admin, payload }) => {
            const topic = String(payload?.topic || "ORDERS_CREATE");
            const orderPayload = payload?.order ?? payload;
            await processOrderDonationInBackground(shop, admin, topic, orderPayload);
        },
    });
}
