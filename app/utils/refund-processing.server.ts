import db from "../db.server";
import { sendDonationReceipt } from "./sendgrid.server";
import { hasActiveSubscription } from "./features";
import { executeAdminGraphql } from "./shopify-admin.server";

export async function processRefundInBackground(
    shop: string,
    admin: any,
    refund: any,
    jobId?: string,
    workerId?: string,
): Promise<void> {
    const orderIdStr = `gid://shopify/Order/${refund.order_id}`;
    const assertLease = async () => {
        if (!jobId || !workerId) return;
        const activeLease = await db.backgroundJob.count({
            where: {
                id: jobId,
                status: "processing",
                leaseOwner: workerId,
                nextRunAt: { gt: new Date() },
            },
        });
        if (activeLease !== 1) {
            throw new Error(`Refund job ${jobId} lease is no longer owned by worker ${workerId}`);
        }
        await db.backgroundJob.updateMany({
            where: {
                id: jobId,
                status: "processing",
                leaseOwner: workerId,
                nextRunAt: { gt: new Date() },
            },
            data: { nextRunAt: new Date(Date.now() + 10 * 60_000) },
        });
    };

    try {
        // ── Parallelize all DB lookups ──
        const [posLog, recLog, roundLog, presetLogs] = await Promise.all([
            db.posDonationLog.findFirst({ where: { orderId: orderIdStr } }),
            db.recurringDonationLog.findFirst({ where: { orderId: orderIdStr } }),
            db.roundUpDonationLog.findFirst({ where: { orderId: orderIdStr } }),
            db.donation.findMany({ where: { orderId: refund.order_id.toString() } }),
        ]);

        let donationFound = false;
        let refundAmount = 0;
        let refundFreq = "Donation";

        // ── Update statuses in parallel ──
        const updatePromises: Promise<any>[] = [];

        if (posLog) {
            updatePromises.push(
                db.posDonationLog.update({ where: { orderId: orderIdStr }, data: { status: "refunded" } })
            );
            donationFound = true;
            refundAmount = posLog.donationAmount;
            refundFreq = "POS";
        }

        if (recLog) {
            updatePromises.push(
                db.recurringDonationLog.update({ where: { orderId: orderIdStr }, data: { status: "refunded" } })
            );
            donationFound = true;
            refundAmount = recLog.donationAmount;
            refundFreq = recLog.frequency === "weekly" ? "Weekly" : "Monthly";
        }

        if (roundLog) {
            updatePromises.push(
                db.roundUpDonationLog.update({ where: { orderId: orderIdStr }, data: { status: "refunded" } })
            );
            donationFound = true;
            refundAmount = roundLog.donationAmount;
            refundFreq = "Round-Up";
        }

        if (presetLogs.length > 0) {
            updatePromises.push(
                db.donation.updateMany({ where: { orderId: refund.order_id.toString() }, data: { status: "refunded" } })
            );
            donationFound = true;
            refundAmount = presetLogs.reduce((sum, d) => sum + d.amount, 0);
            refundFreq = "Preset";
        }

        // Run all status updates in parallel
        if (updatePromises.length > 0) {
            await Promise.all(updatePromises);
        }

        if (!donationFound) {
            return; // Not a donation order — nothing to process
        }

        // ── Fetch plan subscription for feature gating ──
        const subscription = await db.planSubscription.findUnique({
            where: { shop },
        });
        const hasActiveSub = subscription && subscription.status === "active";

        if (!admin) {
            console.warn(`[Refund Webhook] No admin context for ${shop}, skipping order fetch/update`);
            throw new Error(`Shopify admin context unavailable for shop ${shop}`);
        }
        await assertLease();

        // ── Fetch order details for email / tagging ──
        let order: any = null;
        try {
            const orderResponse = await executeAdminGraphql(
                admin,
                "getRefundOrder",
                `#graphql
                query getOrder($id: ID!) {
                    order(id: $id) {
                        id
                        name
                        email
                        tags
                        billingAddress {
                            firstName
                            lastName
                        }
                    }
                }`,
                { variables: { id: orderIdStr } }
            );
            const orderData = await orderResponse.json();
            order = orderData.data?.order;
            if (!order) {
                throw new Error(`Refund order ${orderIdStr} was not found`);
            }
        } catch (gqlErr) {
            console.error(`[Refund Webhook] GraphQL order fetch failed for ${orderIdStr}:`, gqlErr);
            throw gqlErr;
        }

        // ── Send refund email ──
        let emailError: Error | null = null;
        if (order && order.email) {
            const customerName = order.billingAddress
                ? `${order.billingAddress.firstName || ""} ${order.billingAddress.lastName || ""}`.trim()
                : "";
            try {
                const job = jobId
                    ? await db.backgroundJob.findUnique({ where: { id: jobId }, select: { refundEmailSent: true, refundOrderTagged: true } })
                    : null;
                if (!job?.refundEmailSent && hasActiveSubscription(subscription, "canSendRefundEmail")) {
                    const emailResult = await sendDonationReceipt({
                        email: order.email,
                        name: customerName,
                        amount: refundAmount.toFixed(2),
                        orderNumber: order.name,
                        type: "refund",
                        shop,
                        frequency: refundFreq,
                        idempotencyKey: jobId ? `refund-${jobId}` : undefined,
                    });
                    if (!emailResult.success) {
                        throw new Error(`Refund email delivery failed: ${emailResult.error || "unknown SMTP error"}`);
                    }
                    if (jobId) {
                        const checkpoint = await db.backgroundJob.updateMany({
                            where: { id: jobId, ...(workerId ? { leaseOwner: workerId } : {}) },
                            data: { refundEmailSent: true },
                        });
                        if (checkpoint.count !== 1) {
                            throw new Error(`Refund job ${jobId} lost its email checkpoint lease`);
                        }
                    }
                }
            } catch (emailErr) {
                console.error("[Refund Webhook] Failed to send refund email:", emailErr);
                emailError = emailErr instanceof Error ? emailErr : new Error(String(emailErr));
            }
        }

        // ── Tag the order ──
        if (hasActiveSub && order) {
            await assertLease();
            const job = jobId
                ? await db.backgroundJob.findUnique({ where: { id: jobId }, select: { refundOrderTagged: true } })
                : null;
            if (!job?.refundOrderTagged) {
                try {
                    const rawTags = order.tags || [];
                    const existingTags: string[] = Array.isArray(rawTags)
                        ? rawTags
                        : String(rawTags).split(",").map((t: string) => t.trim()).filter(Boolean);

                    if (!existingTags.includes("donation_refunded")) {
                        existingTags.push("donation_refunded");
                    }
                    if (!existingTags.includes("Refunded")) {
                        existingTags.push("Refunded");
                    }

                    const input = {
                        id: orderIdStr,
                        tags: existingTags,
                    };

                    const updateResponse = await executeAdminGraphql(
                        admin,
                        "tagRefundedOrder",
                        `#graphql
                        mutation orderUpdate($input: OrderInput!) {
                            orderUpdate(input: $input) {
                                userErrors {
                                    field
                                    message
                                }
                            }
                        }`,
                        { variables: { input } }
                    );

                    const updateData = await updateResponse.json();
                    if (updateData.data?.orderUpdate?.userErrors?.length > 0) {
                        console.error("[Refund Webhook] Order tag update errors:", updateData.data.orderUpdate.userErrors);
                        throw new Error(updateData.data.orderUpdate.userErrors.map((error: any) => error.message).join("; "));
                    }
                    if (!updateData.data?.orderUpdate) {
                        throw new Error(`Refund order tagging returned no result for ${orderIdStr}`);
                    }
                    if (jobId) {
                        const checkpoint = await db.backgroundJob.updateMany({
                            where: { id: jobId, ...(workerId ? { leaseOwner: workerId } : {}) },
                            data: { refundOrderTagged: true },
                        });
                        if (checkpoint.count !== 1) {
                            throw new Error(`Refund job ${jobId} lost its order-tag checkpoint lease`);
                        }
                    }
                } catch (tagErr) {
                    console.error("[Refund Webhook] Failed to tag order:", tagErr);
                    throw tagErr;
                }
            }
        }

        if (emailError) {
            throw emailError;
        }
    } catch (err) {
        console.error(`[Refund Webhook] Background processing error for order ${refund.order_id}:`, err);
        throw err;
    }
}
