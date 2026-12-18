import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
    const { admin } = await authenticate.public.appProxy(request);
    const url = new URL(request.url);
    // Shopify includes logged_in_customer_id in the signed app-proxy query.
    // Use it as the identity source; customer_id is only a client request and
    // must match that authenticated identity before any customer lookup.
    const authenticatedCustomerId = url.searchParams.get("logged_in_customer_id");
    const requestedCustomerId = url.searchParams.get("customer_id");
    const canonicalCustomerId = (id: string | null) =>
        id?.replace(/^gid:\/\/shopify\/Customer\//, "") || null;
    const trustedCustomerId = canonicalCustomerId(authenticatedCustomerId);
    const requestedId = canonicalCustomerId(requestedCustomerId);

    if (!trustedCustomerId || !/^\d+$/.test(trustedCustomerId)) {
        return new Response(JSON.stringify({ hasSubscription: false, error: "Customer authentication required" }), {
            status: 401,
            headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" },
        });
    }

    if (!requestedId || requestedId !== trustedCustomerId) {
        return new Response(JSON.stringify({ hasSubscription: false, error: "Forbidden" }), {
            status: 403,
            headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" },
        });
    }

    if (!admin) {
        return new Response(JSON.stringify({ hasSubscription: false }), {
            headers: { "Content-Type": "application/json" },
        });
    }

    try {
        const response = await admin.graphql(
            `#graphql
      query getCustomerSubscriptions($customerId: ID!) {
        customer(id: $customerId) {
          subscriptionContracts(first: 25) {
            edges {
              node {
                id
                status
                lines(first: 1) {
                  edges {
                    node {
                      title
                      sellingPlan {
                        name
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }`,
            { variables: { customerId: `gid://shopify/Customer/${trustedCustomerId}` } }
        );

        const json = await response.json();
        const contracts = json?.data?.customer?.subscriptionContracts?.edges ?? [];
        const contract = contracts
            .map((edge: { node: any }) => edge.node)
            .find((node: { status: string }) => node.status === "ACTIVE" || node.status === "PAUSED");

        if (contract) {
            const line = contract.lines.edges[0]?.node;
            const planName = line?.sellingPlan?.name || "Donation";
            const frequency = planName.toLowerCase().includes("monthly") ? "monthly" : "weekly";

            return new Response(
                JSON.stringify({
                    hasSubscription: true,
                    contractId: contract.id,
                    status: contract.status,
                    planName: planName,
                    frequency: frequency,
                }),
                { headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" } }
            );
        }
    } catch (err) {
        console.error("Error fetching subscription status:", err);
    }

    return new Response(JSON.stringify({ hasSubscription: false }), {
        headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" },
    });
};
