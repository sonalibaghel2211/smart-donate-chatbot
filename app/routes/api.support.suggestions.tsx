import type { LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import { requireSupportAgent } from "../utils/support-auth.server";
import { CHAT_SUPPORT_STATUS } from "../utils/chatbot-support";
import { HELP_ARTICLES } from "../utils/chatbot-help.server";
import { findHelp } from "../utils/chatbot-matcher.server";

const DRAFT_COUNT = 3;
const MESSAGES_TO_TRY = 3;
/** Replies that only make sense from the assistant. */
const ASSISTANT_ONLY = new Set(["greeting", "thanks", "talkToHuman"]);

/** Draft replies for an agent, from the help library. No AI request is made. */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const agent = await requireSupportAgent(request);
  const conversationId = new URL(request.url).searchParams.get("conversationId");
  if (!conversationId) {
    return Response.json({ error: "Invalid conversation ID." }, { status: 400 });
  }

  const conversation = await prisma.chatConversation.findFirst({
    where: {
      id: conversationId,
      status: {
        in: [
          CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT,
          CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT,
        ],
      },
      expiresAt: { gt: new Date() },
    },
    select: { assignedAgentId: true },
  });
  if (!conversation) {
    return Response.json({ error: "Conversation not found." }, { status: 404 });
  }
  if (
    conversation.assignedAgentId &&
    conversation.assignedAgentId !== agent.id
  ) {
    return Response.json(
      { error: "This conversation is assigned to another agent." },
      { status: 409 },
    );
  }

  // The newest message may be "hello?", so look back for an actual question.
  const messages = await prisma.chatMessage.findMany({
    where: { conversationId, role: "user" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MESSAGES_TO_TRY,
    select: { content: true },
  });
  let articleIds: string[] = [];
  for (const { content } of messages) {
    const help = await findHelp(content);
    if (help.kind === "uncovered") continue;
    articleIds = help.articleIds.filter((id) => !ASSISTANT_ONLY.has(id));
    if (articleIds.length > 0) break;
  }

  return Response.json(
    {
      drafts: articleIds.slice(0, DRAFT_COUNT).map((id) => ({
        title: HELP_ARTICLES[id].questions[0],
        text: HELP_ARTICLES[id].answer,
      })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
};
