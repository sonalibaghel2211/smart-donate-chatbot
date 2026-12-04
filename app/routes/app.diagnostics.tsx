import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import {
  Page,
  Layout,
  Card,
  Button,
  Text,
  BlockStack,
  Banner,
  List,
  Box,
} from "@shopify/polaris";
import shopify, { authenticate } from "../shopify.server";
import db from "../db.server";

type GraphQLResult<Data> = { data?: Data | null };

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);

  // Check current webhooks via GraphQL
  const response = await admin.graphql(
    `#graphql
    query {
      webhookSubscriptions(first: 50) {
        edges {
          node {
            id
            topic
            endpoint {
              __typename
              ... on WebhookHttpEndpoint {
                callbackUrl
              }
            }
          }
        }
      }
      subscriptionContracts(first: 5, reverse: true) {
        edges {
          node {
            id
            status
            originOrder {
              name
            }
          }
        }
      }
    }`
  );

  const jsonResponse = await response.json() as GraphQLResult<{
    webhookSubscriptions?: {
      edges?: Array<{ node: { id: string; topic: string; endpoint: { __typename: string; callbackUrl?: string | null } } }> | null;
    } | null;
    subscriptionContracts?: {
      edges?: Array<{ node: { id: string; status: string; originOrder?: { name?: string | null } | null } }> | null;
    } | null;
  }>;
  const webhooks = jsonResponse.data?.webhookSubscriptions?.edges?.map((edge) => edge.node) || [];
  const nativeContracts = jsonResponse.data?.subscriptionContracts?.edges?.map((edge) => edge.node) || [];

  // Get local DB sync logs
  const syncLogs = await db.recurringDonationLog.findMany({
    where: { shop: session.shop },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: {
      orderId: true,
      orderNumber: true,
      subscriptionContractId: true,
      createdAt: true,
    }
  });

  // ── Enhancement schema check ────────────────────────────────────────
  // Confirms whether the columns added by 20261008125052_enhancements actually
  // reached THIS database. The deploy pipeline runs `prisma migrate deploy`,
  // which aborts without applying anything when the recorded migration history
  // has drifted from prisma/migrations — in which case writes to the new
  // columns fail while every older read keeps working.
  const EXPECTED_COLUMNS: Array<[string, string]> = [
    ["EmailSettings", "receiptAcknowledgementText"],
    ["EmailSettings", "receiptFooterNote"],
    ["EmailSettings", "receiptCancelAcknowledgementText"],
    ["PlanSubscription", "isLegacy"],
    ["PlanSubscription", "legacyBannerDismissed"],
    ["PlanSubscription", "pendingSubscriptionId"],
    ["PlanSubscription", "pendingPlan"],
  ];

  const schemaCheck: {
    columns: Array<{ table: string; column: string; present: boolean; type: string }>;
    rowFormats: Array<{ table: string; rowFormat: string }>;
    migrations: Array<{ name: string; finished: boolean; rolledBack: boolean }>;
    migrationsError: string | null;
    error: string | null;
  } = { columns: [], rowFormats: [], migrations: [], migrationsError: null, error: null };

  try {
    const cols = await db.$queryRaw<
      Array<{ TABLE_NAME: string; COLUMN_NAME: string; COLUMN_TYPE: string }>
    >`SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE
        FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME IN ('EmailSettings', 'PlanSubscription')`;

    const found = new Map(
      cols.map((c) => [`${c.TABLE_NAME}.${c.COLUMN_NAME}`, c.COLUMN_TYPE]),
    );
    schemaCheck.columns = EXPECTED_COLUMNS.map(([table, column]) => ({
      table,
      column,
      present: found.has(`${table}.${column}`),
      type: found.get(`${table}.${column}`) ?? "MISSING",
    }));

    // COMPACT/REDUNDANT store a 768-byte prefix of every TEXT column inline,
    // so EmailSettings (11 TEXT + 11 VARCHAR(191) utf8mb4) can exceed InnoDB's
    // 8126-byte row limit and reject large saves with error 1118.
    const fmts = await db.$queryRaw<
      Array<{ TABLE_NAME: string; ROW_FORMAT: string }>
    >`SELECT TABLE_NAME, ROW_FORMAT
        FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME IN ('EmailSettings', 'PlanSubscription')`;
    schemaCheck.rowFormats = fmts.map((f) => ({
      table: f.TABLE_NAME,
      rowFormat: f.ROW_FORMAT,
    }));

    // Its own try/catch: _prisma_migrations is absent on databases built with
    // `prisma db push`, and that must not hide the column results above.
    try {
      const migs = await db.$queryRaw<
        Array<{ migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }>
      >`SELECT migration_name, finished_at, rolled_back_at
          FROM _prisma_migrations
         ORDER BY started_at`;
      schemaCheck.migrations = migs.map((m) => ({
        name: m.migration_name,
        finished: Boolean(m.finished_at),
        rolledBack: Boolean(m.rolled_back_at),
      }));
    } catch (e) {
      schemaCheck.migrationsError =
        "No _prisma_migrations table on this database (it was built with `prisma db push`, so `prisma migrate deploy` is not what updates it).";
      console.warn("[Diagnostics] Could not read _prisma_migrations:", getErrorMessage(e));
    }
  } catch (e) {
    schemaCheck.error = getErrorMessage(e);
    console.error("[Diagnostics] Schema check failed:", e);
  }

  return {
    shop: session.shop,
    scopes: session.scope,
    webhooks,
    nativeContracts,
    syncLogs,
    schemaCheck,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const formData = await request.formData();
  const action = formData.get("action");

  if (action === "register") {
    try {
      await shopify.registerWebhooks({ session });
      return { success: true, message: "Webhook registration attempt completed. Check server logs." };
    } catch (e) {
      return { success: false, message: `Registration failed: ${getErrorMessage(e)}` };
    }
  }

  if (action === "sync") {
    try {
      // Find all records with NULL contract ID
      const pending = await db.recurringDonationLog.findMany({
        where: { shop: session.shop, subscriptionContractId: null },
        take: 20
      });

      if (pending.length === 0) return { success: true, message: "No pending records found." };

      let syncCount = 0;

      // Fetch recent contracts from Shopify to match
      const response = await admin.graphql(
        `#graphql
        query {
          subscriptionContracts(first: 50, reverse: true) {
            edges {
              node {
                id
                originOrder {
                  id
                  name
                }
              }
            }
          }
        }`
      );
      const json = await response.json() as GraphQLResult<{
        subscriptionContracts?: {
          edges?: Array<{ node: { id: string; originOrder?: { id?: string | null; name?: string | null } | null } }> | null;
        } | null;
      }>;
      const contracts = json.data?.subscriptionContracts?.edges?.map((edge) => edge.node) || [];

      for (const log of pending) {
        const match = contracts.find((contract) =>
          contract.originOrder?.id === log.orderId ||
          contract.originOrder?.name === log.orderNumber
        );

        if (match) {
          await db.recurringDonationLog.update({
            where: { orderId: log.orderId },
            data: { subscriptionContractId: match.id }
          });
          syncCount++;
        }
      }

      return { success: true, message: `Successfully synced ${syncCount} of ${pending.length} pending records.` };
    } catch (e) {
      return { success: false, message: `Sync failed: ${getErrorMessage(e)}` };
    }
  }

  return { success: false, message: "Unknown action" };
};

