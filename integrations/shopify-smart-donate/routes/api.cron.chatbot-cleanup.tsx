import type { LoaderFunctionArgs } from "react-router";
import db from "@smart-donate/host/db.server";
import {
  isCronAuthorized,
  unauthorizedCronResponse,
} from "@smart-donate/host/utils/cron-auth.server";
import { CHATBOT_RATE_LIMIT_WINDOW_MS } from "../../../src/core/chatbot-rate-limit";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  if (!isCronAuthorized(request)) return unauthorizedCronResponse();

  const now = new Date();
  try {
    const [
      conversations,
      rateLimitEvents,
      rateLimits,
      expiredAgentSessions,
      expiredAuthStates,
    ] = await db.$transaction([
      db.chatConversation.deleteMany({ where: { expiresAt: { lte: now } } }),
      db.chatbotRateLimitEvent.deleteMany({
        where: {
          createdAt: {
            lte: new Date(now.getTime() - CHATBOT_RATE_LIMIT_WINDOW_MS),
          },
        },
      }),
      db.chatbotRateLimit.deleteMany({
        where: {
          lockedAt: {
            lt: new Date(now.getTime() - 2 * CHATBOT_RATE_LIMIT_WINDOW_MS),
          },
        },
      }),
      db.supportAgentSession.deleteMany({ where: { expiresAt: { lte: now } } }),
      db.supportAuthState.deleteMany({ where: { expiresAt: { lte: now } } }),
    ]);

    return Response.json({
      status: "success",
      deletedConversations: conversations.count,
      deletedRateLimitEvents: rateLimitEvents.count,
      deletedRateLimits: rateLimits.count,
      deletedAgentSessions: expiredAgentSessions.count,
      deletedAuthStates: expiredAuthStates.count,
    });
  } catch (error) {
    console.error("[api.cron.chatbot-cleanup] Cleanup failed:", error);
    return Response.json({ error: "Chatbot cleanup failed." }, { status: 500 });
  }
};
