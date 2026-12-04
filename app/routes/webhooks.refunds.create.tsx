import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
    const { shop, payload, topic } = await authenticate.webhook(request);

    if (topic !== "REFUNDS_CREATE") {
        return new Response(null, { status: 400 });
    }

    const refund = payload as any;
    if (!refund.order_id) return new Response(null, { status: 200 });

    const refundIdValue = refund.id ?? refund.admin_graphql_api_id;
    if (refundIdValue === undefined || refundIdValue === null || String(refundIdValue).trim() === "") {
        console.error(`[Refund Webhook] Missing stable refund ID for shop ${shop} and order ${refund.order_id}`);
        return new Response("Missing stable refund ID", { status: 400 });
    }
    const refundId = String(refundIdValue);
    const payloadKey = `${shop}:${refundId}`;
    try {
        const existing = await db.backgroundJob.findUnique({
            where: { shop_type_payloadKey: { shop, type: "refund", payloadKey } },
        });

        if (!existing) {
            try {
                await db.backgroundJob.create({
                    data: {
                        type: "refund",
                        payloadKey,
                        payload: JSON.stringify(refund),
                        shop,
                    },
                });
            } catch (createErr: any) {
                if (createErr?.code === "P2002") {
                    await db.backgroundJob.updateMany({
                        where: { shop, type: "refund", payloadKey, status: "failed" },
                        data: {
                            status: "pending",
                            nextRunAt: new Date(),
                            attempts: 0,
                            lastError: null,
                            leaseOwner: null,
                            payload: JSON.stringify(refund),
                        },
                    });
                } else {
                    throw createErr;
                }
            }
        } else if (existing.status === "failed") {
            await db.backgroundJob.updateMany({
                where: { id: existing.id, status: "failed" },
                data: {
                    status: "pending",
                    nextRunAt: new Date(),
                    attempts: 0,
                    lastError: null,
                    leaseOwner: null,
                    payload: JSON.stringify(refund),
                },
            });
        }
    } catch (error) {
        console.error(`[Refund Webhook] Failed to queue refund ${refundId} for ${shop}`, {
            message: error instanceof Error ? error.message : String(error),
        });
        return new Response("Failed to queue refund", { status: 500 });
    }

    return new Response("OK", { status: 200 });
};
