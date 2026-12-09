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
  WAITING_FOR_AGENT:
    "Your request has been sent to our support team. You can continue messaging here while you wait.",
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

function makeChatbotPrisma(conversation, initialMessages = []) {
  const savedMessages = [...initialMessages];
  const rateEvents = [];
  const delegate = {
    chatConversation: {
      findFirst: async ({ where }) => {
        const statusMatches =
          !where.status ||
          where.status === conversation.status ||
          (Array.isArray(where.status.in) &&
            where.status.in.includes(conversation.status));
        return conversation.id === where.id &&
          conversation.shop === where.shop &&
          statusMatches
          ? { ...conversation }
          : null;
      },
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
      findMany: async () => savedMessages,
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

async function loadChatbotRoute(
  prisma,
  { containsSensitiveDetails = () => true, groqModule } = {},
) {
  const groq = groqModule ?? {
    parseGroqChatResponse: () => null,
    requestGroqWithRetry: async () => ({
      response: new Response(null),
      model: "test",
      retried: false,
    }),
  };
  return loadCommonJs("../app/routes/api.chatbot.tsx", {
    "../shopify.server": {
      authenticate: { admin: async () => ({ session: { shop: "alpha.myshopify.com" } }) },
    },
    "../db.server": { default: prisma },
    "../utils/chatbot-actions": { CHATBOT_ACTIONS: { help: { label: "Help", href: "/app/help" } } },
    "../utils/chatbot-knowledge.server": {
      CHATBOT_KNOWLEDGE: "help",
      CHATBOT_SYSTEM_INSTRUCTION: "instructions",
      containsPromptInjection: () => false,
      containsSensitiveDetails,
    },
    "../utils/chatbot-groq.server": groq,
    "../utils/chatbot-rate-limit": {
      CHATBOT_RATE_LIMIT_MAX: 20,
      CHATBOT_RATE_LIMIT_WINDOW_MS: 3_600_000,
      CHATBOT_RATE_LIMIT_CHANNEL: { AI: "AI", HUMAN_SUPPORT: "HUMAN_SUPPORT" },
      HUMAN_SUPPORT_RATE_LIMIT_MAX: 60,
      getRateLimitRetryAfter: () => null,
    },
    "../utils/chatbot-support": supportModule,
    "../utils/chat-pagination": {
      chatMessageBeforeWhere: () => ({}),
      decodeChatMessageCursor: () => ({ ok: true, cursor: null }),
      encodeChatMessageCursor: () => "cursor",
    },
  });
}

test("AI chat sends OpenAI-compatible context to Groq and preserves actions", async () => {
  const previousApiKey = process.env.GROQ_API_KEY;
  const previousModel = process.env.GROQ_MODEL;
  const previousFetch = globalThis.fetch;
  process.env.GROQ_API_KEY = "test-groq-secret";
  process.env.GROQ_MODEL = "openai/gpt-oss-120b";

  const conversation = {
    id: validConversationId,
    shop: "alpha.myshopify.com",
    status: statuses.AI,
    expiresAt: new Date(Date.now() + 60_000),
    aiRequestToken: null,
    aiRequestExpiresAt: null,
  };
  const fake = makeChatbotPrisma(conversation, [
    { id: "history-2", role: "assistant", mode: "AI", content: "Open Preset Donations." },
    { id: "history-1", role: "user", mode: "AI", content: "How do I set up a campaign?" },
  ]);
  let requestUrl;
  let requestInit;
  globalThis.fetch = async (url, init) => {
    requestUrl = url;
    requestInit = init;
    return Response.json({
      choices: [{ message: { content: JSON.stringify({
        answer: "Open the help page.",
        handoff: false,
        openPage: "help",
      }) } }],
    });
  };

  try {
    const groq = await loadEsmHelper("../app/utils/chatbot-groq.server.ts");
    const route = await loadChatbotRoute(fake.prisma, {
      containsSensitiveDetails: () => false,
      groqModule: groq,
    });
    const response = await route.action({
      request: new Request("https://app.example/api/chatbot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: validConversationId,
          message: "Where is the help page?",
        }),
      }),
    });
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.equal(result.answer, "Open the help page.");
    assert.equal(result.actionKey, "help");
    assert.equal(requestUrl, "https://api.groq.com/openai/v1/chat/completions");
    assert.equal(requestInit.headers.Authorization, "Bearer test-groq-secret");
    const requestBody = JSON.parse(requestInit.body);
    assert.equal(requestBody.model, "openai/gpt-oss-120b");
    assert.equal(requestBody.response_format.type, "json_schema");
    assert.equal(requestBody.response_format.json_schema.strict, true);
    assert.deepEqual(
      requestBody.messages.map(({ role }) => role),
      ["system", "user", "assistant", "user"],
    );
    assert.equal(requestBody.messages[2].content, "Open Preset Donations.");
    assert.equal(fake.savedMessages.at(-1).suggestedPage, "help");
  } finally {
    globalThis.fetch = previousFetch;
    if (previousApiKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previousApiKey;
    if (previousModel === undefined) delete process.env.GROQ_MODEL;
    else process.env.GROQ_MODEL = previousModel;
  }
});

test("Groq 429 and credential errors become safe client responses", async () => {
  const previousApiKey = process.env.GROQ_API_KEY;
  const previousFetch = globalThis.fetch;
  const previousConsoleError = console.error;
  process.env.GROQ_API_KEY = "test-groq-secret";
  console.error = () => {};

  try {
    const groq = await loadEsmHelper("../app/utils/chatbot-groq.server.ts");
    for (const scenario of [
      { providerStatus: 429, expectedStatus: 429, retryAfter: "13" },
      { providerStatus: 401, expectedStatus: 503 },
      { providerStatus: 403, expectedStatus: 503 },
    ]) {
      const conversation = {
        id: validConversationId,
        shop: "alpha.myshopify.com",
        status: statuses.AI,
        expiresAt: new Date(Date.now() + 60_000),
        aiRequestToken: null,
        aiRequestExpiresAt: null,
      };
      const fake = makeChatbotPrisma(conversation);
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ error: { message: "provider detail" } }), {
          status: scenario.providerStatus,
          headers: scenario.retryAfter ? { "retry-after": scenario.retryAfter } : {},
        });
      const route = await loadChatbotRoute(fake.prisma, {
        containsSensitiveDetails: () => false,
        groqModule: groq,
      });
      const response = await route.action({
        request: new Request("https://app.example/api/chatbot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            conversationId: validConversationId,
            message: "How do I configure a campaign?",
          }),
        }),
      });

      const responseBody = await response.text();
      assert.equal(response.status, scenario.expectedStatus, responseBody);
      assert.doesNotMatch(responseBody, /provider detail|test-groq-secret/);
      if (scenario.retryAfter) {
        assert.equal(response.headers.get("retry-after"), scenario.retryAfter);
      }
    }
  } finally {
    globalThis.fetch = previousFetch;
    console.error = previousConsoleError;
    if (previousApiKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previousApiKey;
  }
});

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
  assert.equal(result.message, systemMessages.WAITING_FOR_AGENT);
  assert.equal(conversation.status, statuses.WAITING_FOR_AGENT);
  assert.equal(fake.savedMessages[0].content, systemMessages.WAITING_FOR_AGENT);

  const duplicateResponse = await route.action({
    request: new Request("https://app.example/api/chatbot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "human", conversationId: validConversationId }),
    }),
  });
  assert.equal(duplicateResponse.status, 200);
  assert.equal(fake.savedMessages.length, 1, "repeated handoff must not duplicate the confirmation");
});

