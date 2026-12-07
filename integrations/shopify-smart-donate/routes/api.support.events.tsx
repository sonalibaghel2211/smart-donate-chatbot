import type { LoaderFunctionArgs } from "react-router";
import prisma from "@smart-donate/host/db.server";
import { requireSupportAgent } from "../../../src/server/support-auth.server";
import {
  CHAT_SUPPORT_STATUS,
  CHAT_SUPPORT_SYSTEM_MESSAGE,
  chatConversationEventVersion,
} from "../../../src/core/chatbot-support";

const encoder = new TextEncoder();
const SUPPORT_STATUSES = [
  CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT,
  CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT,
  CHAT_SUPPORT_STATUS.CLOSED,
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await requireSupportAgent(request);
  let stopped = false;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let cursor = new Date(Date.now() - 1000);
  const seenVersions = new Map<string, string>();

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (pollTimer) clearInterval(pollTimer);
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    request.signal.removeEventListener("abort", stop);
    try {
      controller?.close();
    } catch {
      // The client may have closed the stream between polling ticks.
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(streamController) {
      controller = streamController;
      let pollInFlight = false;
      const poll = async () => {
        if (stopped || pollInFlight) return;
        pollInFlight = true;
        try {
          const changes = await prisma.chatConversation.findMany({
            where: {
              updatedAt: { gte: cursor },
              OR: [
                { status: { in: SUPPORT_STATUSES } },
                {
                  status: CHAT_SUPPORT_STATUS.AI,
                  messages: {
                    some: {
                      role: "system",
                      content: CHAT_SUPPORT_SYSTEM_MESSAGE.RETURNED_TO_AI,
                      createdAt: { gte: cursor },
                    },
                  },
                },
              ],
            },
            orderBy: { updatedAt: "asc" },
            select: {
              id: true,
              updatedAt: true,
              status: true,
              assignedAgentId: true,
              messages: {
                orderBy: [{ createdAt: "desc" }, { id: "desc" }],
                take: 1,
                select: { id: true },
              },
            },
            take: 500,
          });
          if (changes.length > 0) {
            cursor = changes.reduce(
              (latest, item) =>
                item.updatedAt > latest ? item.updatedAt : latest,
              cursor,
            );
            const changedIds: string[] = [];
            for (const item of changes) {
              const version = chatConversationEventVersion({
                status: item.status,
                assignedAgentId: item.assignedAgentId,
                updatedAt: item.updatedAt,
                lastMessageId: item.messages[0]?.id ?? null,
              });
              if (seenVersions.get(item.id) !== version) {
                changedIds.push(item.id);
                seenVersions.set(item.id, version);
              }
            }
            while (seenVersions.size > 5000) {
              const oldestId = seenVersions.keys().next().value;
              if (!oldestId) break;
              seenVersions.delete(oldestId);
            }
            if (changedIds.length > 0) {
              controller?.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ conversationIds: changedIds })}\n\n`,
                ),
              );
            }
          }
        } catch (error) {
          console.error("[api.support.events] Polling failed:", error);
          stop();
        } finally {
          pollInFlight = false;
        }
      };

      request.signal.addEventListener("abort", stop);
      pollTimer = setInterval(() => void poll(), 2500);
      heartbeatTimer = setInterval(() => {
        if (!stopped) controller?.enqueue(encoder.encode(": keepalive\n\n"));
      }, 15_000);
      void poll();
    },
    cancel: stop,
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
};
