import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import {
  assertSameOrigin,
  requireSupportAgent,
} from "../utils/support-auth.server";
import { CHAT_SUPPORT_STATUS } from "../utils/chatbot-support";
import { supportProject } from "../utils/support-projects";
import {
  chatMessageBeforeWhere,
  decodeChatMessageCursor,
  encodeChatMessageCursor,
} from "../utils/chat-pagination";

const ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const agent = await requireSupportAgent(request);
  const conversationId = params.id;
  if (!conversationId || !ID_PATTERN.test(conversationId)) {
    return Response.json({ error: "Invalid conversation ID." }, { status: 400 });
  }
  const before = decodeChatMessageCursor(
    new URL(request.url).searchParams.get("before"),
  );
  if (!before.ok) {
    return Response.json({ error: "Invalid history cursor." }, { status: 400 });
  }
  const conversation = await prisma.chatConversation.findFirst({
    where: {
      id: conversationId,
      status: {
        in: [
          CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT,
          CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT,
          CHAT_SUPPORT_STATUS.CLOSED,
        ],
      },
      expiresAt: { gt: new Date() },
    },
    include: { assignedAgent: { select: { id: true, name: true } } },
  });
  if (!conversation) {
    return Response.json({ error: "Conversation not found." }, { status: 404 });
  }

  if (
    conversation.assignedAgent &&
    conversation.assignedAgent.id !== agent.id
  ) {
    return Response.json(
      { error: "This conversation is assigned to another agent." },
      { status: 409 },
    );
  }

  const messagePage = await prisma.chatMessage.findMany({
    where: {
      conversationId: conversation.id,
      ...chatMessageBeforeWhere(before.cursor),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 101,
    include: { senderAgent: { select: { name: true } } },
  });
  const hasMore = messagePage.length > 100;
  const messages = messagePage.slice(0, 100);

  await prisma.supportConversationRead.upsert({
    where: {
      conversationId_agentId: {
        conversationId: conversation.id,
        agentId: agent.id,
      },
    },
    create: {
      conversationId: conversation.id,
      agentId: agent.id,
      lastReadAt: new Date(),
    },
    update: { lastReadAt: new Date() },
  });

  return Response.json(
    {
      conversation: {
        id: conversation.id,
        shop: conversation.shop,
        project: supportProject(conversation.project),
        priority: conversation.priority,
        status: conversation.status,
        assignedAgent: conversation.assignedAgent,
        hasMore,
        nextCursor:
          hasMore && messages.length > 0
            ? encodeChatMessageCursor(messages[messages.length - 1])
            : null,
        messages: messages.reverse().map((message) => ({
          id: message.id,
          role: message.role,
          text: message.content,
          senderName: message.senderAgent?.name ?? null,
          createdAt: message.createdAt,
        })),
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const agent = await requireSupportAgent(request);
  assertSameOrigin(request);
  const conversationId = params.id;
  if (!conversationId || !ID_PATTERN.test(conversationId)) {
    return Response.json({ error: "Invalid conversation ID." }, { status: 400 });
  }
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "Send valid JSON." }, { status: 400 });
  }
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("message" in payload) ||
    typeof payload.message !== "string" ||
    !payload.message.trim()
  ) {
    return Response.json({ error: "Enter a reply." }, { status: 400 });
  }
  const message = payload.message.trim();
  if (message.length > 1000) {
    return Response.json(
      { error: "Keep replies under 1000 characters." },
      { status: 400 },
    );
  }

  try {
    const savedMessage = await prisma.$transaction(async (transaction) => {
      const now = new Date();
      const updated = await transaction.chatConversation.updateMany({
        where: {
          id: conversationId,
          status: {
            in: [
              CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT,
              CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT,
            ],
          },
          OR: [{ assignedAgentId: null }, { assignedAgentId: agent.id }],
          expiresAt: { gt: new Date() },
        },
        data: {
          assignedAgentId: agent.id,
          status: CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT,
          lastAgentMessageAt: now,
        },
      });
      if (updated.count !== 1) throw new Error("CONVERSATION_UNAVAILABLE");

      return transaction.chatMessage.create({
        data: {
          conversationId,
          senderAgentId: agent.id,
          role: "agent",
          mode: "HUMAN_SUPPORT",
          content: message,
          createdAt: now,
        },
        select: { id: true, role: true, content: true, createdAt: true },
      });
    });
    return Response.json({
      message: {
        id: savedMessage.id,
        role: savedMessage.role,
        text: savedMessage.content,
        senderName: agent.name,
        createdAt: savedMessage.createdAt,
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "CONVERSATION_UNAVAILABLE") {
      return Response.json(
        { error: "This conversation is closed or assigned to another agent." },
        { status: 409 },
      );
    }
    console.error("[api.support.conversations] Could not save agent reply:", error);
    return Response.json({ error: "Could not save your reply." }, { status: 500 });
  }
};
