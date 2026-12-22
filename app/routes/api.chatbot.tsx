import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { randomUUID } from "node:crypto";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { queueSupportPush } from "../utils/support-push.server";
import { readJsonPayload } from "../utils/chat-request.server";
import {
  CHATBOT_ACTIONS,
  type ChatbotActionKey,
} from "../utils/chatbot-actions";
import { isChatbotGuideKey, type ChatbotGuideKey } from "../utils/chatbot-guides";
import { HELP_ARTICLES, STARTER_ARTICLES } from "../utils/chatbot-help.server";
import {
  findHelp,
  isFollowUp,
  suggestedQuestions,
} from "../utils/chatbot-matcher.server";
import {
  CHATBOT_SYSTEM_INSTRUCTION,
  containsPromptInjection,
  containsSensitiveDetails,
  requestsHumanSupport,
  requestedFeatureTopics,
} from "../utils/chatbot-knowledge.server";
import {
  getAiProvider,
  parseGroqChatResponse,
  requestGroqWithRetry,
} from "../utils/chatbot-groq.server";
import {
  CHATBOT_RATE_LIMIT_MAX,
  CHATBOT_RATE_LIMIT_WINDOW_MS,
  CHATBOT_RATE_LIMIT_CHANNEL,
  HUMAN_SUPPORT_RATE_LIMIT_MAX,
  getRateLimitRetryAfter,
} from "../utils/chatbot-rate-limit";
import {
  CHAT_SUPPORT_SYSTEM_MESSAGE,
  CHAT_SUPPORT_STATUS,
  isKnownChatSupportStatus,
  isHumanSupportStatus,
} from "../utils/chatbot-support";
import {
  chatMessageBeforeWhere,
  decodeChatMessageCursor,
  encodeChatMessageCursor,
} from "../utils/chat-pagination";

const JSON_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const MAX_MESSAGE_LENGTH = 1000;
const MAX_REQUEST_BYTES = 16_000;
const CHAT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const AI_REQUEST_LEASE_MS = 75_000;
const CONTEXT_MESSAGE_COUNT = 6;
/** Covers the request and its one retry. */
const AI_TIMEOUT_MS = 12_000;
const SUGGESTION_COUNT = 3;
const activeModelRequests = new Map<string, AbortController>();

function modelRequestKey(shop: string, conversationId: string) {
  return `${shop}:${conversationId}`;
}

function abortModelRequest(shop: string, conversationId: string) {
  activeModelRequests
    .get(modelRequestKey(shop, conversationId))
    ?.abort(new Error("HUMAN_SUPPORT_TAKEOVER"));
}

async function releaseModelRequest(
  shop: string,
  conversationId: string | undefined,
  token: string | null,
  controller: AbortController,
) {
  if (conversationId) {
    const key = modelRequestKey(shop, conversationId);
    if (activeModelRequests.get(key) === controller) {
      activeModelRequests.delete(key);
    }
    if (token) {
      try {
        await prisma.chatConversation.updateMany({
          where: { id: conversationId, shop, aiRequestToken: token },
          data: { aiRequestToken: null, aiRequestExpiresAt: null },
        });
      } catch (error) {
        console.error("[api.chatbot] Could not release AI request token:", error);
      }
    }
  }
}

async function saveMessageAfterHumanHandoff(
  shop: string,
  conversationId: string,
  message: string,
) {
  return prisma.$transaction(async (transaction) => {
    const now = new Date();
    const conversation = await transaction.chatConversation.findFirst({
      where: {
        id: conversationId,
        shop,
        status: {
          in: [
            CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT,
            CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT,
          ],
        },
        expiresAt: { gt: now },
      },
      select: { status: true },
    });
    if (!conversation) return null;

    const updated = await transaction.chatConversation.updateMany({
      where: {
        id: conversationId,
        shop,
        status: conversation.status,
        expiresAt: { gt: now },
      },
      data: {
        lastCustomerMessageAt: now,
        expiresAt: new Date(now.getTime() + CHAT_RETENTION_MS),
      },
    });
    if (updated.count !== 1) return null;

    await transaction.chatMessage.create({
      data: {
        conversationId,
        role: "user",
        mode: "HUMAN_SUPPORT",
        content: message,
        createdAt: now,
      },
    });
    return conversation.status;
  });
}

async function responseAfterHumanHandoff(
  shop: string,
  conversationId: string | undefined,
  message: string,
) {
  if (!conversationId) return null;
  const status = await saveMessageAfterHumanHandoff(
    shop,
    conversationId,
    message,
  );
  if (!status) return null;
  queueSupportPush({ kind: "customer_message", conversationId });
  return jsonResponse({
    status,
    conversationId,
    delivered: true,
    handoff: true,
  });
}

function jsonResponse(
  body: object,
  status = 200,
  additionalHeaders: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...additionalHeaders },
  });
}

