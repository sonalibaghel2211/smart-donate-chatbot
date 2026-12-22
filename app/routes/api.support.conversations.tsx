import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import {
  assertSameOrigin,
  requireSupportAgent,
} from "../utils/support-auth.server";
import { CHAT_SUPPORT_STATUS, CHAT_SUPPORT_SYSTEM_MESSAGE } from "../utils/chatbot-support";
import { queueSupportPush } from "../utils/support-push.server";
import { PROJECT_ID_PATTERN, supportProject, supportProjects } from "../utils/support-projects";

const SUPPORT_STATUSES = [
  CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT,
  CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT,
  CHAT_SUPPORT_STATUS.CLOSED,
];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const agent = await requireSupportAgent(request);
  const params = new URL(request.url).searchParams;
  const query = (params.get("q") ?? "").trim().slice(0, 100);
  const status = params.get("status");
  const priority = params.get("priority");
  const project = params.get("project") ?? "";
  const conversations = await prisma.chatConversation.findMany({
    where: {
      status: { in: SUPPORT_STATUSES.includes(status as typeof SUPPORT_STATUSES[number]) ? [status!] : SUPPORT_STATUSES },
      ...(["URGENT", "HIGH", "NORMAL", "LOW"].includes(priority ?? "") ? { priority: priority! } : {}),
      ...(PROJECT_ID_PATTERN.test(project) ? { project } : {}),
      ...(query ? { OR: [
        { shop: { contains: query } },
        { messages: { some: { role: "user", content: { contains: query } } } },
      ] } : {}),
      expiresAt: { gt: new Date() },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: 100,
    include: {
      assignedAgent: { select: { id: true, name: true, email: true } },
      messages: {
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 1,
        select: { role: true, content: true, createdAt: true },
      },
      agentReads: {
        where: { agentId: agent.id },
        select: { lastReadAt: true },
        take: 1,
      },
    },
  });
  const agents = await prisma.supportAgent.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true, email: true },
  });
  const waiting = await prisma.chatConversation.groupBy({
    by: ["project"],
    where: { status: CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT, expiresAt: { gt: new Date() } },
    _count: { _all: true },
  });
  const waitingByProject = new Map(waiting.map((row) => [row.project, row._count._all]));

  return Response.json(
    {
      projects: supportProjects().map((item) => ({ ...item, waiting: waitingByProject.get(item.id) ?? 0 })),
      conversations: conversations.map((conversation) => ({
        id: conversation.id,
        shop: conversation.shop,
        project: supportProject(conversation.project),
        status: conversation.status,
        priority: conversation.priority,
        awaitingReply: conversation.status !== "CLOSED" && !!conversation.lastCustomerMessageAt &&
          (!conversation.lastAgentMessageAt || conversation.lastCustomerMessageAt > conversation.lastAgentMessageAt),
        overdue: conversation.status !== "CLOSED" && !!conversation.lastCustomerMessageAt &&
          (!conversation.lastAgentMessageAt || conversation.lastCustomerMessageAt > conversation.lastAgentMessageAt) &&
          Date.now() - conversation.lastCustomerMessageAt.getTime() >= 15 * 60_000,
        assignedAgent: conversation.assignedAgent,
        updatedAt: conversation.updatedAt,
        lastMessage: conversation.messages[0]
          ? {
              role: conversation.messages[0].role,
              text: conversation.messages[0].content,
              createdAt: conversation.messages[0].createdAt,
            }
          : null,
        unread:
          conversation.lastCustomerMessageAt !== null &&
          (!conversation.agentReads[0] ||
            conversation.lastCustomerMessageAt >
              conversation.agentReads[0].lastReadAt),
      })),
      agents,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const agent = await requireSupportAgent(request);
  assertSameOrigin(request);
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "Send valid JSON." }, { status: 400 });
  }
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("action" in payload) ||
    !("conversationId" in payload) ||
    typeof payload.conversationId !== "string"
  ) {
    return Response.json({ error: "Invalid support request." }, { status: 400 });
  }

  if (
    payload.action !== "assign" &&
    payload.action !== "status" &&
    payload.action !== "join"
  ) {
    return Response.json({ error: "Unknown support action." }, { status: 400 });
  }

  if (
    payload.action === "status" &&
    (!("status" in payload) ||
      (payload.status !== CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT &&
        payload.status !== CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT &&
        payload.status !== CHAT_SUPPORT_STATUS.CLOSED))
  ) {
    return Response.json({ error: "Invalid conversation status." }, { status: 400 });
  }

  if (
    payload.action === "assign" &&
    "agentId" in payload &&
    payload.agentId !== null &&
    typeof payload.agentId !== "string"
  ) {
    return Response.json({ error: "Invalid agent assignment." }, { status: 400 });
  }

  const result = await prisma.$transaction(async (transaction) => {
    const conversation = await transaction.chatConversation.findUnique({
      where: { id: payload.conversationId as string },
      select: { id: true, status: true, assignedAgentId: true },
    });
    if (
      !conversation ||
      !SUPPORT_STATUSES.some((status) => status === conversation.status)
    ) {
      return { error: "not_found" } as const;
    }

    let assignedAgentId = conversation.assignedAgentId;
    let nextStatus = conversation.status;
    if (payload.action === "join") {
      if (
        conversation.status === CHAT_SUPPORT_STATUS.CLOSED ||
        (conversation.assignedAgentId && conversation.assignedAgentId !== agent.id)
      ) {
        return { error: "assigned_elsewhere" } as const;
      }
      assignedAgentId = agent.id;
      nextStatus = CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT;
    } else if (payload.action === "assign") {
      assignedAgentId =
        "agentId" in payload
          ? (payload.agentId as string | null)
          : agent.id;
      if (
        assignedAgentId &&
        !(await transaction.supportAgent.findUnique({
          where: { id: assignedAgentId },
          select: { id: true },
        }))
      ) {
        return { error: "agent_not_found" } as const;
      }
      // Assignment routes the request to an agent; it does not imply they
      // have opened or joined it. Only an explicit join or first reply does.
      nextStatus =
        conversation.status === CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT &&
        assignedAgentId !== conversation.assignedAgentId
          ? CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT
          : !assignedAgentId &&
              conversation.status === CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT
            ? CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT
            : conversation.status;
    } else {
      const next = (payload as unknown as { status: string }).status as
        | typeof CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT
        | typeof CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT
        | typeof CHAT_SUPPORT_STATUS.CLOSED;
      if (
        conversation.assignedAgentId &&
        conversation.assignedAgentId !== agent.id
      ) {
        return { error: "assigned_elsewhere" } as const;
      }
      assignedAgentId =
        next === CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT
          ? null
          : next === CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT
            ? conversation.assignedAgentId || agent.id
            : conversation.assignedAgentId;
      nextStatus = next;
    }

    // Repeated closes are idempotent. Only the winning state transition
    // writes the system event in the same transaction.
    if (nextStatus === CHAT_SUPPORT_STATUS.CLOSED && conversation.status === nextStatus) {
      return { status: nextStatus, assignedAgentId, notifyAssignee: false, conversationId: conversation.id } as const;
    }
    const updated = await transaction.chatConversation.updateMany({
      where: {
        id: conversation.id,
        status: conversation.status,
        assignedAgentId: conversation.assignedAgentId,
        expiresAt: { gt: new Date() },
      },
      data: { assignedAgentId, status: nextStatus },
    });
    if (updated.count !== 1) return { error: "changed" } as const;
    if (nextStatus === CHAT_SUPPORT_STATUS.CLOSED) {
      await transaction.chatMessage.create({
        data: {
          conversationId: conversation.id,
          role: "system",
          mode: "HUMAN_SUPPORT",
          content: CHAT_SUPPORT_SYSTEM_MESSAGE.CLOSED_BY_SUPPORT,
        },
      });
    }
    const notifyAssignee = payload.action === "assign" && assignedAgentId &&
      assignedAgentId !== agent.id && assignedAgentId !== conversation.assignedAgentId;
    return { status: nextStatus, assignedAgentId, notifyAssignee, conversationId: conversation.id } as const;
  });

  if ("error" in result) {
    const status =
      result.error === "not_found" || result.error === "agent_not_found"
        ? 404
        : result.error === "assigned_elsewhere" || result.error === "changed"
          ? 409
          : 400;
    const error =
      result.error === "not_found"
        ? "Conversation not found."
        : result.error === "agent_not_found"
          ? "That agent does not exist."
          : result.error === "assigned_elsewhere"
            ? "This conversation is assigned to another agent."
            : "Conversation changed while this update was being applied. Refresh and try again.";
    return Response.json({ error }, { status });
  }
  if (result.notifyAssignee && result.assignedAgentId) {
    queueSupportPush({ kind: "assigned", conversationId: result.conversationId, agentId: result.assignedAgentId });
  }
  return Response.json({ status: result.status, assignedAgentId: result.assignedAgentId });
};
