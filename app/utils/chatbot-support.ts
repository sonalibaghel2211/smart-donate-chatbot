export const CHAT_SUPPORT_STATUS = {
  AI: "AI",
  WAITING_FOR_AGENT: "WAITING_FOR_AGENT",
  ACTIVE_HUMAN_SUPPORT: "ACTIVE_HUMAN_SUPPORT",
  CLOSED: "CLOSED",
} as const;

export const CHAT_SUPPORT_SYSTEM_MESSAGE = {
  WAITING_FOR_AGENT:
    "Your request has been sent to our support team. You can continue messaging here while you wait.",
  RETURNED_TO_AI: "The customer returned to AI support.",
  CLOSED_BY_SUPPORT: "This conversation has been closed by our support team.",
} as const;

export type ChatSupportStatus =
  (typeof CHAT_SUPPORT_STATUS)[keyof typeof CHAT_SUPPORT_STATUS];

export function isKnownChatSupportStatus(status: string) {
  return Object.values(CHAT_SUPPORT_STATUS).some((known) => known === status);
}

export function isHumanSupportStatus(status: string) {
  return (
    status === CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT ||
    status === CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT
  );
}

export function chatConversationEventVersion(input: {
  status: string;
  updatedAt: Date;
  lastMessageId: string | null;
  assignedAgentId?: string | null;
}) {
  return [
    input.status,
    input.assignedAgentId ?? "",
    input.updatedAt.toISOString(),
    input.lastMessageId ?? "",
  ].join(":");
}