test("customer history exposes the persisted handoff confirmation", async () => {
  const conversation = {
    id: validConversationId,
    shop: "alpha.myshopify.com",
    status: statuses.WAITING_FOR_AGENT,
    expiresAt: new Date(Date.now() + 60_000),
  };
  const fake = makeChatbotPrisma(conversation, [
    {
      id: "handoff-confirmation",
      role: "system",
      mode: "HUMAN_SUPPORT",
      content: systemMessages.WAITING_FOR_AGENT,
      createdAt: new Date(),
    },
  ]);
  const route = await loadChatbotRoute(fake.prisma);
  const response = await route.loader({
    request: new Request(`https://app.example/api/chatbot?conversationId=${validConversationId}`),
  });
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.messages[0].role, "assistant");
  assert.equal(result.messages[0].text, systemMessages.WAITING_FOR_AGENT);
});

test("agent assignment waits for an explicit join and replies activate the thread", async () => {
  const agent = { id: "agent-1", name: "Support Agent", email: "agent@example.org" };
  const conversation = {
    id: validConversationId,
    shop: "alpha.myshopify.com",
    status: statuses.WAITING_FOR_AGENT,
    assignedAgentId: null,
    expiresAt: new Date(Date.now() + 60_000),
  };
  const savedMessages = [];
  const rateEvents = [];
  const delegate = {
    chatConversation: {
      findUnique: async () => ({ ...conversation }),
      findFirst: async ({ where }) =>
        where.id === conversation.id &&
        (!where.shop || where.shop === conversation.shop)
          ? { ...conversation, assignedAgent: { id: agent.id, name: agent.name } }
          : null,
      updateMany: async ({ where, data }) => {
        if (
          (where.shop && where.shop !== conversation.shop) ||
          (typeof where.status === "string" && where.status !== conversation.status) ||
          (Array.isArray(where.status?.in) && !where.status.in.includes(conversation.status)) ||
          (Object.hasOwn(where, "assignedAgentId") &&
            where.assignedAgentId !== conversation.assignedAgentId)
        ) return { count: 0 };
        Object.assign(conversation, data);
        return { count: 1 };
      },
    },
    supportAgent: { findUnique: async () => ({ id: agent.id }) },
    chatMessage: {
      findMany: async () => [...savedMessages]
        .sort((left, right) =>
          new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime() ||
          right.id.localeCompare(left.id),
        )
        .map((message) => ({
          ...message,
          senderAgent: message.senderAgentId ? { name: agent.name } : null,
        })),
      create: async ({ data }) => {
        const saved = { id: `agent-message-${savedMessages.length + 1}`, ...data };
        savedMessages.push(saved);
        return saved;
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
    supportConversationRead: { upsert: async () => ({}) },
  };
  const prisma = {
    ...delegate,
    $transaction: async (work) => work(delegate),
  };
  const supportAuth = {
    requireSupportAgent: async () => agent,
    assertSameOrigin: () => {},
  };
  const listRoute = await loadCommonJs("../app/routes/api.support.conversations.tsx", {
    "../db.server": { default: prisma },
    "../utils/support-auth.server": supportAuth,
    "../utils/chatbot-support": { CHAT_SUPPORT_STATUS: statuses },
  });
  const detailRoute = await loadCommonJs("../app/routes/api.support.conversations.$id.tsx", {
    "../db.server": { default: prisma },
    "../utils/support-auth.server": supportAuth,
    "../utils/chatbot-support": { CHAT_SUPPORT_STATUS: statuses },
    "../utils/chat-pagination": {
      chatMessageBeforeWhere: () => ({}),
      decodeChatMessageCursor: () => ({ ok: true, cursor: null }),
      encodeChatMessageCursor: () => "cursor",
    },
  });
  const post = (body) => new Request("https://app.example/api/support/conversations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId: validConversationId, ...body }),
  });

  const assigned = await listRoute.action({
    request: post({ action: "assign", agentId: agent.id }),
  });
  assert.equal(assigned.status, 200);
  assert.equal(conversation.status, statuses.WAITING_FOR_AGENT);
  assert.equal(conversation.assignedAgentId, agent.id);

  const joined = await listRoute.action({ request: post({ action: "join" }) });
  assert.equal(joined.status, 200);
  assert.equal(conversation.status, statuses.ACTIVE_HUMAN_SUPPORT);

  const reply = await detailRoute.action({
    request: new Request(`https://app.example/api/support/conversations/${validConversationId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "I can help with that." }),
    }),
    params: { id: validConversationId },
  });
  const replyBody = await reply.json();
  assert.equal(reply.status, 200);
  assert.equal(replyBody.message.text, "I can help with that.");
  assert.equal(replyBody.message.role, "agent");
  assert.equal(savedMessages.length, 1);
  assert.equal(savedMessages[0].senderAgentId, agent.id);

  const chatbotRoute = await loadChatbotRoute(prisma, {
    containsSensitiveDetails: () => false,
  });
  const customerReply = await chatbotRoute.action({
    request: new Request("https://app.example/api/chatbot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        conversationId: validConversationId,
        message: "Thanks, I have another question.",
      }),
    }),
  });
  const customerReplyBody = await customerReply.json();
  assert.equal(customerReply.status, 200);
  assert.equal(customerReplyBody.delivered, true);
  assert.equal(savedMessages.at(-1).role, "user");

  const agentHistory = await detailRoute.loader({
    request: new Request(`https://app.example/api/support/conversations/${validConversationId}`),
    params: { id: validConversationId },
  });
  const agentHistoryBody = await agentHistory.json();
  assert.equal(agentHistoryBody.conversation.messages.at(-1).text, "Thanks, I have another question.");

  const resolved = await listRoute.action({
    request: post({ action: "status", status: statuses.CLOSED }),
  });
  assert.equal(resolved.status, 200);
  assert.equal(conversation.status, statuses.CLOSED);
});

test("human-support messages containing personal details bypass AI filters and are saved", async () => {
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

test("AI privacy filters still block private details in AI mode", async () => {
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
  const auth = await loadEsmHelper("../app/utils/support-auth-helpers.ts");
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

  const callbackUrl = "https://app.example/api/support/auth/callback";
  const proxiedRequest = new Request("http://app.example/api/support/conversations", {
    method: "POST",
    headers: { Origin: "https://app.example" },
  });
  assert.equal(auth.isSameOriginSupportRequest(proxiedRequest, callbackUrl), true);
  assert.equal(auth.isSameOriginSupportRequest(crossOrigin, callbackUrl), false);
  const insecureOrigin = new Request(proxiedRequest, {
    headers: { Origin: "http://app.example" },
  });
  assert.equal(auth.isSameOriginSupportRequest(insecureOrigin, callbackUrl), false);
});

test("SSE event fingerprints detect new messages within the same timestamp", async () => {
  const support = await loadEsmHelper("../app/utils/chatbot-support.ts");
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
  const pagination = await loadEsmHelper("../app/utils/chat-pagination.ts");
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
