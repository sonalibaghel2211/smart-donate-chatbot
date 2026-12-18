import type { ActionFunctionArgs } from "react-router";
import { randomUUID } from "node:crypto";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { sendGdprDataRequestEmail } from "../utils/sendgrid.server";

type ExportData = Record<string, unknown[]>;

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload, topic } = await authenticate.webhook(request);
  if (topic !== "CUSTOMERS_DATA_REQUEST") {
    return new Response("Unexpected webhook topic", { status: 400 });
  }

  const customer = payload?.customer || {};
  const customerId = normalizeId(customer.id, "Customer");
  const customerEmail = typeof customer.email === "string" ? customer.email.trim() : "";
  const orderIds = normalizeIds(payload?.orders_requested, "Order");
  if (!shop || (!customerId && !customerEmail && orderIds.length === 0)) {
    return new Response("Missing customer/order identifiers", { status: 400 });
  }

  const requestId = String(payload?.data_request?.id || randomUUID());
  try {
    const priorDelivery = await db.backgroundJob.findUnique({
      where: {
        shop_type_payloadKey: {
          shop,
          type: "compliance_audit",
          payloadKey: requestId,
        },
      },
    });
    if (priorDelivery?.status === "completed") {
      return new Response("OK", { status: 200 });
    }
    await recordComplianceEvent({ shop, requestId, status: "received" });
    const result = await collectCustomerData({ shop, customerId, customerEmail, orderIds });
    const emailResult = await sendGdprDataRequestEmail({
      shop,
      customerEmail: customerEmail || null,
      customerId: customerId || null,
      data: {
        customer: { id: customer.id ?? null, email: customerEmail || null, phone: customer.phone ?? null },
        ...result.data,
      },
    });
    if (!emailResult.success) throw new Error("Customer data export delivery failed");
    await recordComplianceEvent({ shop, requestId, status: "delivered", counts: result.counts });
    return new Response("OK", { status: 200 });
  } catch {
    try {
      await recordComplianceEvent({ shop, requestId, status: "failed" });
    } catch {
      // The request still returns a retryable failure if audit storage is unavailable.
    }
    console.error(`[Compliance] Customer data export failed for shop ${shop}; Shopify may retry.`);
    return new Response("Customer data export failed", { status: 500 });
  }
};

