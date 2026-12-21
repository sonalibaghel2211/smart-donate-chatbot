import type { Messaging } from "firebase-admin/messaging";
import prisma from "../db.server";
import { allowedSupportAgentEmails } from "./support-auth-helpers";
import { buildSupportPush, isSupportPushRecipient, supportPushRecipientId, type SupportPushEvent } from "./support-push";

let messaging: Promise<Messaging | null> | undefined;
const recentlyNotified = new Map<string, number>();

function getMessagingClient() {
  messaging ??= (async () => {
    const credentials = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
    if (process.env.FCM_ENABLED !== "true" || !credentials) {
      console.info("[support-push] Notifications are disabled or credentials are missing.");
      return null;
    }
    let stage = "credential JSON parsing";
    try {
      const value = credentials.startsWith("{") ? credentials : Buffer.from(credentials, "base64").toString("utf8");
      const account = JSON.parse(value);
      if (account.type !== "service_account" || !account.project_id || !account.client_email || !account.private_key) {
        console.error("[support-push] Firebase service account fields are missing or invalid.");
        return null;
      }
      stage = "SDK import";
      const { cert, initializeApp } = await import("firebase-admin/app");
      const { getMessaging } = await import("firebase-admin/messaging");
      stage = "service account initialization";
      return getMessaging(initializeApp({ credential: cert(account) }, "support-push"));
    } catch {
      console.error(`[support-push] Firebase failed during ${stage}.`);
      return null;
    }
  })();
  return messaging;
}

export async function sendSupportPush(event: SupportPushEvent) {
  const client = await getMessagingClient();
  if (!client) return false;

  let assignedAgentId = null;
  if (event.kind === "customer_message" || event.kind === "priority" || event.kind === "unanswered") {
    const conversation = await prisma.chatConversation.findUnique({
      where: { id: event.conversationId }, select: { assignedAgentId: true },
    });
    if (!conversation) return false;
    assignedAgentId = conversation.assignedAgentId;
  }

  const recipientId = supportPushRecipientId(event, assignedAgentId);
  const allowlist = allowedSupportAgentEmails(process.env.SUPPORT_AGENT_EMAILS ?? "");
  const devices = await prisma.supportDevice.findMany({
    where: recipientId ? { agentId: recipientId } : {},
    select: {
      id: true, fcmToken: true, agentId: true, mobileFamilyId: true, lastSeenAt: true,
      agent: { select: { id: true, email: true } },
    },
  });

  const now = Date.now();
  const notificationKey = (agentId: string) =>
    `${event.conversationId}:${agentId}:${event.kind}`;
  for (const [key, until] of recentlyNotified) {
    if (until <= now) recentlyNotified.delete(key);
  }
  const recipients = devices.filter(({ agent }) =>
    isSupportPushRecipient(agent, allowlist, recipientId) && !recentlyNotified.has(notificationKey(agent.id)),
  );
  if (recipients.length === 0) {
    console.info(`[support-push] No eligible devices for ${event.kind}.`, {
      devicesFound: devices.length,
      assigned: recipientId !== null,
    });
    return false;
  }
  for (const { agentId } of recipients) recentlyNotified.set(notificationKey(agentId), now + 30_000);

  const message = buildSupportPush(event);
  let delivered = false;
  for (let index = 0; index < recipients.length; index += 500) {
    const batch = recipients.slice(index, index + 500);
    try {
      const result = await client.sendEachForMulticast({ ...message, tokens: batch.map(({ fcmToken }) => fcmToken) });
      if (result.successCount > 0) delivered = true;
      console.info(`[support-push] FCM result for ${event.kind}.`, {
        successCount: result.successCount,
        failureCount: result.failureCount,
      });
      await Promise.all(result.responses.map(async ({ error }, deviceIndex) => {
        if (!error) return;
        console.error("[support-push] Firebase delivery error:", error.code);
        if (
          error.code === "messaging/registration-token-not-registered" ||
          error.code === "messaging/invalid-registration-token" ||
          error.code === "messaging/invalid-argument"
        ) {
          const { id, agentId, mobileFamilyId, lastSeenAt } = batch[deviceIndex];
          await prisma.supportDevice.deleteMany({ where: { id, agentId, mobileFamilyId, lastSeenAt } });
        } else {
          console.error("[support-push] Firebase rejected a notification.");
        }
      }));
    } catch {
      console.error("[support-push] Could not finish sending a notification batch.");
    }
  }
  return delivered;
}

export function queueSupportPush(event: SupportPushEvent) {
  void sendSupportPush(event).catch(() => console.error("[support-push] Could not send a notification."));
}
