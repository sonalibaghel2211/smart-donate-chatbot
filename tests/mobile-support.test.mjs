import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";

const nativeRequire = createRequire(import.meta.url);

async function load(path, stubs = {}) {
  const source = await readFile(new URL(`../app/${path}.ts`, import.meta.url), "utf8");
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
  const result = push.buildSupportPush({ kind: "assigned", conversationId, agentId: agentA.id, shop: "private", message: "private" });
  assert.deepEqual(result.notification, { title: "Smart Donate Support", body: "New support message" });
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
  assert.equal(check({}).email, agentA.email);
  for (const patch of [
    { aud: "web" }, { aud: ["web", "android"], azp: "web" }, { exp: now },
    { iat: now - 601 }, { nonce: "wrong" }, { email_verified: "true" }, { email: "removed@example.test" },
  ]) assert.equal(check(patch), null, JSON.stringify(patch));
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
