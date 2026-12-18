import type { ActionFunctionArgs } from "react-router";
import type { Prisma } from "@prisma/client";
import { authenticate } from "../shopify.server";
import db from "../db.server";

type CustomerRedactionIdentity = {
  shop: string;
  customerId: string | null;
  customerEmail: string | null;
  orderIds: string[];
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload, topic } = await authenticate.webhook(request);
  if (topic !== "CUSTOMERS_REDACT") {
    return new Response("Unexpected webhook topic", { status: 400 });
  }

  const customer = payload.customer || {};
  const customerId = normalizeCustomerId(customer.id);
  const customerEmail = normalizeEmail(customer.email);
  const orderIds = normalizeOrderIds(payload.orders_to_redact);
  if (!shop || (!customerId && !customerEmail && orderIds.length === 0)) {
    console.error("[Compliance] Customer redact payload is missing usable customer/order identifiers");
    return new Response("Missing customer/order identifiers", { status: 400 });
  }

  try {
    await redactCustomerData({ shop, customerId, customerEmail, orderIds });
    console.log(`[Compliance] Customer redaction completed for shop ${shop}`);
    return new Response("OK", { status: 200 });
  } catch (error) {
    console.error(`[Compliance] Customer redaction failed for shop ${shop}:`, error);
    // A non-success response lets Shopify retry the idempotent redaction.
    return new Response("Customer redaction failed", { status: 500 });
  }
};

