import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { DEFAULT_PROJECT_ID } from "../utils/support-projects";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);
  if (topic !== "SHOP_REDACT") {
    return new Response("Unexpected webhook topic", { status: 400 });
  }
  if (!shop) {
    return new Response("Missing shop domain", { status: 400 });
  }

  try {
    await db.$transaction(async (tx) => {
      // Remove dependent shop records before campaigns. Campaign deletion
      // cascades to donations through the Prisma relation in schema.prisma.
      await tx.session.deleteMany({ where: { shop } });
      await tx.posDonationSettings.deleteMany({ where: { shop } });
      await tx.blockConfig.deleteMany({ where: { shop } });
      await tx.posDonationLog.deleteMany({ where: { shop } });
      await tx.emailSettings.deleteMany({ where: { shop } });
      await tx.planSubscription.deleteMany({ where: { shop } });
      await tx.recurringDonationConfig.deleteMany({ where: { shop } });
      await tx.appSettings.deleteMany({ where: { shop } });
      await tx.recurringDonationLog.deleteMany({ where: { shop } });
      await tx.roundUpDonationSettings.deleteMany({ where: { shop } });
      await tx.roundUpDonationLog.deleteMany({ where: { shop } });
      await tx.subscription.deleteMany({ where: { shop } });
      await tx.customerSubscription.deleteMany({ where: { shop } });
      await tx.paymentRecoverySettings.deleteMany({ where: { shop } });
      await tx.paymentRecoveryLog.deleteMany({ where: { shop } });
      await tx.billingAttemptLog.deleteMany({ where: { shop } });
      await tx.webhookProcessingLock.deleteMany({ where: { shop } });
      await tx.backgroundJob.deleteMany({ where: { shop } });
      await tx.chatConversation.deleteMany({ where: { shop, project: DEFAULT_PROJECT_ID } });
      await tx.chatbotRateLimit.deleteMany({ where: { shop } });

      // Deletes associated Donation rows via onDelete: Cascade.
      await tx.campaign.deleteMany({ where: { shop } });
    }, { maxWait: 5000, timeout: 15000 });

    console.log(`[Compliance] Shop redaction completed for ${shop}`);
    return new Response("OK", { status: 200 });
  } catch (error) {
    console.error(`[Compliance] Shop redaction failed for ${shop}:`, error);
    // The transaction rolls back on failure; the non-2xx response allows
    // Shopify to retry the idempotent deletion.
    return new Response("Shop redaction failed", { status: 500 });
  }
};
