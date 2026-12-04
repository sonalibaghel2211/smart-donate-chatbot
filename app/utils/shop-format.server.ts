import type { authenticate } from "../shopify.server";

type AdminApi = Awaited<ReturnType<typeof authenticate.admin>>["admin"];

export interface ShopFormatSettings {
  currency: string;
  locale: string;
  timeZone: string;
}

// Used only when Shopify cannot tell us the primary locale and the request
// carries no Accept-Language (webhooks, crons).
const DEFAULT_LOCALE = "en";

type GraphqlError = { message?: string; extensions?: { code?: string } };

function graphqlErrorsOf(error: unknown): GraphqlError[] {
  const errors = (error as { body?: { errors?: unknown } })?.body?.errors as
    | { graphQLErrors?: GraphqlError[] }
    | GraphqlError[]
    | undefined;
  return Array.isArray(errors) ? errors : errors?.graphQLErrors ?? [];
}

// shop.currencyCode / shop.ianaTimezone need no special scope. shopLocales needs
// read_locales, which stores that installed before the scope was added (and
// have not re-approved scopes since) do not have: Shopify answers ACCESS_DENIED
// and the Shopify client throws for the WHOLE query. With both fields in one
// query that failed every page, webhook and cron that formats money/dates for
// those stores. The two are therefore fetched separately, and only the locale
// lookup is allowed to fail.
export async function getShopFormatSettings(
  admin: AdminApi,
  request?: Request,
): Promise<ShopFormatSettings> {
  const [shopResult, localeResult] = await Promise.allSettled([
    admin.graphql(`#graphql
      query ShopFormatSettings {
        shop {
          currencyCode
          ianaTimezone
        }
      }
    `).then((response) => response.json()),
    admin.graphql(`#graphql
      query ShopPrimaryLocale {
        shopLocales {
          locale
          primary
        }
      }
    `).then((response) => response.json()),
  ]);

  // Auth failures arrive as a thrown Response (re-auth redirect / 401) and must
  // reach the framework untouched — from either query.
  for (const result of [shopResult, localeResult]) {
    if (result.status === "rejected" && result.reason instanceof Response) throw result.reason;
  }
  if (shopResult.status === "rejected") throw shopResult.reason;

  const shopBody = shopResult.value as { data?: any; errors?: GraphqlError[] } | undefined;
  const shop = shopBody?.data?.shop;
  if (!shop?.currencyCode || !shop?.ianaTimezone) {
    throw new Error(
      `Could not load Shopify shop format settings: ${(shopBody?.errors ?? [])
        .map((error: GraphqlError) => error.message)
        .filter(Boolean)
        .join("; ") || "Shop currency or timezone is unavailable."}`,
    );
  }

  let primaryLocale: string | undefined;
  if (localeResult.status === "fulfilled") {
    primaryLocale = localeResult.value?.data?.shopLocales?.find(
      (shopLocale: { primary?: boolean }) => shopLocale.primary,
    )?.locale;
  } else {
    const errors = graphqlErrorsOf(localeResult.reason);
    const accessDenied = errors.some((error) => error.extensions?.code === "ACCESS_DENIED");
    console.warn(
      "[shop-format] Shopify primary locale unavailable; using fallback locale.",
      accessDenied
        ? "Store has not granted the read_locales scope — the merchant must re-approve app scopes."
        : (localeResult.reason as Error)?.message,
    );
  }

  const locale =
    primaryLocale ||
    request?.headers.get("accept-language")?.split(",")[0]?.split(";")[0]?.trim() ||
    DEFAULT_LOCALE;

  return {
    currency: shop.currencyCode,
    locale,
    timeZone: shop.ianaTimezone,
  };
}