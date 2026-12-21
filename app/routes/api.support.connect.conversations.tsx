import type { ActionFunctionArgs } from "react-router";
import prisma from "../db.server";
import { CHAT_SUPPORT_STATUS } from "../utils/chatbot-support";
import { connectBody, connectJson, connectShop, handleConnectRequest } from "../utils/support-connect.server";
import { queueSupportPush } from "../utils/support-push.server";

const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const invalid = (error: string) => connectJson({ error }, 400);

export const loader = () => connectJson({ error: "Method not allowed." }, 405);

/** POST sends a merchant's message to the inbox. DELETE erases one store's conversations. */
export const action = ({ request }: ActionFunctionArgs) => handleConnectRequest(request, async (project) => {
  const body = await connectBody(request);
  const shop = connectShop(body?.shop);
  if (!body || !shop) return invalid("Send JSON with a valid myshopify.com shop.");

  if (request.method === "DELETE") {
    const { count } = await prisma.chatConversation.deleteMany({ where: { shop, project: project.id } });
    return connectJson({ deleted: count });
  }
  if (request.method !== "POST") return connectJson({ error: "Method not allowed." }, 405);

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > 1000) return invalid("Send a message of 1 to 1000 characters.");
  const { conversationId } = body;
  if (conversationId !== undefined && (typeof conversationId !== "string" || !ID_PATTERN.test(conversationId))) {
    return invalid("Invalid conversation ID.");
  }

  const now = new Date();
  const activity = { lastCustomerMessageAt: now, expiresAt: new Date(now.getTime() + RETENTION_MS) };
  const saved = await prisma.$transaction(async (tx) => {
    let id = conversationId as string | undefined;
    if (id) {
      const updated = await tx.chatConversation.updateMany({
        where: {
          id, shop, project: project.id, expiresAt: { gt: now },
          status: { in: [CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT, CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT] },
        },
        data: activity,
      });
      if (updated.count !== 1) return null;
    } else {
      ({ id } = await tx.chatConversation.create({
        data: { shop, project: project.id, status: CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT, ...activity },
        select: { id: true },
      }));
    }
    const created = await tx.chatMessage.create({
      data: { conversationId: id, role: "user", mode: "HUMAN_SUPPORT", content: message, createdAt: now },
      select: { id: true, createdAt: true, conversation: { select: { status: true } } },
    });
    return { conversationId: id, status: created.conversation.status, message: { id: created.id, createdAt: created.createdAt } };
  });
  // Closed, expired and other apps' conversations all look the same to the caller.
  if (!saved) return connectJson({ error: "This conversation is closed or unavailable. Start a new one." }, 409);
  queueSupportPush({ kind: conversationId ? "customer_message" : "new_request", conversationId: saved.conversationId });
  return connectJson(saved, conversationId ? 200 : 201);
});
