import type { LoaderFunctionArgs } from "react-router";
import { processRefundInBackground } from "../utils/refund-processing.server";
import { isCronAuthorized, unauthorizedCronResponse } from "../utils/cron-auth.server";
import { drainBackgroundJobs } from "../utils/background-jobs.server";
import { processPendingOrderDonationJobs } from "../utils/order-processing.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
    if (!isCronAuthorized(request)) return unauthorizedCronResponse();

    const refundResults = await drainBackgroundJobs({
        type: "refund",
        maxJobs: 20,
        handler: async ({ shop, admin, payload, jobId, workerId }) => {
            await processRefundInBackground(shop, admin, payload, jobId, workerId);
        },
    });

    const orderResults = await processPendingOrderDonationJobs({ maxJobs: 20 });

    return Response.json({
        ...refundResults,
        orderJobs: orderResults,
    });
};