async function collectCustomerData(identity: {
  shop: string;
  customerId: string;
  customerEmail: string;
  orderIds: string[];
}) {
  const { shop, customerId, customerEmail, orderIds } = identity;
  const customerIds = customerId ? [customerId, `gid://shopify/Customer/${customerId}`] : [];
  const emails = customerEmail ? [...new Set([customerEmail, customerEmail.toLowerCase()])] : [];
  const orderIdForms = orderIds.flatMap((id) => [id, `gid://shopify/Order/${id}`]);
  const [donationsByOrder, recurringByOrder, roundUpByOrder, posByOrder] = await Promise.all([
    orderIdForms.length ? db.donation.findMany({ where: { campaign: { shop }, orderId: { in: orderIdForms } }, select: { orderNumber: true } }) : [],
    orderIdForms.length ? db.recurringDonationLog.findMany({ where: { shop, orderId: { in: orderIdForms } }, select: { orderNumber: true } }) : [],
    orderIdForms.length ? db.roundUpDonationLog.findMany({ where: { shop, orderId: { in: orderIdForms } }, select: { orderNumber: true } }) : [],
    orderIdForms.length ? db.posDonationLog.findMany({ where: { shop, orderId: { in: orderIdForms } }, select: { orderNumber: true } }) : [],
  ]);
  const orderNumbers = [...new Set([...donationsByOrder, ...recurringByOrder, ...roundUpByOrder, ...posByOrder]
    .map((row) => row.orderNumber).filter((value): value is string => Boolean(value)))];
  const customerSubscriptionWhere: Record<string, unknown>[] = [];
  if (customerIds.length) customerSubscriptionWhere.push({ customerId: { in: customerIds } });
  if (emails.length) customerSubscriptionWhere.push({ customerEmail: { in: emails } });
  if (orderIdForms.length) customerSubscriptionWhere.push({ orderId: { in: orderIdForms } });
  if (orderNumbers.length) customerSubscriptionWhere.push({ orderName: { in: orderNumbers } });
  const customerSubscriptions = customerSubscriptionWhere.length
    ? await db.customerSubscription.findMany({ where: { shop, OR: customerSubscriptionWhere } }) : [];
  const contractIds = [...new Set(customerSubscriptions.map((row) => row.subscriptionId).filter((id): id is string => Boolean(id)))];

  const donationWhere: Record<string, unknown>[] = [];
  if (emails.length) donationWhere.push({ donorEmail: { in: emails } });
  if (orderIdForms.length) donationWhere.push({ orderId: { in: orderIdForms } });
  if (orderNumbers.length) donationWhere.push({ orderNumber: { in: orderNumbers } });
  const logWhere: Record<string, unknown>[] = [];
  if (emails.length) logWhere.push({ donorEmail: { in: emails } });
  if (orderIdForms.length) logWhere.push({ orderId: { in: orderIdForms } });
  if (orderNumbers.length) logWhere.push({ orderNumber: { in: orderNumbers } });
  if (contractIds.length) logWhere.push({ subscriptionContractId: { in: contractIds } });
  const financialWhere: Record<string, unknown>[] = [];
  if (emails.length) financialWhere.push({ customerEmail: { in: emails } });
  if (orderIdForms.length) financialWhere.push({ orderId: { in: orderIdForms } });
  if (orderNumbers.length) financialWhere.push({ orderNumber: { in: orderNumbers } });
  if (contractIds.length) financialWhere.push({ subscriptionContractId: { in: contractIds } });

  const [donations, recurringDonationLogs, roundUpDonationLogs, posDonationLogs, subscriptions,
    paymentRecoveryLogs, billingAttemptLogs, webhookProcessingLocks] = await Promise.all([
    donationWhere.length ? db.donation.findMany({ where: { campaign: { shop }, OR: donationWhere } }) : [],
    logWhere.length ? db.recurringDonationLog.findMany({ where: { shop, OR: logWhere } }) : [],
    (emails.length || orderIdForms.length || orderNumbers.length) ? db.roundUpDonationLog.findMany({
      where: { shop, OR: [...(emails.length ? [{ donorEmail: { in: emails } }] : []), ...(orderIdForms.length ? [{ orderId: { in: orderIdForms } }] : []), ...(orderNumbers.length ? [{ orderNumber: { in: orderNumbers } }] : [])] },
    }) : [],
    orderIdForms.length || orderNumbers.length ? db.posDonationLog.findMany({ where: { shop, OR: [...(orderIdForms.length ? [{ orderId: { in: orderIdForms } }] : []), ...(orderNumbers.length ? [{ orderNumber: { in: orderNumbers } }] : [])] } }) : [],
    customerIds.length || orderIdForms.length || orderNumbers.length ? db.subscription.findMany({
      where: { shop, OR: [...(customerIds.length ? [{ customerId: { in: customerIds } }] : []), ...(orderIdForms.length ? [{ orderId: { in: orderIdForms } }] : []), ...(orderNumbers.length ? [{ orderId: { in: orderNumbers } }] : [])] },
    }) : [],
    financialWhere.length ? db.paymentRecoveryLog.findMany({ where: { shop, OR: financialWhere } }) : [],
    financialWhere.length ? db.billingAttemptLog.findMany({ where: { shop, OR: financialWhere } }) : [],
    orderIdForms.length ? db.webhookProcessingLock.findMany({
      where: { shop, orderId: { in: orderIdForms } },
      // The Shopify order ID is the only customer-linkable field on this
      // operational lock; omit its internal topic, timestamp, and row ID.
      select: { orderId: true },
    }) : [],
  ]);
  const orderIdSet = new Set(orderIdForms);
  const backgroundJobs = orderIdSet.size
    ? (await db.backgroundJob.findMany({
        where: { shop, type: { in: ["refund", "order_donation"] } },
        select: { type: true, status: true, payload: true, createdAt: true },
      })).flatMap((job) => {
        try {
          const body = JSON.parse(job.payload);
          const jobOrderId = normalizeId(body?.order_id ?? body?.orderId ?? body?.order?.id, "Order");
          return jobOrderId && orderIds.includes(jobOrderId)
            ? [{ type: job.type, status: job.status, orderId: jobOrderId, createdAt: job.createdAt }]
            : [];
        } catch {
          return [];
        }
      })
    : [];

  const sanitizedRecoveryLogs = paymentRecoveryLogs.map(({ id: _id, ...rest }) => rest);
  const sanitizedBillingAttemptLogs = billingAttemptLogs.map(
    ({ id: _id, rawPayload: _rawPayload, idempotencyKey: _idempotencyKey, ...rest }) => rest,
  );

  const data: ExportData = {
    donations,
    recurringDonationLogs,
    roundUpDonationLogs,
    posDonationLogs,
    customerSubscriptions,
    subscriptions,
    paymentRecoveryLogs: sanitizedRecoveryLogs,
    billingAttemptLogs: sanitizedBillingAttemptLogs,
    backgroundJobs,
    webhookProcessingLocks,
  };
  const counts = Object.fromEntries(Object.entries(data).map(([key, rows]) => [key, rows.length]));
  return { data, counts };
}

function normalizeId(value: unknown, resource: "Customer" | "Order"): string {
  if (value === null || value === undefined || value === "") return "";
  return String(value).replace(new RegExp(`^gid://shopify/${resource}/`), "");
}

function normalizeIds(values: unknown, resource: "Customer" | "Order"): string[] {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.map((value) => normalizeId(value, resource)).filter(Boolean))];
}

async function recordComplianceEvent(event: {
  shop: string; requestId: string; status: "received" | "delivered" | "failed"; counts?: Record<string, number>;
}) {
  const now = new Date();
  const dbStatus = event.status === "delivered" ? "completed" : event.status;
  const payload = JSON.stringify({
    timestamp: now.toISOString(),
    requestId: event.requestId,
    status: event.status,
    ...(event.counts ? { counts: event.counts } : {}),
  });

  await db.backgroundJob.upsert({
    where: {
      shop_type_payloadKey: {
        shop: event.shop,
        type: "compliance_audit",
        payloadKey: event.requestId,
      },
    },
    create: {
      shop: event.shop,
      type: "compliance_audit",
      payloadKey: event.requestId,
      status: dbStatus,
      payload,
    },
    update: {
      status: dbStatus,
      payload,
    },
  });

  // Clean up expired compliance audit records older than 90 days.
  await db.backgroundJob.deleteMany({
    where: {
      shop: event.shop,
      type: "compliance_audit",
      createdAt: { lt: new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000) },
    },
  }).catch(() => {});
}
