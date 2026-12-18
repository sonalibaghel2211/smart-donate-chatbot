import type { LoaderFunctionArgs } from "react-router";
import { unauthenticated } from "../shopify.server";
import db from "../db.server";
import { sendDonationReceipt } from "../utils/sendgrid.server";
import { hasActiveSubscription } from "../utils/features";
import { getShopFormatSettings } from "../utils/shop-format.server";
import { getCalendarDateInTimeZone } from "../utils/campaign-dates";
import { isCronAuthorized, unauthorizedCronResponse } from "../utils/cron-auth.server";
import {
    acquireLeaseLock,
    releaseLeaseLock,
    fetchAllSubscriptionContracts,
} from "../utils/cron-helpers.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
    if (!isCronAuthorized(request)) return unauthorizedCronResponse();

    console.log(`[Cron] Starting subscription reminders check at ${new Date().toISOString()}`);

    // 1. Get all shops with potential subscriptions
    const shops = await db.session.findMany({
        distinct: ['shop'],
        select: { shop: true }
    });

    const results = {
        processedShops: 0,
        remindersSent: 0,
        errors: [] as string[]
    };

    for (const { shop } of shops) {
        const shopLockKey = `cron_reminders:${shop}`;
        let hasLock = false;
        try {
            // 2. Check if shop has reminder feature enabled
            const subscription = await db.planSubscription.findUnique({ where: { shop } });

            if (!hasActiveSubscription(subscription, "canSendReminders")) {
                console.log(`[Cron] Skipping shop ${shop} - reminders not supported or subscription inactive.`);
                continue;
            }

            hasLock = await acquireLeaseLock(shopLockKey, shop, "CRON_REMINDERS");
            if (!hasLock) {
                console.log(`[Cron] Skipping shop ${shop} - another reminder run holds the lock.`);
                continue;
            }

            // 3. Get unauthenticated admin context
            const { admin } = await unauthenticated.admin(shop);
            const shopFormat = await getShopFormatSettings(admin, request);

            results.processedShops++;

            // 4. Fetch all active subscriptions from Shopify (cursor-paginated)
            const { edges: contracts, errors: gqlErrors } = await fetchAllSubscriptionContracts(
                admin,
                "status:active",
            );
            if (gqlErrors.length > 0) {
                throw new Error(gqlErrors.join("; "));
            }

            for (const edge of contracts) {
                const contract = edge.node;
                const nextBillingDate = new Date(contract.nextBillingDate);

                // Calculate target date (3 days from now)
                const targetDate = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

                // Check if billing date is the target date (comparing only Year-Month-Day)
                const isTargetDate =
                    getCalendarDateInTimeZone(nextBillingDate, shopFormat.timeZone) ===
                    getCalendarDateInTimeZone(targetDate, shopFormat.timeZone);

                if (isTargetDate) {
                    const orderId = contract.originOrder?.name || contract.id;

                    // 5. Check if we already sent a reminder for THIS billing date
                    const existingSub = await db.subscription.findUnique({
                        where: { orderId: orderId }
                    });

                    const reminderSentForThisDate = existingSub?.reminderSentForDate &&
                        getCalendarDateInTimeZone(new Date(existingSub.reminderSentForDate), shopFormat.timeZone) ===
                        getCalendarDateInTimeZone(nextBillingDate, shopFormat.timeZone);

                    if (!reminderSentForThisDate) {
                        console.log(`[Cron] Sending reminder to ${contract.customer?.email} for shop ${shop}`);

                        const line = contract.lines.edges[0]?.node;
                        const amount = line?.currentPrice?.amount || "0.00";
                        const frequency = line?.sellingPlanName || "Subscription";
                        const customerName = `${contract.customer?.firstName || ""} ${contract.customer?.lastName || ""}`.trim() || "Donor";

                        const emailRes = await sendDonationReceipt({
                            email: contract.customer?.email,
                            name: customerName,
                            amount: amount,
                            orderNumber: contract.originOrder?.name || "N/A",
                            shop: shop,
                            type: "reminder",
                            frequency: frequency,
                            nextBillingDate: new Intl.DateTimeFormat(shopFormat.locale, {
                                month: "short",
                                day: "numeric",
                                year: "numeric",
                                timeZone: shopFormat.timeZone,
                            }).format(nextBillingDate),
                            currencyCode: contract.currencyCode || shopFormat.currency,
                            locale: shopFormat.locale,
                            timeZone: shopFormat.timeZone,
                            donationName: line?.title || "Recurring Donation",
                            manageUrl: `https://${shop}/apps/smart-donate/subscriptions`
                        });

                        // Stagger sending to avoid spam filters and rate limits
                        await new Promise((resolve) => setTimeout(resolve, 1000));

                        if (emailRes.success) {
                            results.remindersSent++;
                            // 6. Record that we sent the reminder
                            await db.subscription.upsert({
                                where: { orderId: orderId },
                                create: {
                                    shop,
                                    customerId: contract.customer?.id || "",
                                    orderId: orderId,
                                    status: "active",
                                    frequency: frequency,
                                    amount: parseFloat(amount),
                                    currency: contract.currencyCode || shopFormat.currency,
                                    nextBillingDate: nextBillingDate,
                                    reminderSentForDate: nextBillingDate,
                                    lastReminderDate: new Date()
                                },
                                update: {
                                    reminderSentForDate: nextBillingDate,
                                    lastReminderDate: new Date()
                                }
                            });
                        } else {
                            console.error(`[Cron] Failed to send reminder to ${contract.customer?.email}:`, emailRes.error);
                        }
                    }
                }
            }
        } catch (err) {
            const msg = `Error processing shop ${shop}: ${err instanceof Error ? err.message : String(err)}`;
            console.error(`[Cron] ${msg}`);
            results.errors.push(msg);
        } finally {
            if (hasLock) {
                await releaseLeaseLock(shopLockKey);
            }
        }
    }

    return new Response(JSON.stringify({
        success: true,
        processedShops: results.processedShops,
        remindersSent: results.remindersSent,
        errors: results.errors,
        timestamp: new Date().toISOString()
    }), {
        headers: { "Content-Type": "application/json" }
    });
};