async function redactCustomerData(identity: CustomerRedactionIdentity) {
  const { shop, customerId, customerEmail, orderIds } = identity;
  // Prefer Shopify's customer/order identifiers. Email is a fallback only
  // when Shopify did not provide either stronger identifier, avoiding broad
  // redaction of another customer who happens to share an email address.
  const matchedEmail = !customerId && orderIds.length === 0 ? customerEmail : null;
  const requestedCustomerIdValues = customerId
    ? [customerId, `gid://shopify/Customer/${customerId}`]
    : [];
  const linkedCustomerData = await findCustomerLinks(identity, requestedCustomerIdValues);
  const customerIdValues = [...new Set([
    ...requestedCustomerIdValues,
    ...linkedCustomerData.customerIds.flatMap((id) => [id, `gid://shopify/Customer/${id}`]),
  ])];
  const contractIds = linkedCustomerData.contractIds;
  const customerSubscriptionConditions: Record<string, unknown>[] = [];
  if (customerIdValues.length) customerSubscriptionConditions.push({ customerId: { in: customerIdValues } });
  if (matchedEmail) customerSubscriptionConditions.push({ customerEmail: matchedEmail });
  if (orderIds.length) customerSubscriptionConditions.push({ orderId: { in: orderIds } });
  const contractConditions: Record<string, unknown>[] = [];
  if (contractIds.length) contractConditions.push({ subscriptionContractId: { in: contractIds } });
  const donorOrderConditions: Record<string, unknown>[] = [];
  if (matchedEmail) donorOrderConditions.push({ donorEmail: matchedEmail });
  if (customerEmail && customerId && orderIds.length === 0) {
    // Also redact orderless donation rows for this customer email when Shopify omits orders_to_redact.
    donorOrderConditions.push({ donorEmail: customerEmail, orderId: null });
  }
  if (orderIds.length) donorOrderConditions.push({ orderId: { in: orderIds } });
  const financialLogConditions: Record<string, unknown>[] = [];
  if (matchedEmail) financialLogConditions.push({ customerEmail: matchedEmail });
  if (customerEmail && orderIds.length === 0 && contractIds.length === 0) {
    // Failed billing attempts / recovery rows can have orderId: null without a CustomerSubscription link.
    financialLogConditions.push({ customerEmail, orderId: null });
  }
  if (orderIds.length) financialLogConditions.push({ orderId: { in: orderIds } });
  financialLogConditions.push(...contractConditions);

  await db.$transaction(async (tx) => {
    // Donation rows retain amount/currency/status for history, but lose donor,
    // tribute, supporter, receipt-message, and Shopify order identifiers.
    if (donorOrderConditions.length) {
      await tx.donation.updateMany({
        where: { campaign: { shop }, OR: donorOrderConditions },
        data: {
          donorEmail: null,
          donorName: null,
          message: null,
          tributeType: null,
          honoreeName: null,
          tributeMessage: null,
          isAnonymous: true,
          supporterName: null,
          supporterMessage: null,
          isSupporterAnonymous: true,
          supporterWallConsent: false,
          orderId: null,
          orderNumber: null,
          receiptStatus: "redacted",
        },
      });
    }

    // These order logs use non-null unique order IDs, so replace each matching
    // Shopify ID with a row-specific opaque marker while retaining aggregates.
    if (donorOrderConditions.length || contractConditions.length) {
      const recurringRows = await tx.recurringDonationLog.findMany({
        where: {
          shop,
          OR: [...donorOrderConditions, ...contractConditions],
        },
        select: { id: true },
      });
      for (const row of recurringRows) {
        await tx.recurringDonationLog.update({
          where: { id: row.id, shop },
          data: {
            donorEmail: null,
            donorName: null,
            tributeType: null,
            honoreeName: null,
            tributeMessage: null,
            isAnonymous: true,
            supporterName: null,
            supporterMessage: null,
            isSupporterAnonymous: true,
            supporterWallConsent: false,
            orderId: redactedReference("order", row.id),
            orderNumber: null,
            subscriptionContractId: null,
            receiptStatus: "redacted",
          },
        });
      }

      const roundUpRows = await tx.roundUpDonationLog.findMany({
        where: { shop, OR: donorOrderConditions },
        select: { id: true },
      });
      for (const row of roundUpRows) {
        await tx.roundUpDonationLog.update({
          where: { id: row.id, shop },
          data: {
            donorEmail: null,
            donorName: null,
            tributeType: null,
            honoreeName: null,
            tributeMessage: null,
            isAnonymous: true,
            supporterName: null,
            supporterMessage: null,
            isSupporterAnonymous: true,
            supporterWallConsent: false,
            orderId: redactedReference("order", row.id),
            orderNumber: null,
            receiptStatus: "redacted",
          },
        });
      }
    }

    // POS logs contain no name/email, but the order identifiers are customer-
    // linked and are replaced so donation totals remain available.
    if (orderIds.length) {
      const posRows = await tx.posDonationLog.findMany({
        where: { shop, orderId: { in: orderIds } },
        select: { id: true },
      });
      for (const row of posRows) {
        await tx.posDonationLog.update({
          where: { id: row.id, shop },
          data: {
            orderId: redactedReference("order", row.id),
            orderNumber: null,
            receiptStatus: "redacted",
          },
        });
      }
    }

    // Stop local reminder scheduling for a redacted customer. Native Shopify
    // subscription contracts are not changed by this data-erasure webhook.
    if (customerIdValues.length || orderIds.length) {
      const localSubscriptionConditions: Record<string, unknown>[] = [];
      if (customerIdValues.length) localSubscriptionConditions.push({ customerId: { in: customerIdValues } });
      if (orderIds.length) localSubscriptionConditions.push({ orderId: { in: orderIds } });
      await tx.subscription.deleteMany({
        where: { shop, OR: localSubscriptionConditions },
      });
    }

    if (customerSubscriptionConditions.length) {
      const customerSubscriptionRows = await tx.customerSubscription.findMany({
        where: { shop, OR: customerSubscriptionConditions },
        select: { id: true },
      });
      for (const row of customerSubscriptionRows) {
        await tx.customerSubscription.update({
          where: { id: row.id, shop },
          data: {
            customerId: redactedReference("customer", row.id),
            customerName: null,
            customerEmail: null,
            orderId: null,
            orderName: null,
            subscriptionId: null,
            status: "redacted",
          },
        });
      }
    }

    // Clear recovery queue entries so scheduled jobs cannot continue using the
    // erased customer's contract. A per-row replacement preserves uniqueness.
    if (financialLogConditions.length) {
      const recoveryRows = await tx.paymentRecoveryLog.findMany({
        where: { shop, OR: financialLogConditions },
        select: { id: true },
      });
      for (const row of recoveryRows) {
        await tx.paymentRecoveryLog.update({
          where: { id: row.id, shop },
          data: {
            subscriptionContractId: redactedReference("contract", row.id),
            orderId: null,
            orderNumber: null,
            customerEmail: null,
            customerName: null,
            errorCode: null,
            errorMessage: null,
            donationName: null,
            status: "redacted",
            nextRetryDate: null,
          },
        });
      }

      const billingRows = await tx.billingAttemptLog.findMany({
        where: { shop, OR: financialLogConditions },
        select: { id: true },
      });
      for (const row of billingRows) {
        await tx.billingAttemptLog.update({
          where: { id: row.id, shop },
          data: {
            subscriptionContractId: redactedReference("contract", row.id),
            billingAttemptId: null,
            orderId: null,
            orderNumber: null,
            customerEmail: null,
            customerName: null,
            errorCode: null,
            errorMessage: null,
            donationName: null,
            idempotencyKey: null,
            rawPayload: null,
          },
        });
      }
    }

    if (orderIds.length) {
      await tx.webhookProcessingLock.deleteMany({ where: { shop, orderId: { in: orderIds } } });
      await removeRefundJobsForOrders(tx, shop, orderIds);
    }
  }, { maxWait: 5000, timeout: 15000 });
}

