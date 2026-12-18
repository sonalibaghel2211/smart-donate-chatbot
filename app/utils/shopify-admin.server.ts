export async function executeAdminGraphql(
    admin: any,
    operationName: string,
    query: string | null | undefined,
    options?: { variables?: Record<string, unknown> },
) {
    if (typeof query !== "string" || !query.trim()) {
        throw new Error(`[Shopify GraphQL] Empty operation body: ${operationName}`);
    }

    try {
        const response = await admin.graphql(query, options);
        if (typeof response?.ok === "boolean" && !response.ok) {
            throw new Error(`[Shopify GraphQL] ${operationName} HTTP ${response.status}`);
        }
        if (response?.clone) {
            const body = await response.clone().json();
            if (Array.isArray(body?.errors) && body.errors.length > 0) {
                const messages = body.errors.map((item: any) => item?.message).filter(Boolean);
                throw new Error(`[Shopify GraphQL] ${operationName} returned errors: ${messages.join("; ")}`);
            }
        }
        return response;
    } catch (error) {
        const status = (error as any)?.status;
        console.error("[Shopify GraphQL] Request failed", {
            operationName,
            status,
            message: error instanceof Error ? error.message : String(error),
        });
        throw error;
    }
}