function isConversationId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}

// Guides share the suggestedPage column with page actions, under a prefix.
const GUIDE_PREFIX = "guide:";

function storedGuideKey(suggestedPage: string | null): ChatbotGuideKey | null {
  if (!suggestedPage?.startsWith(GUIDE_PREFIX)) return null;
  const key = suggestedPage.slice(GUIDE_PREFIX.length);
  return isChatbotGuideKey(key) ? key : null;
}

interface LocalReply {
  answer: string;
  handoff: boolean;
  actionKey: ChatbotActionKey | null;
  guideKey: ChatbotGuideKey | null;
  suggestions: string[];
}

function articleReply(articleId: string): LocalReply {
  const article = HELP_ARTICLES[articleId];
  return {
    answer: article.canEscalate
      ? `${article.answer}\n\nIf that doesn't help, choose Talk to a Human.`
      : article.answer,
    handoff: false,
    actionKey: article.actionKey ?? null,
    guideKey: article.guideKey ?? null,
    suggestions: suggestedQuestions(article.related ?? []),
  };
}

function uncoveredReply(): LocalReply {
  return {
    answer:
      "I don't have an answer for that. I can help with Smart Donate setup, campaigns, receipts, reports and plans. For anything else, choose Talk to a Human.",
    handoff: true,
    actionKey: null,
    guideKey: null,
    suggestions: suggestedQuestions(STARTER_ARTICLES).slice(0, SUGGESTION_COUNT),
  };
}

/** Used when no AI answer is available for a question that is partly covered. */
function closestTopicsReply(articleIds: string[]): LocalReply {
  return {
    answer:
      "I'm not sure I understood. Is it one of these? If not, choose Talk to a Human.",
    handoff: true,
    actionKey: null,
    guideKey: null,
    suggestions: suggestedQuestions(articleIds).slice(0, SUGGESTION_COUNT),
  };
}

/** Saves and returns a written reply. No AI request is made. */
async function localResponse(
  shop: string,
  conversationId: string | undefined,
  message: string,
  reply: LocalReply,
) {
  const { answer, handoff, actionKey, guideKey } = reply;
  try {
    const savedId = await prisma.$transaction(async (transaction) => {
      const now = new Date();
      const expiresAt = new Date(now.getTime() + CHAT_RETENTION_MS);
      let id = conversationId;
      if (id) {
        const updated = await transaction.chatConversation.updateMany({
          where: {
            id,
            shop,
            status: CHAT_SUPPORT_STATUS.AI,
            expiresAt: { gt: now },
          },
          data: { expiresAt },
        });
        if (updated.count !== 1) return null;
      } else {
        const created = await transaction.chatConversation.create({
          data: { shop, expiresAt },
          select: { id: true },
        });
        id = created.id;
      }
      await transaction.chatMessage.createMany({
        data: [
          {
            conversationId: id,
            role: "user",
            mode: "AI",
            content: message,
            createdAt: now,
          },
          {
            conversationId: id,
            role: "assistant",
            mode: "AI",
            content: answer,
            handoff,
            suggestedPage: guideKey ? `${GUIDE_PREFIX}${guideKey}` : actionKey,
            createdAt: new Date(now.getTime() + 1),
          },
        ],
      });
      return id;
    });
    if (savedId) {
      return jsonResponse({ ...reply, conversationId: savedId });
    }
    // The conversation moved to a person while the question was being matched.
    return (
      (await responseAfterHumanHandoff(shop, conversationId, message)) ??
      jsonResponse({ error: "This conversation changed. Please try again." }, 409)
    );
  } catch (error) {
    console.error("[api.chatbot] Could not save written answer:", error);
    return jsonResponse(
      {
        error:
          "Your response could not be saved. Please try again or talk to a human.",
      },
      500,
    );
  }
}

function isChatbotActionKey(value: string): value is ChatbotActionKey {
  return Object.hasOwn(CHATBOT_ACTIONS, value);
}