async function findCustomerLinks(
  identity: CustomerRedactionIdentity,
  customerIdValues: string[],
) {
  const conditions: Record<string, unknown>[] = [];
  if (customerIdValues.length) conditions.push({ customerId: { in: customerIdValues } });
  if (!identity.customerId && identity.orderIds.length === 0 && identity.customerEmail) {
    conditions.push({ customerEmail: identity.customerEmail });
  }
  if (identity.orderIds.length) conditions.push({ orderId: { in: identity.orderIds } });
  if (!conditions.length) return { customerIds: [], contractIds: [] };

  const subscriptions = await db.customerSubscription.findMany({
    where: { shop: identity.shop, OR: conditions },
    select: { customerId: true, subscriptionId: true },
  });
  return {
    customerIds: [...new Set(subscriptions
      .map(({ customerId }) => normalizeCustomerId(customerId))
      .filter((id): id is string => Boolean(id)))],
    contractIds: [...new Set(subscriptions
      .map(({ subscriptionId }) => subscriptionId)
      .filter((id): id is string => Boolean(id)))],
  };
}

async function removeRefundJobsForOrders(
  tx: Prisma.TransactionClient,
  shop: string,
  orderIds: string[],
) {
  const redactedOrderIds = new Set(orderIds.map(orderNumericId).filter((id): id is string => Boolean(id)));
  if (!redactedOrderIds.size) return;

  const batchSize = 200;
  let cursorId: string | undefined;
  const matchingJobIds: string[] = [];

  let hasMore = true;
  while (hasMore) {
    const jobs = await tx.backgroundJob.findMany({
      where: { shop, type: { in: ["refund", "order_donation"] } },
      select: { id: true, payload: true },
      orderBy: { id: "asc" },
      take: batchSize,
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
    });
    if (!jobs.length) break;

    for (const job of jobs) {
      try {
        const body = JSON.parse(job.payload);
        const orderId = orderNumericId(body?.order_id ?? body?.orderId ?? body?.order?.id);
        if (orderId && redactedOrderIds.has(orderId)) {
          matchingJobIds.push(job.id);
        }
      } catch {
        // Ignore unparseable job payloads
      }
    }

    if (jobs.length < batchSize) {
      hasMore = false;
    } else {
      cursorId = jobs[jobs.length - 1].id;
    }
  }

  if (matchingJobIds.length) {
    await tx.backgroundJob.deleteMany({ where: { shop, id: { in: matchingJobIds } } });
  }
}

function normalizeCustomerId(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  const id = raw.replace(/^gid:\/\/shopify\/Customer\//, "");
  return /^\d+$/.test(id) ? id : null;
}

function normalizeEmail(value: unknown): string | null {
  const email = String(value ?? "").trim().toLowerCase();
  return email || null;
}

function normalizeOrderIds(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.flatMap((value) => {
    const id = orderNumericId(value);
    return id ? [id, `gid://shopify/Order/${id}`] : [];
  }))];
}

function orderNumericId(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  const id = raw.replace(/^gid:\/\/shopify\/Order\//, "");
  return /^\d+$/.test(id) ? id : null;
}

function redactedReference(kind: string, rowId: string) {
  return `redacted:${kind}:${rowId}`;
}
