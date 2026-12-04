import db from "../db.server";

/**
 * Acquires a time-bounded lease lock backed by WebhookProcessingLock.
 * Reclaims expired locks older than `ttlMs`. Returns false if actively held.
 */
export async function acquireLeaseLock(
    lockKey: string,
    shop: string,
    topic: string,
    ttlMs = 5 * 60_000,
): Promise<boolean> {
    const cutoff = new Date(Date.now() - ttlMs);
    await db.webhookProcessingLock.deleteMany({
        where: {
            orderId: lockKey,
            createdAt: { lt: cutoff },
        },
    });

    try {
        await db.webhookProcessingLock.create({
            data: {
                orderId: lockKey,
                shop,
                topic,
            },
        });
        return true;
    } catch (error: any) {
        if (error?.code === "P2002") {
            return false;
        }
        throw error;
    }
}

export async function releaseLeaseLock(lockKey: string): Promise<void> {
    await db.webhookProcessingLock.deleteMany({
        where: { orderId: lockKey },
    }).catch(() => {});
}

/**
 * Fetches all subscription contracts matching `query` across cursor pages.
 */
export async function fetchAllSubscriptionContracts(
    admin: any,
    query: string,
    maxPages = 100,
): Promise<{ edges: any[]; errors: string[] }> {
    const allEdges: any[] = [];
    let after: string | null = null;
    let page = 0;

    while (page < maxPages) {
        page++;
        const response = await admin.graphql(
            `#graphql
            query getSubscriptionContractsPage($first: Int!, $after: String, $query: String!) {
                subscriptionContracts(first: $first, after: $after, query: $query) {
                    edges {
                        node {
                            id
                            status
                            nextBillingDate
                            currencyCode
                            customer {
                                id
                                email
                                firstName
                                lastName
                            }
                            lines(first: 1) {
                                edges {
                                    node {
                                        title
                                        sellingPlanName
                                        currentPrice {
                                            amount
                                        }
                                    }
                                }
                            }
                            originOrder {
                                id
                                name
                            }
                        }
                    }
                    pageInfo {
                        hasNextPage
                        endCursor
                    }
                }
            }`,
            {
                variables: {
                    first: 50,
                    after,
                    query,
                },
            },
        );

        const json: any = await response.json();
        if (json.errors && json.errors.length > 0) {
            return {
                edges: allEdges,
                errors: json.errors.map((e: any) => e.message),
            };
        }

        const connection = json.data?.subscriptionContracts;
        const edges = connection?.edges || [];
        allEdges.push(...edges);

        const hasNextPage = Boolean(connection?.pageInfo?.hasNextPage);
        const endCursor = connection?.pageInfo?.endCursor || null;
        if (!hasNextPage || !endCursor) {
            break;
        }
        after = endCursor;
    }

    return { edges: allEdges, errors: [] };
}