async function reserveShopRequest(
  shop: string,
  now: Date,
  channel: (typeof CHATBOT_RATE_LIMIT_CHANNEL)[keyof typeof CHATBOT_RATE_LIMIT_CHANNEL] =
    CHATBOT_RATE_LIMIT_CHANNEL.AI,
) {
  const limit =
    channel === CHATBOT_RATE_LIMIT_CHANNEL.HUMAN_SUPPORT
      ? HUMAN_SUPPORT_RATE_LIMIT_MAX
      : CHATBOT_RATE_LIMIT_MAX;
  const resetBefore = new Date(now.getTime() - CHATBOT_RATE_LIMIT_WINDOW_MS);
  return prisma.$transaction(async (transaction) => {
    // Updating this shop row serializes each rolling-window check and insert.
    await transaction.chatbotRateLimit.upsert({
      where: { shop },
      create: { shop, lockedAt: now },
      update: { lockedAt: now },
    });

    const recentRequests = await transaction.chatbotRateLimitEvent.findMany({
      where: { shop, channel, createdAt: { gt: resetBefore, lte: now } },
      orderBy: { createdAt: "asc" },
      take: limit,
      select: { createdAt: true },
    });

    const retryAfter = getRateLimitRetryAfter(
      recentRequests.map((request) => request.createdAt),
      now,
      limit,
    );
    if (retryAfter !== null) return retryAfter;

    await transaction.chatbotRateLimitEvent.create({
      data: { shop, channel, createdAt: now },
    });
    return null;
  });
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const conversationId = new URL(request.url).searchParams.get(
    "conversationId",
  );
  const before = decodeChatMessageCursor(
    new URL(request.url).searchParams.get("before"),
  );

  if (!conversationId || !isConversationId(conversationId)) {
    return jsonResponse({ error: "A valid conversation ID is required." }, 400);
  }
  if (!before.ok) {
    return jsonResponse({ error: "Invalid history cursor." }, 400);
  }

  const now = new Date();
  const conversation = await prisma.chatConversation.findFirst({
    where: {
      id: conversationId,
      shop: session.shop,
      expiresAt: { gt: now },
    },
  });

  if (!conversation) {
    return jsonResponse({ error: "This conversation has expired." }, 404);
  }

  const messagePage = await prisma.chatMessage.findMany({
    where: {
      conversationId: conversation.id,
      ...chatMessageBeforeWhere(before.cursor),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 41,
    include: { senderAgent: { select: { name: true } } },
  });
  const hasMore = messagePage.length > 40;
  const messages = messagePage.slice(0, 40);

  return jsonResponse({
    conversationId: conversation.id,
    status: conversation.status,
    reviewDismissed: conversation.reviewDismissedAt != null,
    hasMore,
    nextCursor:
      hasMore && messages.length > 0
        ? encodeChatMessageCursor(messages[messages.length - 1])
        : null,
    messages: messages.reverse().map((message) => ({
      id: message.id,
      // The handoff confirmation is a support-system event, but it must be
      // visible in the customer transcript (the widget hides system messages).
      role:
        message.role === "system" && message.mode === "HUMAN_SUPPORT" &&
          message.content !== CHAT_SUPPORT_SYSTEM_MESSAGE.CLOSED_BY_SUPPORT
          ? "assistant"
          : message.role,
      text: message.content,
      senderName: message.senderAgent?.name ?? null,
      createdAt: message.createdAt,
      handoff: message.handoff,
      actionKey:
        message.suggestedPage && isChatbotActionKey(message.suggestedPage)
          ? message.suggestedPage
          : null,
      guideKey: storedGuideKey(message.suggestedPage),
    })),
  });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);

  const parsedBody = await readJsonPayload(request, MAX_REQUEST_BYTES);
  if (!parsedBody.ok) {
    return jsonResponse({ error: parsedBody.error }, parsedBody.status);
  }
  const payload = parsedBody.payload;

  if (typeof payload !== "object" || payload === null) {
    return jsonResponse({ error: "Send a valid JSON request." }, 400);
  }

  if ("action" in payload && payload.action === "dismissReview") {
    const id = "conversationId" in payload ? payload.conversationId : undefined;
    if (!isConversationId(id)) return jsonResponse({ error: "A valid conversation ID is required." }, 400);
    const updated = await prisma.chatConversation.updateMany({
      where: { id, shop: session.shop, status: CHAT_SUPPORT_STATUS.CLOSED, expiresAt: { gt: new Date() }, reviewDismissedAt: null },
      data: { reviewDismissedAt: new Date() },
    });
    if (!updated.count) {
      const existing = await prisma.chatConversation.findFirst({
        where: { id, shop: session.shop, status: CHAT_SUPPORT_STATUS.CLOSED, expiresAt: { gt: new Date() } },
        select: { reviewDismissedAt: true },
      });
      if (!existing?.reviewDismissedAt) return jsonResponse({ error: "Conversation is unavailable." }, 409);
    }
    return jsonResponse({ reviewDismissed: true });
  }

  const requestedHumanInMessage =
    !("action" in payload) && "message" in payload &&
    typeof payload.message === "string" && payload.message.length <= MAX_MESSAGE_LENGTH &&
    !containsSensitiveDetails(payload.message) && !containsPromptInjection(payload.message) &&
    requestsHumanSupport(payload.message);

  if (requestedHumanInMessage) {
    const retryAfter = await reserveShopRequest(
      session.shop, new Date(), CHATBOT_RATE_LIMIT_CHANNEL.HUMAN_SUPPORT,
    );
    if (retryAfter !== null) {
      return jsonResponse({ error: "The human-support message limit has been reached. Please try again later." },
        429, { "Retry-After": String(retryAfter) });
    }
  }

  if (("action" in payload && payload.action === "human") || requestedHumanInMessage) {
    const rawConversationId =
      "conversationId" in payload ? payload.conversationId : undefined;
    if (
      rawConversationId !== undefined &&
      rawConversationId !== null &&
      !isConversationId(rawConversationId)
    ) {
      return jsonResponse({ error: "A valid conversation ID is required." }, 400);
    }

    const now = new Date();
    try {
      const humanConversation = await prisma.$transaction(async (transaction) => {
        let currentId =
          typeof rawConversationId === "string" ? rawConversationId : undefined;
        if (currentId) {
          const current = await transaction.chatConversation.findFirst({
            where: {
              id: currentId,
              shop: session.shop,
              expiresAt: { gt: now },
            },
            select: { id: true, status: true },
          });
          if (!current) return { error: "This conversation has expired." } as const;
          if (current.status === CHAT_SUPPORT_STATUS.CLOSED) {
            return { error: "This support conversation is closed. Start a new chat." } as const;
          }
          if (!isKnownChatSupportStatus(current.status)) {
            return { error: "This conversation has an unsupported status." } as const;
          }
          if (current.status !== CHAT_SUPPORT_STATUS.AI) {
            if (requestedHumanInMessage && "message" in payload && typeof payload.message === "string") {
              await transaction.chatMessage.create({
                data: {
                  conversationId: current.id,
                  role: "user",
                  mode: "HUMAN_SUPPORT",
                  content: payload.message.trim(),
                  createdAt: now,
                },
              });
              await transaction.chatConversation.update({
                where: { id: current.id },
                data: { lastCustomerMessageAt: now },
              });
              return { conversationId: current.id, status: current.status, delivered: true } as const;
            }
            return { conversationId: current.id, status: current.status } as const;
          }
          const claimed = await transaction.chatConversation.updateMany({
            where: {
              id: current.id,
              shop: session.shop,
              status: CHAT_SUPPORT_STATUS.AI,
              expiresAt: { gt: now },
            },
            data: {
              status: CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT,
              aiRequestToken: null,
              aiRequestExpiresAt: null,
              lastCustomerMessageAt: now,
              expiresAt: new Date(Date.now() + CHAT_RETENTION_MS),
            },
          });
          if (claimed.count !== 1) {
            const latest = await transaction.chatConversation.findFirst({
              where: {
                id: current.id,
                shop: session.shop,
                expiresAt: { gt: now },
              },
              select: { id: true, status: true },
            });
            if (
              latest &&
              (latest.status === CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT ||
                latest.status === CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT)
            ) {
              return { conversationId: latest.id, status: latest.status } as const;
            }
            return { error: "This conversation changed. Please try again." } as const;
          }
        } else {
          const created = await transaction.chatConversation.create({
            data: {
              shop: session.shop,
              status: CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT,
              lastCustomerMessageAt: now,
              expiresAt: new Date(Date.now() + CHAT_RETENTION_MS),
            },
            select: { id: true },
          });
          currentId = created.id;
        }

        if (requestedHumanInMessage && "message" in payload && typeof payload.message === "string") {
          await transaction.chatMessage.create({
            data: {
              conversationId: currentId,
              role: "user",
              mode: "HUMAN_SUPPORT",
              content: payload.message.trim(),
              createdAt: now,
            },
          });
        }
        await transaction.chatMessage.create({
          data: {
            conversationId: currentId,
            role: "system",
            mode: "HUMAN_SUPPORT",
            content: CHAT_SUPPORT_SYSTEM_MESSAGE.WAITING_FOR_AGENT,
            handoff: true,
            createdAt: new Date(now.getTime() + (requestedHumanInMessage ? 1 : 0)),
          },
        });
        return {
          conversationId: currentId,
          status: CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT,
          startedSupport: true,
          delivered: requestedHumanInMessage,
        } as const;
      });

      if ("error" in humanConversation && humanConversation.error) {
        return jsonResponse(
          { error: humanConversation.error },
          humanConversation.error.includes("closed") ||
            humanConversation.error.includes("unsupported") ||
            humanConversation.error.includes("changed")
            ? 409
            : 404,
        );
      }
      if ("conversationId" in humanConversation) {
        abortModelRequest(session.shop, humanConversation.conversationId);
        if ("startedSupport" in humanConversation && humanConversation.startedSupport) {
          queueSupportPush({ kind: "new_request", conversationId: humanConversation.conversationId });
        }
      }
      return jsonResponse({
        conversationId: humanConversation.conversationId,
        status: humanConversation.status,
        delivered: "delivered" in humanConversation && humanConversation.delivered,
        message:
          humanConversation.status === CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT
            ? "A support agent has joined the conversation."
            : CHAT_SUPPORT_SYSTEM_MESSAGE.WAITING_FOR_AGENT,
      });
    } catch (error) {
      console.error("[api.chatbot] Could not start human support:", error);
      return jsonResponse({ error: "Could not connect you to support. Please try again." }, 500);
    }
  }

  if ("action" in payload && payload.action === "ai") {
    const aiConversationId =
      "conversationId" in payload ? payload.conversationId : undefined;
    if (!isConversationId(aiConversationId)) {
      return jsonResponse({ error: "A valid conversation ID is required." }, 400);
    }

    const now = new Date();
    try {
      const returnedToAI = await prisma.$transaction(async (transaction) => {
        const updated = await transaction.chatConversation.updateMany({
          where: {
            id: aiConversationId,
            shop: session.shop,
            status: {
              in: [
                CHAT_SUPPORT_STATUS.WAITING_FOR_AGENT,
                CHAT_SUPPORT_STATUS.ACTIVE_HUMAN_SUPPORT,
              ],
            },
            expiresAt: { gt: now },
          },
          data: {
            status: CHAT_SUPPORT_STATUS.AI,
            assignedAgentId: null,
            aiRequestToken: null,
            aiRequestExpiresAt: null,
            expiresAt: new Date(now.getTime() + CHAT_RETENTION_MS),
          },
        });
        if (updated.count !== 1) return false;

        await transaction.chatMessage.create({
          data: {
            conversationId: aiConversationId,
            role: "system",
            mode: "HUMAN_SUPPORT",
            content: CHAT_SUPPORT_SYSTEM_MESSAGE.RETURNED_TO_AI,
            createdAt: now,
          },
        });
        return true;
      });

      if (!returnedToAI) {
        return jsonResponse(
          { error: "This conversation cannot return to AI support." },
          409,
        );
      }
      return jsonResponse({
        conversationId: aiConversationId,
        status: CHAT_SUPPORT_STATUS.AI,
      });
    } catch (error) {
      console.error("[api.chatbot] Could not return to AI support:", error);
      return jsonResponse(
        { error: "Could not return to AI support. Please try again." },
        500,
      );
    }
  }

  if ("action" in payload && payload.action === "clear") {
    if (
      !("conversationId" in payload) ||
      !isConversationId(payload.conversationId)
    ) {
      return jsonResponse(
        { error: "A valid conversation ID is required." },
        400,
      );
    }

    const conversation = await prisma.chatConversation.findFirst({
      where: {
        id: payload.conversationId,
        shop: session.shop,
      },
      select: { status: true },
    });
    if (conversation && conversation.status !== CHAT_SUPPORT_STATUS.AI) {
      return jsonResponse(
        { error: "Human support conversations cannot be deleted from chat." },
        409,
      );
    }
    await prisma.chatConversation.deleteMany({
      where: {
        id: payload.conversationId,
        shop: session.shop,
        status: CHAT_SUPPORT_STATUS.AI,
      },
    });
    return jsonResponse({ status: "success" });
  }

  const message = "message" in payload ? payload.message : undefined;
  const rawConversationId =
    "conversationId" in payload ? payload.conversationId : undefined;
  const conversationId =
    typeof rawConversationId === "string" ? rawConversationId : undefined;

  if (typeof message !== "string" || !message.trim()) {
    return jsonResponse({ error: "Enter a question to continue." }, 400);
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    return jsonResponse(
      { error: `Keep your question under ${MAX_MESSAGE_LENGTH} characters.` },
      400,
    );
  }
  if (
    rawConversationId !== undefined &&
    rawConversationId !== null &&
    !isConversationId(rawConversationId)
  ) {
    return jsonResponse({ error: "A valid conversation ID is required." }, 400);
  }

  const now = new Date();
  let currentStatus: string = CHAT_SUPPORT_STATUS.AI;
  if (conversationId) {
    const conversation = await prisma.chatConversation.findFirst({
      where: {
        id: conversationId,
        shop: session.shop,
        expiresAt: { gt: now },
      },
      select: { id: true, status: true },
    });
    if (!conversation) {
      return jsonResponse(
        { error: "This conversation has expired. Start a new chat." },
        404,
      );
    }
    currentStatus = conversation.status;
    if (!isKnownChatSupportStatus(currentStatus)) {
      return jsonResponse({ error: "This conversation cannot be continued." }, 409);
    }
    if (currentStatus === CHAT_SUPPORT_STATUS.CLOSED) {
      return jsonResponse(
        { error: "This support conversation is closed. Start a new chat." },
        409,
      );
    }
  }

  if (isHumanSupportStatus(currentStatus)) {
    const retryAfter = await reserveShopRequest(
      session.shop,
      now,
      CHATBOT_RATE_LIMIT_CHANNEL.HUMAN_SUPPORT,
    );
    if (retryAfter !== null) {
      return jsonResponse(
        {
          error: `This store has reached the human-support limit of ${HUMAN_SUPPORT_RATE_LIMIT_MAX} messages per hour. Please try again later.`,
        },
        429,
        { "Retry-After": String(retryAfter) },
      );
    }

    try {
      const saved = await prisma.$transaction(async (transaction) => {
        const updated = await transaction.chatConversation.updateMany({
          where: {
            id: conversationId,
            shop: session.shop,
            status: currentStatus,
            expiresAt: { gt: new Date() },
          },
          data: {
            lastCustomerMessageAt: now,
            expiresAt: new Date(Date.now() + CHAT_RETENTION_MS),
          },
        });
        if (updated.count !== 1) {
          throw new Error("Support conversation changed before message save.");
        }
        await transaction.chatMessage.create({
          data: {
            conversationId: conversationId!,
            role: "user",
            mode: "HUMAN_SUPPORT",
            content: message.trim(),
            createdAt: now,
          },
        });
        return true;
      });
      if (conversationId) queueSupportPush({ kind: "customer_message", conversationId });
      return jsonResponse({
        status: currentStatus,
        conversationId,
        delivered: saved,
      });
    } catch (error) {
      console.error("[api.chatbot] Could not save human-support message:", error);
      return jsonResponse(
        { error: "Your message could not be delivered to support. Please try again." },
        500,
      );
    }
  }

  if (containsSensitiveDetails(message)) {
    return jsonResponse({
      answer:
        "For privacy, I did not send or save that question. Please remove identifying details, or choose Talk to a human for help with a specific store, order, customer, or donor.",
      handoff: true,
      actionKey: null,
    });
  }

  if (containsPromptInjection(message)) {
    return jsonResponse({
      answer:
        "I can help with Smart Donate questions using the published help content. For anything else, please choose Talk to a human.",
      handoff: true,
      actionKey: null,
    });
  }

  const previousQuestion =
    conversationId && isFollowUp(message)
      ? await prisma.chatMessage.findFirst({
          where: {
            conversationId,
            mode: "AI",
            role: "user",
            conversation: { is: { shop: session.shop } },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { content: true },
        })
      : null;
  const respondLocally = (reply: LocalReply) =>
    localResponse(session.shop, conversationId, message.trim(), reply);
  const topics = requestedFeatureTopics(message).filter(id => Object.hasOwn(HELP_ARTICLES, id));
  if (topics.length > 1) {
    return respondLocally({
      answer: topics.map(id => HELP_ARTICLES[id].answer).join("\n\n"),
      handoff: false,
      actionKey: null,
      guideKey: null,
      suggestions: suggestedQuestions(topics).slice(0, SUGGESTION_COUNT),
    });
  }
  const help = await findHelp(message, previousQuestion?.content);

  if (help.kind === "answer") {
    return respondLocally(articleReply(help.articleIds[0]));
  }
  if (help.kind === "uncovered") return respondLocally(uncoveredReply());

  const aiResponse = await askAi(
    session.shop,
    conversationId,
    message,
    help.articleIds,
  );
  // 409 means the conversation itself changed, so there is nothing to answer.
  if (
    aiResponse.ok ||
    aiResponse.status === 409 ||
    help.articleIds.length === 0
  ) {
    return aiResponse;
  }
  return respondLocally(closestTopicsReply(help.articleIds));
};

function articleContext(articleIds: string[]) {
  return articleIds
    .map((id) => {
      const { questions, answer, actionKey } = HELP_ARTICLES[id];
      return `## ${questions[0]}\nTopic key: ${id}\n${answer}${actionKey ? `\nPage key: ${actionKey}` : ""}`;
    })
    .join("\n\n");
}

/** Asks the AI, giving it only the help articles related to the question. */
async function askAi(
  shop: string,
  conversationId: string | undefined,
  message: string,
  articleIds: string[],
): Promise<Response> {
  const now = new Date();
  const provider = getAiProvider();
  if (!provider) {
    return jsonResponse(
      { error: "AI support is not configured. Please choose Talk to a human." },
      503,
    );
  }

  const retryAfter = await reserveShopRequest(shop, now);
  if (retryAfter !== null) {
    return jsonResponse(
      {
        error: `This store has reached the assistant's limit of ${CHATBOT_RATE_LIMIT_MAX} messages per hour. Please try again later or talk to a person.`,
      },
      429,
      { "Retry-After": String(retryAfter) },
    );
  }

  const history = conversationId
    ? await prisma.chatMessage.findMany({
        where: {
          conversationId,
          mode: "AI",
          role: { in: ["user", "assistant"] },
          conversation: {
            is: { shop, expiresAt: { gt: now } },
          },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: CONTEXT_MESSAGE_COUNT,
        select: { role: true, content: true },
      })
    : [];
  const historyContainsUnsafeInput = history.some(
    (entry) =>
      containsSensitiveDetails(entry.content) ||
      (entry.role === "user" && containsPromptInjection(entry.content)),
  );
  const conversationMessages = [
    ...(historyContainsUnsafeInput ? [] : history.reverse()).map((entry) => ({
      role: entry.role,
      content: entry.content,
    })),
    { role: "user", content: message.trim() },
  ];

  const aiRequestToken = conversationId ? randomUUID() : null;
  const aiController = new AbortController();
  if (conversationId && aiRequestToken) {
    const staleRequestBefore = new Date(Date.now() - AI_REQUEST_LEASE_MS);
    const claimed = await prisma.chatConversation.updateMany({
      where: {
        id: conversationId,
        shop,
        status: CHAT_SUPPORT_STATUS.AI,
        expiresAt: { gt: now },
        OR: [
          { aiRequestToken: null },
          { aiRequestExpiresAt: { lt: staleRequestBefore } },
        ],
      },
      data: {
        aiRequestToken,
        aiRequestExpiresAt: new Date(Date.now() + AI_REQUEST_LEASE_MS),
      },
    });
    if (claimed.count !== 1) {
      return jsonResponse(
        { error: "Another assistant response is already in progress." },
        409,
      );
    }
    activeModelRequests.set(
      modelRequestKey(shop, conversationId),
      aiController,
    );
  }

  const { model } = provider;
  let providerResponse: Response;
  let responseModel = model;
  let retried = false;
  const systemMessage = `${CHATBOT_SYSTEM_INSTRUCTION}\n\nHelp articles:\n\n${articleContext(articleIds)}`;
  const requestBody = {
    model,
    messages: [
      { role: "system", content: systemMessage },
      ...conversationMessages,
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "smart_donate_assistant_response",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            answer: { type: "string" },
            handoff: { type: "boolean" },
            openPage: {
              type: "string",
              enum: [...Object.keys(CHATBOT_ACTIONS), "none"],
            },
            helpTopic: { type: "string", enum: [...articleIds, "none"] },
          },
          required: ["answer", "handoff", "openPage", "helpTopic"],
        },
      },
    },
    max_completion_tokens: 800,
    ...provider.options,
  };
  const deadline = AbortSignal.timeout(AI_TIMEOUT_MS);
  const requestGroq = (requestedModel: string) =>
    fetch(provider.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...provider.headers,
      },
      body: JSON.stringify({ ...requestBody, model: requestedModel }),
      signal: AbortSignal.any([aiController.signal, deadline]),
    });

  try {
    const result = await requestGroqWithRetry(
      model,
      requestGroq,
      aiController.signal,
    );
    providerResponse = result.response;
    responseModel = result.model;
    retried = result.retried;
  } catch (error) {
    console.error("[api.chatbot] Groq request failed:", error);
    const handoffResponse = await responseAfterHumanHandoff(
      shop,
      conversationId,
      message.trim(),
    );
    if (handoffResponse) {
      await releaseModelRequest(
        shop,
        conversationId,
        aiRequestToken,
        aiController,
      );
      return handoffResponse;
    }
    if (
      aiController.signal.aborted &&
      aiController.signal.reason instanceof Error &&
      aiController.signal.reason.message === "HUMAN_SUPPORT_TAKEOVER"
    ) {
      const response = await responseAfterHumanHandoff(
        shop,
        conversationId,
        message.trim(),
      );
      await releaseModelRequest(
        shop,
        conversationId,
        aiRequestToken,
        aiController,
      );
      if (response) return response;
      return jsonResponse(
        { error: "AI support ended before the response was ready." },
        409,
      );
    }
    await releaseModelRequest(
      shop,
      conversationId,
      aiRequestToken,
      aiController,
    );
    return jsonResponse(
      {
        error:
          "The AI assistant could not respond. Please try again or talk to a human.",
      },
      error instanceof Error && error.name === "TimeoutError" ? 504 : 502,
    );
  }

  if (retried) {
    console.warn(
      `[api.chatbot] Groq model ${model} required a retry; response used ${responseModel}.`,
    );
  }

  if (!providerResponse.ok) {
    console.error(`[api.chatbot] Groq model ${responseModel} returned HTTP ${providerResponse.status}.`);
    const retryAfter = providerResponse.headers.get("retry-after");
    const status =
      providerResponse.status === 429
        ? 429
        : providerResponse.status === 401 ||
            providerResponse.status === 403 ||
            providerResponse.status === 503
          ? 503
          : 502;
    if (providerResponse.status === 401 || providerResponse.status === 403) {
      console.error("[api.chatbot] Groq rejected server credentials or model access; verify GROQ_API_KEY and account access.");
    }
    const handoffResponse = await responseAfterHumanHandoff(
      shop,
      conversationId,
      message.trim(),
    );
    await releaseModelRequest(
      shop,
      conversationId,
      aiRequestToken,
      aiController,
    );
    if (handoffResponse) return handoffResponse;
    return jsonResponse(
      {
        error:
          providerResponse.status === 429
            ? "The AI assistant is temporarily at its request limit. Please talk to a human."
            : providerResponse.status === 401 || providerResponse.status === 403
              ? "AI support is not configured correctly. Please contact support or talk to a person."
              : "The AI assistant is temporarily unavailable. Please try again or talk to a human.",
      },
      status,
      (status === 429 || status === 503) && retryAfter
        ? { "Retry-After": retryAfter }
        : {},
    );
  }

  let providerPayload: unknown;
  try {
    providerPayload = await providerResponse.json();
  } catch {
    console.error("[api.chatbot] Groq returned invalid JSON.");
    const handoffResponse = await responseAfterHumanHandoff(
      shop,
      conversationId,
      message.trim(),
    );
    await releaseModelRequest(
      shop,
      conversationId,
      aiRequestToken,
      aiController,
    );
    if (handoffResponse) return handoffResponse;
    return jsonResponse(
      {
        error:
          "The AI assistant returned an invalid response. Please talk to a human.",
      },
      502,
    );
  }

  const parsedResponse = parseGroqChatResponse(
    providerPayload,
    isChatbotActionKey,
  );
  if (!parsedResponse) {
    console.error(
      "[api.chatbot] Groq response did not match the support schema.",
    );
    const handoffResponse = await responseAfterHumanHandoff(
      shop,
      conversationId,
      message.trim(),
    );
    await releaseModelRequest(
      shop,
      conversationId,
      aiRequestToken,
      aiController,
    );
    if (handoffResponse) return handoffResponse;
    return jsonResponse(
      {
        error:
          "The AI assistant returned an invalid response. Please talk to a human.",
      },
      502,
    );
  }

  const { handoff } = parsedResponse;
  // Only an article the AI was given can open a guide.
  const topicId =
    !handoff &&
    parsedResponse.helpTopic &&
    articleIds.includes(parsedResponse.helpTopic)
      ? parsedResponse.helpTopic
      : null;
  const guideKey = topicId ? (HELP_ARTICLES[topicId].guideKey ?? null) : null;
  const actionKey = guideKey ? null : parsedResponse.actionKey;
  const suggestions = suggestedQuestions(
    (topicId && HELP_ARTICLES[topicId].related) ||
      articleIds.filter((id) => id !== topicId),
  ).slice(0, SUGGESTION_COUNT);
  // The chat shows plain text, so drop the bold marks some models add.
  const plainAnswer = parsedResponse.answer.replaceAll("**", "");
  const answer =
    handoff && !/human/i.test(plainAnswer)
      ? `${plainAnswer} Choose Talk to a Human and we'll help you.`
      : plainAnswer;

  try {
    const expiresAt = new Date(Date.now() + CHAT_RETENTION_MS);
    const savedConversationId = await prisma.$transaction(
      async (transaction) => {
        let savedConversationId = conversationId;
        if (savedConversationId) {
          const updated = await transaction.chatConversation.updateMany({
            where: {
              id: savedConversationId,
              shop,
              status: CHAT_SUPPORT_STATUS.AI,
              aiRequestToken,
              expiresAt: { gt: new Date() },
            },
            data: {
              expiresAt,
              aiRequestToken: null,
              aiRequestExpiresAt: null,
            },
          });
          if (updated.count !== 1) {
            throw new Error("Chat conversation changed before the response was saved.");
          }
        } else {
          const conversation = await transaction.chatConversation.create({
            data: { shop, expiresAt },
            select: { id: true },
          });
          savedConversationId = conversation.id;
        }

        const userMessageTime = new Date();
        await transaction.chatMessage.createMany({
          data: [
            {
              conversationId: savedConversationId,
              role: "user",
              mode: "AI",
              content: message.trim(),
              createdAt: userMessageTime,
            },
            {
              conversationId: savedConversationId,
              role: "assistant",
              mode: "AI",
              content: answer,
              handoff,
              suggestedPage: guideKey ? `${GUIDE_PREFIX}${guideKey}` : actionKey,
              createdAt: new Date(userMessageTime.getTime() + 1),
            },
          ],
        });

        return savedConversationId;
      },
    );

    await releaseModelRequest(
      shop,
      conversationId,
      aiRequestToken,
      aiController,
    );

    return jsonResponse({
      answer,
      handoff,
      actionKey,
      guideKey,
      suggestions,
      conversationId: savedConversationId,
    });
  } catch (error) {
    console.error("[api.chatbot] Could not save chat exchange:", error);
    const handoffResponse = await responseAfterHumanHandoff(
      shop,
      conversationId,
      message.trim(),
    );
    await releaseModelRequest(
      shop,
      conversationId,
      aiRequestToken,
      aiController,
    );
    if (handoffResponse) return handoffResponse;
    return jsonResponse(
      {
        error:
          "Your response could not be saved. Please try again or talk to a human.",
      },
      500,
    );
  }
}
