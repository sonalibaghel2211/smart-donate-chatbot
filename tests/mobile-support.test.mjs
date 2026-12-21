import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

const nativeRequire = createRequire(import.meta.url);

async function load(path, stubs = {}, extension = "ts") {
  const source = await readFile(new URL(`../app/${path}.${extension}`, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const module = { exports: {} };
  const require = (key) => Object.hasOwn(stubs, key) ? stubs[key] : nativeRequire(key);
  new Function("require", "module", "exports", compiled.outputText)(require, module, module.exports);
  return module.exports;
}

const supportAuth = await load("utils/support-auth-helpers");
const helps = await load("utils/support-mobile-helpers", { "./support-auth-helpers": supportAuth });
const push = await load("utils/support-push");
const agentA = { id: "first", name: "First", email: "first@example.test" };
const agentB = { id: "second", name: "Second", email: "second@example.test" };
const allowlist = [agentA.email, agentB.email].join(",");
const conversationId = "b652368f-98db-45c3-8f74-127c887fb366";
const hash = (value) => createHash("sha256").update(value).digest("hex");

test("approved recipients cover new, assigned, and unassigned events", () => {
  const agents = [agentA, agentB, { id: "removed", email: "removed@example.test" }];
  const approved = supportAuth.allowedSupportAgentEmails(allowlist);
  const targets = (event, existing) => agents.filter((agent) =>
    push.isSupportPushRecipient(agent, approved, push.supportPushRecipientId(event, existing)),
  ).map(({ id }) => id);
  assert.deepEqual(targets({ kind: "new_request", conversationId }, agentB.id), [agentA.id, agentB.id]);
  assert.deepEqual(targets({ kind: "customer_message", conversationId }, null), [agentA.id, agentB.id]);
  assert.deepEqual(targets({ kind: "customer_message", conversationId }, agentB.id), [agentB.id]);
  assert.deepEqual(targets({ kind: "customer_message", conversationId }, "removed"), []);
  assert.deepEqual(targets({ kind: "assigned", conversationId, agentId: agentA.id }, agentB.id), [agentA.id]);
});

test("push notification and data contain only generic content", () => {
  const result = push.buildSupportPush({ kind: "assigned", conversationId, agentId: agentA.id, shop: "private", message: "private" }, "Another App");
  assert.deepEqual(result.notification, { title: "Another App", body: "New support message" });
  assert.deepEqual(result.data, { type: "support_message", kind: "assigned", conversationId });
  assert.deepEqual(result.android, {
    priority: "high", ttl: 3_600_000, collapseKey: conversationId,
    notification: { channelId: "support_messages", tag: conversationId, visibility: "public", priority: "high" },
  });
});

test("ID claims require native audience, fresh timestamps, and approved verified identity", () => {
  const now = 1_800_000_000;
  const claim = { sub: "subject", aud: "android", iat: now - 1, exp: now + 20, nonce: "nonce", email: agentA.email, email_verified: true };
  const check = (patch) => helps.mobileAgentClaims({ ...claim, ...patch }, "nonce", ["android"], allowlist, now);
  assert.equal(check({}).identity.email, agentA.email);
  for (const patch of [
    { aud: "web" }, { aud: ["web", "android"], azp: "web" }, { exp: now },
    { iat: now - 601 }, { nonce: "wrong" }, { nonce: "wrong", email: "removed@example.test" },
  ]) assert.deepEqual(check(patch), { problem: "token_rejected" }, JSON.stringify(patch));
  assert.deepEqual(check({ email_verified: "true" }), { problem: "email_not_verified" });
  assert.deepEqual(check({ email: "Removed@example.test" }), { problem: "account_not_approved", email: "removed@example.test" });
});

async function fixture(t) {
  const previous = process.env.SUPPORT_AGENT_EMAILS;
  process.env.SUPPORT_AGENT_EMAILS = allowlist;
  t.after(() => {
    if (previous === undefined) delete process.env.SUPPORT_AGENT_EMAILS;
    else process.env.SUPPORT_AGENT_EMAILS = previous;
  });

  const tokens = [];
  const sessions = [];
  const devices = new Map();
  const agents = new Map([agentA, agentB].map((agent) => [agent.id, agent]));
  const matches = (entry, query) => Object.entries(query).every(([key, value]) => entry[key] === value);
  const find = (items, { where, include }) => {
    const entry = items.find((row) => matches(row, where));
    return entry && { ...entry, ...(include && { agent: agents.get(entry.agentId) }) };
  };
  const db = {
    $queryRaw: async (sql) => assert.match(sql.join(""), /FOR UPDATE/),
    $transaction: async (operation) => operation(db),
    supportMobileRefreshToken: {
      findUnique: async (query) => find(tokens, query),
      create: async ({ data }) => tokens.push({ ...data, id: data.id ?? `token-${tokens.length}`, usedAt: null, revokedAt: null }),
      update: async ({ where, data }) => Object.assign(tokens.find((item) => matches(item, where)), data),
      updateMany: async ({ where, data }) => tokens.filter((item) => matches(item, where)).forEach((item) => Object.assign(item, data)),
    },
    supportAgentSession: {
      findUnique: async (query) => find(sessions, query),
      create: async ({ data }) => sessions.push(data),
      deleteMany: async ({ where }) => {
        for (let index = sessions.length - 1; index >= 0; index--) {
          if (matches(sessions[index], where)) sessions.splice(index, 1);
        }
      },
    },
    supportDevice: {
      upsert: async ({ where, create, update }) => {
        const existing = devices.get(where.fcmToken);
        devices.set(where.fcmToken, existing ? { ...existing, ...update } : create);
      },
      deleteMany: async ({ where }) => {
        for (const [key, row] of devices) if (matches(row, where)) devices.delete(key);
      },
    },
  };

  const auth = await load("utils/support-mobile-auth.server", {
    "../db.server": { default: db },
    "./support-auth.server": {},
    "./support-auth-helpers": supportAuth,
    "./support-mobile-helpers": helps,
    "./support-agents.server": {},
  });
  return { auth, tokens, sessions, devices };
}

test("refresh reuse and allowlist removal revoke the right family", async (t) => {
  const { auth, tokens, sessions, devices } = await fixture(t);
  const original = "a".repeat(43);
  const timeout = new Date(Date.now() + 60_000);
  tokens.push({ id: "old", familyId: "A", agentId: agentA.id, tokenHash: hash(original), usedAt: null, revokedAt: null, expiresAt: timeout });
  sessions.push({ agentId: agentA.id, mobileFamilyId: "A" }, { agentId: agentA.id, mobileFamilyId: "B" },
    { agentId: agentA.id, mobileFamilyId: null });
  devices.set("phone", { agentId: agentA.id, mobileFamilyId: "A" });

  const rotated = await auth.rotateMobileRefreshToken(original);
  assert.ok(tokens[0].usedAt);
  assert.equal(tokens[1].familyId, "A");
  assert.equal(tokens[1].tokenHash, hash(rotated.refreshToken));
  assert.equal(await auth.rotateMobileRefreshToken(original), null);
  assert.ok(tokens.every(({ revokedAt }) => revokedAt));
  assert.deepEqual(sessions.map(({ mobileFamilyId }) => mobileFamilyId), ["B", null]);
  assert.equal(devices.size, 0);
  assert.equal(await auth.rotateMobileRefreshToken(rotated.refreshToken), null);

  const second = "b".repeat(43);
  tokens.push({ id: "second", familyId: "B", agentId: agentA.id, tokenHash: hash(second), usedAt: null, revokedAt: null, expiresAt: timeout });
  process.env.SUPPORT_AGENT_EMAILS = agentB.email;
  assert.equal(await auth.rotateMobileRefreshToken(second), null);
  assert.ok(tokens.at(-1).revokedAt);
  assert.deepEqual(sessions.map(({ mobileFamilyId }) => mobileFamilyId), [null]);
});

test("registration moves a shared device, and logout preserves the other login", async (t) => {
  const { auth, sessions, devices } = await fixture(t);
  const oldAccess = "a".repeat(43);
  const newAccess = "b".repeat(43);
  const expiresAt = new Date(Date.now() + 60_000);
  sessions.push(
    { agentId: agentA.id, mobileFamilyId: "A", tokenHash: hash(oldAccess), expiresAt },
    { agentId: agentB.id, mobileFamilyId: "B", tokenHash: hash(newAccess), expiresAt },
  );
  assert.equal(await auth.registerSupportDevice(oldAccess, { fcmToken: "shared", deviceName: "Phone" }), true);
  assert.equal(await auth.registerSupportDevice(newAccess, { fcmToken: "shared", appVersion: "2.0" }), true);
  assert.equal(devices.size, 1);
  assert.equal(devices.get("shared").agentId, agentB.id);
  assert.equal(devices.get("shared").appVersion, "2.0");
  await auth.unregisterSupportDevice(oldAccess, "shared");
  await auth.logoutMobileSession(oldAccess);
  assert.equal(devices.size, 1);
  await auth.logoutMobileSession(newAccess);
  assert.equal(devices.size, 0);
  assert.equal(sessions.length, 0);
});

test("one approved email keeps one agent across sign-in methods", async () => {
  const { saveSupportAgent } = await load("utils/support-agents.server");
  const rows = [];
  const find = (where) => rows.find((row) => Object.entries(where).every(([key, value]) => row[key] === value)) ?? null;
  const tx = { supportAgent: {
    findUnique: async ({ where }) => find(where),
    upsert: async ({ where, create, update }) => {
      const row = find(where);
      if (row) return Object.assign(row, update);
      rows.push({ id: `agent-${rows.length + 1}`, ...create });
      return rows.at(-1);
    },
    update: async ({ where, data }) => Object.assign(find(where), data),
  } };
  const first = await saveSupportAgent(tx, { oidcSubject: "auth0|1", email: agentA.email, name: "First" });
  const google = await saveSupportAgent(tx, { oidcSubject: "google-oauth2|1", email: agentA.email, name: "First" });
  assert.equal(google.id, first.id);
  assert.equal(rows.length, 1);
  await saveSupportAgent(tx, { oidcSubject: "google-oauth2|1", email: "renamed@example.test", name: "First" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, "renamed@example.test");
});

const projects = await load("utils/support-projects");
const key = `spk_${"k".repeat(43)}`;
const projectSettings = JSON.stringify([
  { id: "reviews", name: "Reviews", color: "#1F6FEB", keyHash: hash(key) },
  { id: "Bad Id", name: "Skipped" },
  { id: "plain", name: "Plain", color: "red" },
]);

test("project settings skip bad entries and never expose key hashes", (t) => {
  t.mock.method(console, "error", () => {});
  assert.deepEqual(projects.parseSupportProjects("not json").map(({ id }) => id), ["smart-donate"]);
  const parsed = projects.parseSupportProjects(projectSettings);
  assert.deepEqual(parsed.map(({ id }) => id), ["smart-donate", "reviews", "plain"]);
  assert.equal(parsed[2].color, "#5B6470");
  process.env.SUPPORT_PROJECTS = projectSettings;
  t.after(() => delete process.env.SUPPORT_PROJECTS);
  assert.ok(projects.supportProjects().every((project) => !("keyHash" in project)));
  assert.equal(projects.supportProject("retired").name, "retired");
});

test("another app can only reach its own conversations with its own key", async (t) => {
  t.mock.method(console, "error", () => {});
  process.env.SUPPORT_PROJECTS = projectSettings;
  t.after(() => delete process.env.SUPPORT_PROJECTS);
  const connect = await load("utils/support-connect.server", {
    "./chat-request.server": await load("utils/chat-request.server"),
    "./rate-limit.server": await load("utils/rate-limit.server"),
    "./support-projects": projects,
  });
  const queries = [];
  const pushes = [];
  let open = true;
  const db = {
    $transaction: async (work) => work(db),
    chatConversation: {
      create: async ({ data }) => { queries.push(data); return { id: conversationId }; },
      updateMany: async ({ where }) => { queries.push(where); return { count: open ? 1 : 0 }; },
      deleteMany: async ({ where }) => { queries.push(where); return { count: 2 }; },
    },
    chatMessage: { create: async ({ data }) => ({ id: "m", createdAt: data.createdAt, conversation: { status: "WAITING_FOR_AGENT" } }) },
  };
  const { action } = await load("routes/api.support.connect.conversations", {
    "../db.server": { default: db },
    "../utils/chatbot-support": await load("utils/chatbot-support"),
    "../utils/support-connect.server": connect,
    "../utils/support-push.server": { queueSupportPush: (event) => pushes.push(event) },
  }, "tsx");
  const call = (body, { method = "POST", bearer = key } = {}) => action({ request: new Request("https://app.example/x", {
    method, headers: { authorization: `Bearer ${bearer}` }, body: JSON.stringify(body),
  }) });
  const shop = "alpha.myshopify.com";
  assert.equal((await call({ shop, message: "Hi" }, { bearer: `spk_${"x".repeat(43)}` })).status, 401);
  assert.equal((await call({ shop: "evil.example", message: "Hi" })).status, 400);
  assert.equal((await call({ shop, message: " " })).status, 400);
  assert.equal(queries.length, 0);
  assert.equal((await call({ shop, message: "Hi", project: "smart-donate" })).status, 201);
  assert.equal((await call({ shop, message: "More", conversationId })).status, 200);
  open = false;
  assert.equal((await call({ shop, message: "Late", conversationId })).status, 409);
  assert.deepEqual(await (await call({ shop }, { method: "DELETE" })).json(), { deleted: 2 });
  assert.ok(queries.every((query) => query.project === "reviews" && query.shop === shop));
  assert.deepEqual(pushes.map(({ kind }) => kind), ["new_request", "customer_message"]);
});
