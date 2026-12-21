import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import { assertSameOrigin, requireSupportAgent } from "../utils/support-auth.server";
import { queueSupportPush } from "../utils/support-push.server";

const priorities = ["URGENT", "HIGH", "NORMAL", "LOW"] as const;
const statuses = ["WAITING_FOR_AGENT", "ACTIVE_HUMAN_SUPPORT", "CLOSED"];
const json = (body: object, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function accessible(id: string | null, agentId: string) {
  if (!id || !idPattern.test(id)) return null;
  return prisma.chatConversation.findFirst({
    where: { id, status: { in: statuses }, expiresAt: { gt: new Date() },
      OR: [{ assignedAgentId: null }, { assignedAgentId: agentId }] },
    select: { id: true, shop: true, priority: true, status: true },
  });
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const agent = await requireSupportAgent(request);
  const conversation = await accessible(new URL(request.url).searchParams.get("conversationId"), agent.id);
  return conversation ? json({ conversation }) : json({ error: "Conversation unavailable." }, 404);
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

  if (body.action !== "priority" || !priorities.some(p => p === body.priority))
    return json({ error: "Invalid action or priority." }, 400);
  const conversation = await accessible(typeof body.conversationId === "string" ? body.conversationId : null, agent.id);
  if (!conversation) return json({ error: "Conversation unavailable." }, 404);
  await prisma.chatConversation.update({ where: { id: conversation.id }, data: { priority: body.priority as string } });
  if ((body.priority === "URGENT" || body.priority === "HIGH") && body.priority !== conversation.priority && conversation.status !== "CLOSED")
    queueSupportPush({ kind: "priority", conversationId: conversation.id });
  return json({ ok: true });
};
