import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "@smart-donate/host/shopify.server";
import prisma from "@smart-donate/host/db.server";
import { chatConversationEventVersion } from "../../../src/core/chatbot-support";

const encoder = new TextEncoder();
const ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const conversationId = new URL(request.url).searchParams.get("conversationId");
  if (!conversationId || !ID_PATTERN.test(conversationId)) {
    return Response.json(
      { error: "A valid conversation ID is required." },
      { status: 400 },
    );
  }
  const initialConversation = await prisma.chatConversation.findFirst({
    where: {
      id: conversationId,
      shop: session.shop,
      expiresAt: { gt: new Date() },
    },
    select: {
      id: true,
      updatedAt: true,
      status: true,
      messages: {
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 1,
        select: { id: true },
      },
    },
  });
  if (!initialConversation) {
    return Response.json({ error: "Conversation not found." }, { status: 404 });
  }

  let stopped = false;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let lastVersion = chatConversationEventVersion({
    status: initialConversation.status,
    updatedAt: initialConversation.updatedAt,
    lastMessageId: initialConversation.messages[0]?.id ?? null,
  });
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
          const conversation = await prisma.chatConversation.findFirst({
            where: {
              id: conversationId,
              shop: session.shop,
              expiresAt: { gt: new Date() },
            },
            select: {
              id: true,
              updatedAt: true,
              status: true,
              messages: {
                orderBy: [{ createdAt: "desc" }, { id: "desc" }],
                take: 1,
                select: { id: true },
              },
            },
          });
          if (conversation) {
            const version = chatConversationEventVersion({
              status: conversation.status,
              updatedAt: conversation.updatedAt,
              lastMessageId: conversation.messages[0]?.id ?? null,
            });
            if (version !== lastVersion) {
              lastVersion = version;
              controller?.enqueue(
                encoder.encode(
                  `data: ${JSON.stringify({ conversationId, status: conversation.status })}\n\n`,
                ),
              );
            }
          }
        } catch (error) {
          console.error("[api.chatbot.events] Polling failed:", error);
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
