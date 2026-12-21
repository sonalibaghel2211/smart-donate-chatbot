import type { LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import { chatMessageBeforeWhere, decodeChatMessageCursor, encodeChatMessageCursor } from "../utils/chat-pagination";
import { connectJson, connectShop, handleConnectRequest } from "../utils/support-connect.server";

const PAGE_SIZE = 50;

/** Returns one conversation, newest page first, so the other app can show agent replies. */
export const loader = ({ request, params }: LoaderFunctionArgs) => handleConnectRequest(request, async (project) => {
  const query = new URL(request.url).searchParams;
  const shop = connectShop(query.get("shop"));
  const before = decodeChatMessageCursor(query.get("before"));
  if (!shop || !before.ok) return connectJson({ error: "Send a valid shop and cursor." }, 400);

  const conversation = await prisma.chatConversation.findFirst({
    where: { id: params.id ?? "", shop, project: project.id, expiresAt: { gt: new Date() } },
    select: { id: true, status: true, assignedAgent: { select: { name: true } } },
  });
  if (!conversation) return connectJson({ error: "Conversation not found." }, 404);
  const rows = await prisma.chatMessage.findMany({
    where: { conversationId: conversation.id, ...chatMessageBeforeWhere(before.cursor) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: PAGE_SIZE + 1,
    select: { id: true, role: true, content: true, createdAt: true, senderAgent: { select: { name: true } } },
  });
  const page = rows.slice(0, PAGE_SIZE);
  return connectJson({
    id: conversation.id,
    status: conversation.status,
    agentName: conversation.assignedAgent?.name ?? null,
    nextCursor: rows.length > PAGE_SIZE ? encodeChatMessageCursor(page[page.length - 1]) : null,
    messages: page.reverse().map(({ id, role, content, createdAt, senderAgent }) => ({
      id, role, text: content, createdAt, senderName: senderAgent?.name ?? null,
    })),
  });
});
