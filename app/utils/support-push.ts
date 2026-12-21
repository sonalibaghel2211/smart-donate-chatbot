import type { MulticastMessage } from "firebase-admin/messaging";

export type SupportPushEvent =
  | { kind: "new_request" | "customer_message" | "priority" | "unanswered"; conversationId: string }
  | { kind: "assigned"; conversationId: string; agentId: string };

export function supportPushRecipientId(event: SupportPushEvent, assignedAgentId: string | null) {
  if (event.kind === "assigned") return event.agentId;
  return event.kind === "customer_message" || event.kind === "priority" || event.kind === "unanswered" ? assignedAgentId : null;
}

export function isSupportPushRecipient(agent: { id: string; email: string }, allowlist: ReadonlySet<string>, recipientId: string | null) {
  return (recipientId === null || agent.id === recipientId) && allowlist.has(agent.email.trim().toLowerCase());
}

export function buildSupportPush(event: SupportPushEvent, projectName: string): Omit<MulticastMessage, "tokens"> {
  return {
    notification: { title: projectName, body: event.kind === "priority" ? "High-priority support conversation" : event.kind === "unanswered" ? "A customer is still waiting for a reply" : "New support message" },
    data: { type: "support_message", conversationId: event.conversationId, kind: event.kind },
    android: {
      priority: "high", ttl: 3_600_000, collapseKey: event.conversationId,
      notification: { channelId: "support_messages", tag: event.conversationId, visibility: "public", priority: "high" },
    },
  };
}
