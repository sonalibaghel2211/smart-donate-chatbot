import type { LoaderFunctionArgs } from "react-router";
import { isCronAuthorized, unauthorizedCronResponse } from "../utils/cron-auth.server";
import { processPendingOrderDonationJobs } from "../utils/order-processing.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
    if (!isCronAuthorized(request)) return unauthorizedCronResponse();

    const result = await processPendingOrderDonationJobs({ maxJobs: 20 });
    return Response.json(result);
};
