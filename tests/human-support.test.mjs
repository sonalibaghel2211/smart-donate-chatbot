import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

const nativeRequire = createRequire(import.meta.url);

async function loadCommonJs(relativePath, stubs = {}) {
  const source = await readFile(new URL(relativePath, import.meta.url), "utf8");
  const result = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
    reportDiagnostics: true,
  });
  const errors = (result.diagnostics ?? []).filter(
    (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error,
  );
  assert.equal(errors.length, 0, `${relativePath} should transpile`);

  const module = { exports: {} };
  const mockRequire = (name) =>
    Object.hasOwn(stubs, name) ? stubs[name] : nativeRequire(name);
  new Function("require", "module", "exports", result.outputText)(
    mockRequire,
    module,
    module.exports,
  );
  return module.exports;
}

async function loadEsmHelper(relativePath) {
  const source = await readFile(new URL(relativePath, import.meta.url), "utf8");
  const result = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
    },
  });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputText).toString("base64")}`);
}

const statuses = {
  AI: "AI",
  WAITING_FOR_AGENT: "WAITING_FOR_AGENT",
  ACTIVE_HUMAN_SUPPORT: "ACTIVE_HUMAN_SUPPORT",
  CLOSED: "CLOSED",
};
const systemMessages = {
  WAITING_FOR_AGENT: "You are now waiting for a human support agent.",
  RETURNED_TO_AI: "The customer returned to AI support.",
};
const supportModule = {
  CHAT_SUPPORT_STATUS: statuses,
  CHAT_SUPPORT_SYSTEM_MESSAGE: systemMessages,
  isKnownChatSupportStatus: (status) => Object.values(statuses).includes(status),
  isHumanSupportStatus: (status) =>
    status === statuses.WAITING_FOR_AGENT ||
    status === statuses.ACTIVE_HUMAN_SUPPORT,
};
const validConversationId = "f8c6be21-98f4-4ca4-97d2-34cf346e1a12";

function makeChatbotPrisma(conversation) {
  const savedMessages = [];
  const rateEvents = [];
  const delegate = {
    chatConversation: {
      findFirst: async ({ where }) =>
        conversation.id === where.id && conversation.shop === where.shop
          ? { ...conversation }
          : null,
      update: async ({ where, data }) => {
        assert.equal(where.id, conversation.id);
        Object.assign(conversation, data);
        return { ...conversation };
      },
      updateMany: async ({ where, data }) => {
        if (
          where.id !== conversation.id ||
          where.shop !== conversation.shop ||
          (where.status && where.status !== conversation.status) ||
          (where.aiRequestToken && where.aiRequestToken !== conversation.aiRequestToken)
        ) {
          return { count: 0 };
        }
        Object.assign(conversation, data);
        return { count: 1 };
      },
      create: async ({ data }) => {
        Object.assign(conversation, { id: validConversationId, ...data });
        return { id: validConversationId };
      },
    },
    chatMessage: {
      create: async ({ data }) => {
        const saved = { id: `message-${savedMessages.length + 1}`, ...data };
        savedMessages.push(saved);
        return saved;
      },
      createMany: async ({ data }) => {
        savedMessages.push(...data);
        return { count: data.length };
      },
    },
    chatbotRateLimit: { upsert: async () => ({}) },
    chatbotRateLimitEvent: {
      findMany: async () => rateEvents.map((createdAt) => ({ createdAt })),
      create: async ({ data }) => {
        rateEvents.push(data.createdAt);
        return data;
      },
    },
  };
  return {
    savedMessages,
    rateEvents,
    prisma: {
      ...delegate,
      $transaction: async (work) =>
        typeof work === "function" ? work(delegate) : Promise.all(work),
    },
  };
}

async function loadChatbotRoute(prisma) {
  return loadCommonJs("../integrations/shopify-smart-donate/routes/api.chatbot.tsx", {
    "@smart-donate/host/shopify.server": {
      authenticate: { admin: async () => ({ session: { shop: "alpha.myshopify.com" } }) },
    },
    "@smart-donate/host/db.server": { default: prisma },
    "../../../src/core/chatbot-actions": { CHATBOT_ACTIONS: {} },
    "../../../src/core/chatbot-knowledge.server": {
      CHATBOT_KNOWLEDGE: "help",
      CHATBOT_SYSTEM_INSTRUCTION: "instructions",
      containsPromptInjection: () => false,
      containsSensitiveDetails: () => true,
    },
    "../../../src/core/chatbot-gemini.server": {
      parseGeminiChatResponse: () => null,
      requestGeminiWithFallback: async () => ({ response: new Response(null), model: "test", fallbackUsed: false }),
    },
    "../../../src/core/chatbot-rate-limit": {
      CHATBOT_RATE_LIMIT_MAX: 20,
      CHATBOT_RATE_LIMIT_WINDOW_MS: 3_600_000,
      CHATBOT_RATE_LIMIT_CHANNEL: { AI: "AI", HUMAN_SUPPORT: "HUMAN_SUPPORT" },
      HUMAN_SUPPORT_RATE_LIMIT_MAX: 60,
      getRateLimitRetryAfter: () => null,
    },
    "../../../src/core/chatbot-support": supportModule,
    "../../../src/core/chat-pagination": {
      chatMessageBeforeWhere: () => ({}),
      decodeChatMessageCursor: () => ({ ok: true, cursor: null }),
      encodeChatMessageCursor: () => "cursor",
    },
  });
}

test("human handoff changes an AI conversation to waiting and records the handoff", async () => {
  const conversation = {
    id: validConversationId,
    shop: "alpha.myshopify.com",
    status: statuses.AI,
    expiresAt: new Date(Date.now() + 60_000),
  };
  const fake = makeChatbotPrisma(conversation);
  const route = await loadChatbotRoute(fake.prisma);
  const response = await route.action({
    request: new Request("https://app.example/api/chatbot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "human", conversationId: validConversationId }),
    }),
  });
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.status, statuses.WAITING_FOR_AGENT);
  assert.equal(conversation.status, statuses.WAITING_FOR_AGENT);
  assert.equal(fake.savedMessages[0].content, systemMessages.WAITING_FOR_AGENT);
});

test("human-support messages containing personal details bypass Gemini filters and are saved", async () => {
  const conversation = {
    id: validConversationId,
    shop: "alpha.myshopify.com",
    status: statuses.WAITING_FOR_AGENT,
    expiresAt: new Date(Date.now() + 60_000),
  };
  const fake = makeChatbotPrisma(conversation);
  const route = await loadChatbotRoute(fake.prisma);
  const response = await route.action({
    request: new Request("https://app.example/api/chatbot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        conversationId: validConversationId,
        message: "My order number is 12345 and my email is donor@example.org",
      }),
    }),
  });
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.delivered, true);
  assert.equal(fake.savedMessages[0].mode, "HUMAN_SUPPORT");
  assert.match(fake.savedMessages[0].content, /donor@example\.org/);
  assert.equal(fake.rateEvents.length, 1);
});

test("customer conversation access remains scoped to the authenticated shop", async () => {
  const conversation = {
    id: validConversationId,
    shop: "beta.myshopify.com",
    status: statuses.AI,
    expiresAt: new Date(Date.now() + 60_000),
  };
  const fake = makeChatbotPrisma(conversation);
  const route = await loadChatbotRoute(fake.prisma);
  const response = await route.action({
    request: new Request("https://app.example/api/chatbot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "human", conversationId: validConversationId }),
    }),
  });

  assert.equal(response.status, 404);
  assert.equal(conversation.status, statuses.AI);
  assert.equal(fake.savedMessages.length, 0);
});

test("Gemini privacy filters still block private details in AI mode", async () => {
  const conversation = {
    id: validConversationId,
    shop: "alpha.myshopify.com",
    status: statuses.AI,
    expiresAt: new Date(Date.now() + 60_000),
  };
  const fake = makeChatbotPrisma(conversation);
  const route = await loadChatbotRoute(fake.prisma);
  const response = await route.action({
    request: new Request("https://app.example/api/chatbot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        conversationId: validConversationId,
        message: "My order number is 12345",
      }),
    }),
  });

  assert.equal(response.status, 200);
  assert.match((await response.json()).answer, /For privacy/);
  assert.equal(fake.savedMessages.length, 0);
});

test("agent assignment and status authorization helpers reject cross-origin cookie requests", async () => {
  const auth = await loadEsmHelper("../src/core/support-auth-helpers.ts");
  assert.equal(
    auth.isApprovedSupportAgentEmail("Agent@Example.org", "agent@example.org,other@example.org"),
    true,
  );
  assert.equal(
    auth.isApprovedSupportAgentEmail("outsider@example.org", "agent@example.org"),
    false,
  );
  assert.equal(
    auth.supportAuthStateMatches("state-one", "state-one"),
    true,
  );
  assert.equal(auth.supportAuthStateMatches("state-one", "state-two"), false);

  const sameOrigin = new Request("https://app.example/api/support/conversations", {
    headers: { Origin: "https://app.example" },
  });
  const crossOrigin = new Request("https://app.example/api/support/conversations", {
    headers: { Origin: "https://attacker.example" },
  });
  const bearerRequest = new Request("https://app.example/api/support/conversations", {
    headers: { Authorization: "Bearer abcdefghijklmnopqrstuvwxyz1234567890ABCDEFG" },
  });
  assert.equal(auth.isSameOriginSupportRequest(sameOrigin), true);
  assert.equal(auth.isSameOriginSupportRequest(crossOrigin), false);
  assert.equal(auth.isSameOriginSupportRequest(bearerRequest), true);
});

test("SSE event fingerprints detect new messages within the same timestamp", async () => {
  const support = await loadEsmHelper("../src/core/chatbot-support.ts");
  const timestamp = new Date("2026-12-07T12:00:00.123Z");
  const first = support.chatConversationEventVersion({
    status: statuses.ACTIVE_HUMAN_SUPPORT,
    updatedAt: timestamp,
    lastMessageId: "message-one",
  });
  const second = support.chatConversationEventVersion({
    status: statuses.ACTIVE_HUMAN_SUPPORT,
    updatedAt: timestamp,
    lastMessageId: "message-two",
  });
  assert.notEqual(first, second);
});

test("history cursors decode safely and order messages by timestamp then id", async () => {
  const pagination = await loadEsmHelper("../src/core/chat-pagination.ts");
  const cursor = pagination.encodeChatMessageCursor({
    id: validConversationId,
    createdAt: new Date("2026-12-07T12:00:00.123Z"),
  });
  const decoded = pagination.decodeChatMessageCursor(cursor);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.cursor.id, validConversationId);
  assert.equal(decoded.cursor.createdAt.toISOString(), "2026-12-07T12:00:00.123Z");
  assert.equal(pagination.decodeChatMessageCursor("invalid").ok, false);
  assert.deepEqual(pagination.chatMessageBeforeWhere(decoded.cursor).OR[0], {
    createdAt: { lt: decoded.cursor.createdAt },
  });
});
