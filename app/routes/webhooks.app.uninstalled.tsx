import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop } = await authenticate.webhook(request);

  if (shop) {
    await db.$transaction(async (tx) => {
      await tx.session.deleteMany({ where: { shop } });
      await tx.planSubscription.updateMany({
        where: { shop },
        data: {
          plan: "basic",
          status: "inactive",
          subscriptionId: null,
          pendingPlan: null,
          pendingSubscriptionId: null,
          isLegacy: false,
          legacyBannerDismissed: false,
        },
      });
      await tx.backgroundJob.updateMany({
        where: { shop, status: { in: ["pending", "retrying"] } },
        data: {
          status: "cancelled",
          lastError: "App uninstalled",
          leaseOwner: null,
        },
      });
      await tx.webhookProcessingLock.deleteMany({ where: { shop } });
      await tx.chatConversation.deleteMany({ where: { shop } });
      await tx.chatbotRateLimit.deleteMany({ where: { shop } });
    });
  }

  return new Response();
};
