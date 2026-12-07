import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { authenticate } from "@smart-donate/host/shopify.server";
import prisma from "@smart-donate/host/db.server";
import {
  CHATBOT_ACTIONS,
  type ChatbotActionKey,
} from "../../../src/core/chatbot-actions";
import {
  CHATBOT_KNOWLEDGE,
  CHATBOT_SYSTEM_INSTRUCTION,
  containsPromptInjection,
  containsSensitiveDetails,
} from "../../../src/core/chatbot-knowledge.server";
import {
  parseGeminiChatResponse,
  requestGeminiWithFallback,
} from "../../../src/core/chatbot-gemini.server";
import {
  CHATBOT_RATE_LIMIT_MAX,
  CHATBOT_RATE_LIMIT_WINDOW_MS,
  getRateLimitRetryAfter,
} from "../../../src/core/chatbot-rate-limit";

const JSON_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const MAX_MESSAGE_LENGTH = 1000;
const MAX_REQUEST_BYTES = 16_000;
const CHAT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const CONTEXT_MESSAGE_COUNT = 12;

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

async function readJsonPayload(
  request: Request,
): Promise<
  | { ok: true; payload: unknown }
  | { ok: false; status: 400 | 413; error: string }
> {
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return { ok: false, status: 413, error: "Request is too large." };
  }

  const reader = request.body?.getReader();
  if (!reader) {
    return { ok: false, status: 400, error: "Send a valid JSON request." };
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    let chunk = await reader.read();
    while (!chunk.done) {
      const { value } = chunk;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_REQUEST_BYTES) {
        await reader.cancel();
        return { ok: false, status: 413, error: "Request is too large." };
      }
      chunks.push(value);
      chunk = await reader.read();
    }

    const body = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { ok: true, payload: JSON.parse(new TextDecoder().decode(body)) };
  } catch {
    return { ok: false, status: 400, error: "Send a valid JSON request." };
  } finally {
    reader.releaseLock();
  }
}

function isConversationId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}

function isChatbotActionKey(value: string): value is ChatbotActionKey {
  return Object.hasOwn(CHATBOT_ACTIONS, value);
}

