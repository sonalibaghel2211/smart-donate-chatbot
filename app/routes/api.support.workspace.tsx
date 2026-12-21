import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import { assertSameOrigin, requireSupportAgent } from "../utils/support-auth.server";
import { queueSupportPush } from "../utils/support-push.server";

const priorities = ["URGENT", "HIGH", "NORMAL", "LOW"] as const;
const statuses = ["WAITING_FOR_AGENT", "ACTIVE_HUMAN_SUPPORT", "CLOSED"];
const noStore = { "Cache-Control": "no-store" };
const json = (body: object, status = 200) => Response.json(body, { status, headers: noStore });
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function accessible(id: string | null, agentId: string) {
  if (!id || !idPattern.test(id)) return null;
  return prisma.chatConversation.findFirst({
    where: { id, status: { in: statuses }, expiresAt: { gt: new Date() },
      OR: [{ assignedAgentId: null }, { assignedAgentId: agentId }] },
    select: { id: true, shop: true, priority: true, status: true, lastCustomerMessageAt: true, lastAgentMessageAt: true },
  });
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const agent = await requireSupportAgent(request);
  const id = new URL(request.url).searchParams.get("conversationId");
  const replies = await prisma.supportSavedReply.findMany({
    where: { agentId: agent.id }, orderBy: { createdAt: "desc" },
    select: { id: true, title: true, text: true },
  });
  if (!id) return json({ replies });
  const conversation = await accessible(id, agent.id);
  if (!conversation) return json({ error: "Conversation unavailable." }, 404);
  const notes = await prisma.supportInternalNote.findMany({
    where: { conversationId: id }, orderBy: { createdAt: "asc" },
    select: { id: true, text: true, createdAt: true, agent: { select: { name: true } } },
  });
  const history = await prisma.chatConversation.findMany({
    where: { shop: conversation.shop, id: { not: id }, status: { in: statuses },
      expiresAt: { gt: new Date() }, OR: [{ assignedAgentId: null }, { assignedAgentId: agent.id }] },
    orderBy: { updatedAt: "desc" }, take: 20,
    select: { id: true, status: true, updatedAt: true,
      messages: { where: { role: "user" }, orderBy: { createdAt: "desc" }, take: 1, select: { content: true } } },
  });
  return json({ conversation, notes, history, replies });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const agent = await requireSupportAgent(request);
  assertSameOrigin(request);
  let body: Record<string, unknown>;
  try {
    const value: unknown = await request.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) return json({ error: "Invalid request." }, 400);
    body = value as Record<string, unknown>;
  } catch { return json({ error: "Invalid request." }, 400); }

  if (body.action === "saveReply") {
    if (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 100 ||
      typeof body.text !== "string" || !body.text.trim() || body.text.trim().length > 1000)
      return json({ error: "Enter a title and a reply of up to 1000 characters." }, 400);
    const reply = await prisma.supportSavedReply.create({ data: { agentId: agent.id, title: body.title.trim(), text: body.text.trim() },
      select: { id: true, title: true, text: true } });
    return json({ reply });
  }
  if (body.action === "deleteReply") {
    if (typeof body.id !== "string" || !idPattern.test(body.id)) return json({ error: "Invalid reply." }, 400);
    await prisma.supportSavedReply.deleteMany({ where: { id: body.id, agentId: agent.id } });
    return json({ ok: true });
  }
  const conversation = await accessible(typeof body.conversationId === "string" ? body.conversationId : null, agent.id);
  if (!conversation) return json({ error: "Conversation unavailable." }, 404);
  if (body.action === "note") {
    if (typeof body.text !== "string" || !body.text.trim() || body.text.trim().length > 2000)
      return json({ error: "Enter a note of up to 2000 characters." }, 400);
    await prisma.supportInternalNote.create({ data: { conversationId: conversation.id, agentId: agent.id, text: body.text.trim() } });
  } else if (body.action === "priority") {
    if (!priorities.some((p) => p === body.priority)) return json({ error: "Invalid priority." }, 400);
    await prisma.chatConversation.update({ where: { id: conversation.id }, data: { priority: body.priority as string } });
    if ((body.priority === "URGENT" || body.priority === "HIGH") && body.priority !== conversation.priority && conversation.status !== "CLOSED")
      queueSupportPush({ kind: "priority", conversationId: conversation.id });
  } else return json({ error: "Unknown action." }, 400);
  return json({ ok: true });
};