export default function DiagnosticsPage() {
  const { shop, scopes, webhooks, nativeContracts, syncLogs, schemaCheck } = useLoaderData<typeof loader>();
  const missingColumns = schemaCheck.columns.filter((c) => !c.present);
  const syncFetcher = useFetcher<typeof action>();
  const webhookFetcher = useFetcher<typeof action>();

  const isSyncing = syncFetcher.state !== "idle";
  const isRegistering = webhookFetcher.state !== "idle";

  return (
    <Page title="App Diagnostics">
      <Layout>
        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <Text variant="headingMd" as="h2">Store Information</Text>
              <Text as="p"><strong>Shop:</strong> {shop}</Text>
              <Box paddingBlockStart="200">
                <Text as="p"><strong>Active Scopes:</strong></Text>
                <Text as="p" tone="subdued">{scopes}</Text>
              </Box>
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <Text variant="headingMd" as="h2">Database Schema Check</Text>
              <Text as="p" tone="subdued">
                Whether the columns added by the latest migration exist in the
                database this instance is actually connected to.
              </Text>

              {schemaCheck.error ? (
                <Banner tone="critical" title="Could not read the schema">
                  <p>{schemaCheck.error}</p>
                </Banner>
              ) : null}

              {schemaCheck.columns.length > 0 ? (
                <>
                  {missingColumns.length > 0 ? (
                    <Banner tone="critical" title={`${missingColumns.length} column(s) missing — the migration never ran on this database`}>
                      <p>
                        Saves that write these fields will fail. Reconcile the
                        Prisma migration history, then run{" "}
                        <code>npx prisma migrate deploy</code> and check that it
                        reports the migration as applied.
                      </p>
                    </Banner>
                  ) : (
                    <Banner tone="success" title="All expected columns are present" />
                  )}

                  <List type="bullet">
                    {schemaCheck.columns.map((c) => (
                      <List.Item key={`${c.table}.${c.column}`}>
                        <code>{c.table}.{c.column}</code>{" "}
                        {c.present ? (
                          <Text as="span" tone="subdued">{c.type}</Text>
                        ) : (
                          <Text as="span" tone="critical">MISSING</Text>
                        )}
                      </List.Item>
                    ))}
                  </List>

                  <Box paddingBlockStart="200">
                    <Text as="p"><strong>Row formats:</strong></Text>
                    <List type="bullet">
                      {schemaCheck.rowFormats.map((f) => (
                        <List.Item key={f.table}>
                          <code>{f.table}</code>: {f.rowFormat}
                          {f.rowFormat !== "Dynamic" && f.rowFormat !== "Compressed" ? (
                            <Text as="span" tone="critical">
                              {" "}— large saves can fail with InnoDB error 1118 (row too large)
                            </Text>
                          ) : null}
                        </List.Item>
                      ))}
                    </List>
                  </Box>

                  <Box paddingBlockStart="200">
                    <Text as="p"><strong>Applied migrations:</strong></Text>
                    {schemaCheck.migrationsError ? (
                      <Text as="p" tone="critical">{schemaCheck.migrationsError}</Text>
                    ) : null}
                    <List type="bullet">
                      {schemaCheck.migrations.map((m) => (
                        <List.Item key={m.name}>
                          <code>{m.name}</code>
                          {!m.finished ? <Text as="span" tone="critical"> — never finished</Text> : null}
                          {m.rolledBack ? <Text as="span" tone="critical"> — rolled back</Text> : null}
                        </List.Item>
                      ))}
                    </List>
                  </Box>
                </>
              ) : null}
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Banner tone="info" title="About Subscription Scopes">
            <p>
              This app uses <code>write_own_subscription_contracts</code> scope, which means <strong>only this app</strong> can
              query and manage subscription contracts it created. If you test queries in Shopify's GraphiQL app or another tool,
              contracts will appear empty or return "invalid" — this is expected behavior, not a bug.
              The contracts shown below are fetched by this app's own authenticated API and confirm everything is working correctly.
            </p>
          </Banner>
        </Layout.Section>

        <Layout.Section variant="oneHalf">
          <Card>
             <BlockStack gap="400">
                <Text variant="headingMd" as="h2">Native Shopify API Data</Text>
                <Text as="p" tone="subdued">Top 5 recent contracts from Shopify GraphQL</Text>
                {nativeContracts.length > 0 ? (
                  <List type="bullet">
                    {nativeContracts.map((c) => (
                      <List.Item key={c.id}>
                        <strong>Order {c.originOrder?.name || "N/A"}:</strong> <br/>
                        <code>{c.id}</code> ({c.status})
                      </List.Item>
                    ))}
                  </List>
                ) : (
                  <Text as="p" tone="critical">No native contracts returned from Shopify API.</Text>
                )}
             </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section variant="oneHalf">
          <Card>
            <BlockStack gap="400">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text variant="headingMd" as="h2">Database Sync Logs</Text>
                <syncFetcher.Form method="post">
                  <input type="hidden" name="action" value="sync" />
                  <Button
                    variant="primary"
                    loading={isSyncing}
                    submit
                  >
                    Sync All Missing Contracts
                  </Button>
                </syncFetcher.Form>
              </div>

              {syncFetcher.data?.message && (
                <Banner tone={syncFetcher.data.success ? "success" : "critical"}>
                  <p>{syncFetcher.data.message}</p>
                </Banner>
              )}

              <Text as="p" tone="subdued">Latest 10 records in recurringDonationLog</Text>
              {syncLogs.length > 0 ? (
                <div style={{ maxHeight: '400px', overflowY: 'auto' }}>
                  <List type="bullet">
                    {syncLogs.map((log, i) => (
                      <List.Item key={i}>
                        <strong>Order Name: {log.orderNumber || "N/A"}</strong><br/>
                        <Text as="span" tone="subdued">DB OrderID: {log.orderId || "MISSING"}</Text><br/>
                        {log.subscriptionContractId ? (
                          <Text as="span" tone="success">Synced: <code>{log.subscriptionContractId}</code></Text>
                        ) : (
                          <Text as="span" tone="critical">Sync Pending (NULL)</Text>
                        )}
                      </List.Item>
                    ))}
                  </List>
                </div>
              ) : (
                <Text as="p" tone="subdued">No local logs found.</Text>
              )}
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text variant="headingMd" as="h2">Registered Webhooks</Text>
                <webhookFetcher.Form method="post">
                  <input type="hidden" name="action" value="register" />
                  <Button
                    variant="primary"
                    loading={isRegistering}
                    submit
                  >
                    Force Webhook Registration
                  </Button>
                </webhookFetcher.Form>
              </div>

              {webhookFetcher.data?.message && (
                <Banner tone={webhookFetcher.data.success ? "success" : "critical"}>
                  <p>{webhookFetcher.data.message}</p>
                </Banner>
              )}

              <List type="bullet">
                {webhooks.map((wh) => (
                  <List.Item key={wh.id}>
                    <strong>{wh.topic}</strong> → {wh.endpoint.callbackUrl || wh.endpoint.__typename}
                  </List.Item>
                ))}
              </List>
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
