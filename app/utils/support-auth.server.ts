import { createHash, randomBytes } from "node:crypto";
import * as oidc from "openid-client";
import prisma from "../db.server";
import { saveSupportAgent } from "./support-agents.server";
import {
  allowedSupportAgentEmails,
  getSupportSessionToken,
  isSameOriginSupportRequest,
  readRequestCookie,
  supportAuthStateMatches,
} from "./support-auth-helpers";

const SESSION_COOKIE = "smart_donate_support";
const AUTH_STATE_COOKIE = "__Secure-smart_donate_support_state";
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const AUTH_STATE_TTL_MS = 10 * 60 * 1000;

let oidcConfiguration: Promise<oidc.Configuration> | undefined;

function requiredEnvironment(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export function isSupportAuthConfigured() {
  return [
    "SUPPORT_OIDC_ISSUER",
    "SUPPORT_OIDC_CLIENT_ID",
    "SUPPORT_OIDC_CLIENT_SECRET",
    "SUPPORT_OIDC_REDIRECT_URI",
    "SUPPORT_AGENT_EMAILS",
  ].every((name) => Boolean(process.env[name]?.trim()));
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function randomToken() {
  return randomBytes(32).toString("base64url");
}

export function getOidcConfiguration() {
  oidcConfiguration ??= oidc
    .discovery(
      new URL(requiredEnvironment("SUPPORT_OIDC_ISSUER")),
      requiredEnvironment("SUPPORT_OIDC_CLIENT_ID"),
      requiredEnvironment("SUPPORT_OIDC_CLIENT_SECRET"),
    )
    .catch((error) => {
      oidcConfiguration = undefined;
      throw error;
    });
  return oidcConfiguration;
}

function allowedAgentEmails() {
  return allowedSupportAgentEmails(requiredEnvironment("SUPPORT_AGENT_EMAILS"));
}

export async function beginSupportLogin({ chooseAccount = false } = {}) {
  const config = await getOidcConfiguration();
  const state = oidc.randomState();
  const nonce = oidc.randomNonce();
  const pkceVerifier = oidc.randomPKCECodeVerifier();
  const pkceChallenge = await oidc.calculatePKCECodeChallenge(pkceVerifier);
  const redirectUri = requiredEnvironment("SUPPORT_OIDC_REDIRECT_URI");

  await prisma.supportAuthState.create({
    data: {
      stateHash: hash(state),
      nonce,
      pkceVerifier,
      expiresAt: new Date(Date.now() + AUTH_STATE_TTL_MS),
    },
  });

  const authorizationUrl = oidc.buildAuthorizationUrl(config, {
    redirect_uri: redirectUri,
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: pkceChallenge,
    code_challenge_method: "S256",
    // Without this the provider signs the previous account straight back in.
    ...(chooseAccount ? { prompt: "login" } : {}),
  });

  return { authorizationUrl, state };
}

export function supportAuthStateCookie(state: string) {
  return `${AUTH_STATE_COOKIE}=${state}; Path=/api/support/auth/callback; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.floor(AUTH_STATE_TTL_MS / 1000)}`;
}

export function clearSupportAuthStateCookie() {
  return `${AUTH_STATE_COOKIE}=; Path=/api/support/auth/callback; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function isSupportAuthStateBound(request: Request, state: string) {
  return supportAuthStateMatches(readRequestCookie(request, AUTH_STATE_COOKIE), state);
}

export async function finishSupportLogin(request: Request) {
  const params = new URL(request.url).searchParams;
  const state = params.get("state");
  if (!state || !isSupportAuthStateBound(request, state)) return null;

  const storedState = await prisma.supportAuthState.findUnique({
    where: { stateHash: hash(state) },
  });
  const now = new Date();
  if (
    !storedState ||
    storedState.consumedAt ||
    storedState.expiresAt <= now
  ) {
    return null;
  }

  const consumed = await prisma.supportAuthState.updateMany({
    where: {
      id: storedState.id,
      consumedAt: null,
      expiresAt: { gt: now },
    },
    data: { consumedAt: now },
  });
  if (consumed.count !== 1) return null;

  const config = await getOidcConfiguration();
  // Preserve the configured HTTPS redirect_uri origin behind reverse proxies.
  const callbackUrl = new URL(requiredEnvironment("SUPPORT_OIDC_REDIRECT_URI"));
  callbackUrl.search = new URL(request.url).search;
  const tokens = await oidc.authorizationCodeGrant(config, callbackUrl, {
    pkceCodeVerifier: storedState.pkceVerifier,
    expectedState: state,
    expectedNonce: storedState.nonce,
    idTokenExpected: true,
  });
  const claims = tokens.claims();
  if (
    !claims ||
    typeof claims.sub !== "string" ||
    typeof claims.email !== "string" ||
    claims.email_verified !== true
  ) {
    return { problem: "email_not_verified" } as const;
  }

  const email = claims.email.trim().toLowerCase();
  if (!allowedAgentEmails().has(email)) return { problem: "account_not_approved" } as const;
  const name =
    typeof claims.name === "string" && claims.name.trim()
      ? claims.name.trim().slice(0, 191)
      : email;

  const agent = await prisma.$transaction((tx) => saveSupportAgent(tx, { oidcSubject: claims.sub, email, name }));
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await prisma.supportAgentSession.create({
    data: {
      agentId: agent.id,
      tokenHash: hash(token),
      expiresAt,
    },
  });

  return { token, expiresAt };
}

function sessionToken(request: Request) {
  return getSupportSessionToken(request, SESSION_COOKIE);
}

export function supportSessionCookie(token: string, expiresAt: Date) {
  const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export function clearSupportSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export async function getSupportAgent(request: Request) {
  const token = sessionToken(request);
  if (!token || token.length > 128) return null;

  const session = await prisma.supportAgentSession.findUnique({
    where: { tokenHash: hash(token) },
    include: { agent: true },
  });
  if (!session) return null;
  if (session.expiresAt <= new Date()) {
    await prisma.supportAgentSession.deleteMany({ where: { id: session.id } });
    return null;
  }
  if (!allowedAgentEmails().has(session.agent.email.toLowerCase())) return null;
  return { ...session.agent, sessionId: session.id };
}

export async function requireSupportAgent(request: Request) {
  const agent = await getSupportAgent(request);
  if (!agent) {
    throw new Response(JSON.stringify({ error: "Agent authentication required." }), {
      status: 401,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  }
  return agent;
}

export function assertSameOrigin(request: Request) {
  if (!isSameOriginSupportRequest(request, process.env.SHOPIFY_APP_URL)) {
    throw new Response(JSON.stringify({ error: "Invalid request origin." }), {
      status: 403,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  }
}

export async function revokeSupportSession(request: Request) {
  const token = sessionToken(request);
  if (!token || token.length > 128) return;
  await prisma.supportAgentSession.deleteMany({
    where: { tokenHash: hash(token) },
  });
}
