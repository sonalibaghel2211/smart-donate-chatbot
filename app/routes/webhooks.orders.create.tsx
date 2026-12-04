import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import {
    enqueueOrderDonationJob,
    processPendingOrderDonationJobs,
    readLineSellingPlanId,
} from "../utils/order-processing.server";

export const action = async ({ request }: ActionFunctionArgs) => {
    const { shop, payload, topic } = await authenticate.webhook(request);

    if (topic !== "ORDERS_CREATE" && topic !== "ORDERS_PAID") {
        console.warn(`[Webhook] Unexpected topic: ${topic}`);
        return new Response(null, { status: 400 });
    }

    const orderPayload = payload as any;
    console.info("[Webhook] Received donation order event", {
        topic,
        shop,
        orderName: orderPayload?.name,
        lineItemCount: Array.isArray(orderPayload?.line_items) ? orderPayload.line_items.length : 0,
        sellingPlans: (orderPayload?.line_items || []).map((item: any) => ({
            id: readLineSellingPlanId(item),
            name: item.selling_plan_allocation?.selling_plan_name || null,
            selectedFrequency: (item.properties || []).find((property: any) =>
                String(property.name || "").trim().toLowerCase() === "donation frequency",
            )?.value || null,
        })),
    });

    const orderId = orderPayload?.id?.toString();
    if (!orderId) {
        return new Response("OK - invalid order id", { status: 200 });
    }

    // COD guard: skip pending payments on orders/create; orders/paid will queue when paid.
    if (topic === "ORDERS_CREATE" && orderPayload.financial_status === "pending") {
        return new Response("OK - pending payment, awaiting orders/paid", { status: 200 });
    }

    try {
        const job = await enqueueOrderDonationJob(shop, topic, orderPayload);
        if (job) {
            // Process asynchronously after returning 200 so webhook response stays well under 5s.
            setImmediate(() => {
                void processPendingOrderDonationJobs({ maxJobs: 1, targetJobId: job.id }).catch((err) => {
                    console.error(`[Webhook] Async order job ${job.id} error (will retry via cron):`, err);
                });
            });
        }
    } catch (error) {
        console.error(`[Webhook] Failed to queue ${topic} order ${orderId} for ${shop}:`, error);
        return new Response("Failed to queue donation order", { status: 500 });
    }

    return new Response("OK", { status: 200 });
};
