import type { LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import {
  isCronAuthorized,
  unauthorizedCronResponse,
} from "../utils/cron-auth.server";
import { CHATBOT_RATE_LIMIT_WINDOW_MS } from "../utils/chatbot-rate-limit";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  if (!isCronAuthorized(request)) return unauthorizedCronResponse();

  const now = new Date();
  const mobileRetentionCutoff = new Date(now.getTime() - 7 * 86_400_000);
  try {
    const [
      conversations,
      rateLimitEvents,
      rateLimits,
      expiredAgentSessions,
      expiredAuthStates,
      expiredMobileRefreshTokens,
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
      db.supportMobileRefreshToken.deleteMany({
        where: { OR: [{ expiresAt: { lte: mobileRetentionCutoff } }, { revokedAt: { lte: mobileRetentionCutoff } }] },
      }),
    ]);

    return Response.json({
      status: "success",
      deletedConversations: conversations.count,
      deletedRateLimitEvents: rateLimitEvents.count,
      deletedRateLimits: rateLimits.count,
      deletedAgentSessions: expiredAgentSessions.count,
      deletedAuthStates: expiredAuthStates.count,
      deletedMobileRefreshTokens: expiredMobileRefreshTokens.count,
    });
  } catch (error) {
    console.error("[api.cron.chatbot-cleanup] Cleanup failed:", error);
    return Response.json({ error: "Chatbot cleanup failed." }, { status: 500 });
  }
};