async function reserveShopRequest(shop: string, now: Date) {
  const resetBefore = new Date(now.getTime() - CHATBOT_RATE_LIMIT_WINDOW_MS);
  return prisma.$transaction(async (transaction) => {
    // Updating this shop row serializes each rolling-window check and insert.
    await transaction.chatbotRateLimit.upsert({
      where: { shop },
      create: { shop, lockedAt: now },
      update: { lockedAt: now },
    });

    const recentRequests = await transaction.chatbotRateLimitEvent.findMany({
      where: { shop, createdAt: { gt: resetBefore, lte: now } },
      orderBy: { createdAt: "asc" },
      take: CHATBOT_RATE_LIMIT_MAX,
      select: { createdAt: true },
    });

    const retryAfter = getRateLimitRetryAfter(
      recentRequests.map((request) => request.createdAt),
      now,
    );
    if (retryAfter !== null) return retryAfter;

    await transaction.chatbotRateLimitEvent.create({
      data: { shop, createdAt: now },
    });
    return null;
  });
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const conversationId = new URL(request.url).searchParams.get(
    "conversationId",
  );

  if (!conversationId || !isConversationId(conversationId)) {
    return jsonResponse({ error: "A valid conversation ID is required." }, 400);
  }

  const now = new Date();
  const conversation = await prisma.chatConversation.findFirst({
    where: {
      id: conversationId,
      shop: session.shop,
      expiresAt: { gt: now },
    },
    include: {
      messages: {
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 40,
      },
    },
  });

  if (!conversation) {
    return jsonResponse({ error: "This conversation has expired." }, 404);
  }

  return jsonResponse({
    conversationId: conversation.id,
    messages: conversation.messages.reverse().map((message) => ({
      role: message.role,
      text: message.content,
      handoff: message.handoff,
      actionKey:
        message.suggestedPage && isChatbotActionKey(message.suggestedPage)
          ? message.suggestedPage
          : null,
    })),
  });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);

  const parsedBody = await readJsonPayload(request);
  if (!parsedBody.ok) {
    return jsonResponse({ error: parsedBody.error }, parsedBody.status);
  }
  const payload = parsedBody.payload;

  if (typeof payload !== "object" || payload === null) {
    return jsonResponse({ error: "Send a valid JSON request." }, 400);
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

    await prisma.chatConversation.deleteMany({
      where: { id: payload.conversationId, shop: session.shop },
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

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return jsonResponse(
      { error: "AI support is not configured. Please choose Talk to a human." },
      503,
    );
  }

  const now = new Date();
  if (conversationId) {
    const conversation = await prisma.chatConversation.findFirst({
      where: {
        id: conversationId,
        shop: session.shop,
        expiresAt: { gt: now },
      },
      select: { id: true },
    });
    if (!conversation) {
      return jsonResponse(
        { error: "This conversation has expired. Start a new chat." },
        404,
      );
    }
  }

  const retryAfter = await reserveShopRequest(session.shop, now);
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
          conversation: {
            is: { shop: session.shop, expiresAt: { gt: now } },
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
  const contents = [
    ...(historyContainsUnsafeInput ? [] : history.reverse()).map((entry) => ({
      role: entry.role === "assistant" ? "model" : "user",
      parts: [{ text: entry.content }],
    })),
    { role: "user", parts: [{ text: message.trim() }] },
  ];

  const model = process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash";
  let providerResponse: Response;
  let responseModel = model;
  let fallbackUsed = false;
  const requestBody = JSON.stringify({
    systemInstruction: {
      parts: [
        {
          text: `${CHATBOT_SYSTEM_INSTRUCTION}\n\nKnowledge base:\n${CHATBOT_KNOWLEDGE}`,
        },
      ],
    },
    contents,
    generationConfig: {
      responseMimeType: "application/json",
      responseJsonSchema: {
        type: "object",
        properties: {
          answer: { type: "string" },
          handoff: { type: "boolean" },
          openPage: {
            type: "string",
            enum: [...Object.keys(CHATBOT_ACTIONS), "none"],
          },
        },
        required: ["answer", "handoff", "openPage"],
      },
      maxOutputTokens: 400,
    },
  });
  const requestGemini = (requestedModel: string) =>
    fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(requestedModel)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: requestBody,
        signal: AbortSignal.timeout(20_000),
      },
    );

  try {
    const result = await requestGeminiWithFallback(model, requestGemini);
    providerResponse = result.response;
    responseModel = result.model;
    fallbackUsed = result.fallbackUsed;
  } catch (error) {
    console.error("[api.chatbot] Gemini request failed:", error);
    return jsonResponse(
      {
        error:
          "The AI assistant could not respond. Please try again or talk to a human.",
      },
      502,
    );
  }

  if (fallbackUsed) {
    console.warn(
      `[api.chatbot] Gemini model ${model} was unavailable; using fallback model ${responseModel}.`,
    );
  }

  if (!providerResponse.ok) {
    console.error(
      `[api.chatbot] Gemini model ${responseModel} returned HTTP ${providerResponse.status}.`,
    );
    const retryAfter = providerResponse.headers.get("retry-after");
    const status =
      providerResponse.status === 429
        ? 429
        : providerResponse.status === 503
          ? 503
          : 502;
    return jsonResponse(
      {
        error:
          providerResponse.status === 429
            ? "The AI assistant is temporarily at its request limit. Please talk to a human."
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
    console.error("[api.chatbot] Gemini returned invalid JSON.");
    return jsonResponse(
      {
        error:
          "The AI assistant returned an invalid response. Please talk to a human.",
      },
      502,
    );
  }

  const parsedResponse = parseGeminiChatResponse(
    providerPayload,
    isChatbotActionKey,
  );
  if (!parsedResponse) {
    console.error(
      "[api.chatbot] Gemini response did not match the support schema.",
    );
    return jsonResponse(
      {
        error:
          "The AI assistant returned an invalid response. Please talk to a human.",
      },
      502,
    );
  }

  const { answer, handoff, actionKey } = parsedResponse;

  try {
    const expiresAt = new Date(Date.now() + CHAT_RETENTION_MS);
    const savedConversationId = await prisma.$transaction(
      async (transaction) => {
        let savedConversationId = conversationId;
        if (savedConversationId) {
          const updated = await transaction.chatConversation.updateMany({
            where: {
              id: savedConversationId,
              shop: session.shop,
              expiresAt: { gt: new Date() },
            },
            data: { expiresAt },
          });
          if (updated.count !== 1) {
            throw new Error(
              "Chat conversation expired before the response was saved.",
            );
          }
        } else {
          const conversation = await transaction.chatConversation.create({
            data: { shop: session.shop, expiresAt },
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
              content: message.trim(),
              createdAt: userMessageTime,
            },
            {
              conversationId: savedConversationId,
              role: "assistant",
              content: answer,
              handoff,
              suggestedPage: actionKey,
              createdAt: new Date(userMessageTime.getTime() + 1),
            },
          ],
        });

        return savedConversationId;
      },
    );

    return jsonResponse({
      answer,
      handoff,
      actionKey,
      conversationId: savedConversationId,
    });
  } catch (error) {
    console.error("[api.chatbot] Could not save chat exchange:", error);
    return jsonResponse(
      {
        error:
          "Your response could not be saved. Please try again or talk to a human.",
      },
      500,
    );
  }
};
