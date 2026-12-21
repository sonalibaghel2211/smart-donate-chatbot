import type { LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import { requireSupportAgent } from "../utils/support-auth.server";
import { CHAT_SUPPORT_STATUS } from "../utils/chatbot-support";
import { HELP_ARTICLES } from "../utils/chatbot-help.server";
import { findHelp } from "../utils/chatbot-matcher.server";
import { DEFAULT_PROJECT_ID } from "../utils/support-projects";

const ASSISTANT_ONLY = new Set(["greeting", "thanks", "talkToHuman"]);

/** Acknowledgements must occupy the whole message so questions after thanks still match. */
function isThanksOnly(message: string) {
  return /^(?:thanks?|thank you|thankyou|thnks|thx|ty|thanks a lot|thank you so much)[\s!.,]*$/i.test(message.trim());
}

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
    select: { assignedAgentId: true, project: true },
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

  // The help library only covers Smart Donate, so its answers would mislead other apps' merchants.
  if (conversation.project !== DEFAULT_PROJECT_ID) {
    return Response.json({ drafts: [] }, { headers: { "Cache-Control": "no-store" } });
  }

  // Never resurrect an old question after the customer has moved on.
  const [latest] = await prisma.chatMessage.findMany({
    where: { conversationId, role: { in: ["user", "agent"] } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 1,
    select: { content: true, role: true },
  });
  let articleIds: string[] = [];
  if (latest?.role === "agent") {
    // The agent has already answered this turn.
  } else if (latest && isThanksOnly(latest.content)) {
    articleIds = ["thanks"];
  } else if (latest) {
    const help = await findHelp(latest.content);
    // Search results can contain loosely related articles. Offer only a clear answer.
    if (help.kind === "answer") {
      articleIds = help.articleIds.filter((id) => !ASSISTANT_ONLY.has(id)).slice(0, 1);
    }
  }

  return Response.json(
    {
      drafts: articleIds.map((id) => ({
        title: HELP_ARTICLES[id].questions[0],
        text: HELP_ARTICLES[id].answer,
      })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
};
