import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { createRemoteJWKSet, jwtVerify } from "jose";
import prisma from "../db.server";
import { getOidcConfiguration } from "./support-auth.server";
import { isApprovedSupportAgentEmail } from "./support-auth-helpers";
import { saveSupportAgent } from "./support-agents.server";
import { MOBILE_ID_TOKEN_MAX_AGE_SECONDS, mobileAgentClaims, type SignInProblem } from "./support-mobile-helpers";

type Agent = { id: string; name: string; email: string };
const publicAgent = { id: true, name: true, email: true } as const;
type MobileTokens = Awaited<ReturnType<typeof issueTokens>>;
export type ExchangeResult = { session: MobileTokens } | { problem: SignInProblem; email?: string };
let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function positiveTtl(value: string | undefined, fallback: number, maximum: number) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= maximum ? parsed : fallback;
}

function mobileAllowlist() {
  return process.env.SUPPORT_AGENT_EMAILS ?? "";
}

async function issueTokens(tx: Prisma.TransactionClient, agent: Agent, familyId: string, now: Date, refreshId?: string) {
  const accessToken = randomBytes(32).toString("base64url");
  const refreshToken = randomBytes(32).toString("base64url");
  const accessTtl = positiveTtl(process.env.SUPPORT_MOBILE_ACCESS_TTL_SECONDS, 900, 3600);
  const refreshTtl = positiveTtl(process.env.SUPPORT_MOBILE_REFRESH_TTL_DAYS, 30, 365);
  const accessTokenExpiresAt = new Date(now.getTime() + accessTtl * 1000);
  const refreshTokenExpiresAt = new Date(now.getTime() + refreshTtl * 86_400_000);

  await tx.supportMobileRefreshToken.create({
    data: { id: refreshId, agentId: agent.id, familyId, tokenHash: hash(refreshToken), expiresAt: refreshTokenExpiresAt },
  });
  await tx.supportAgentSession.create({
    data: { agentId: agent.id, mobileFamilyId: familyId, tokenHash: hash(accessToken), expiresAt: accessTokenExpiresAt },
  });
  return { accessToken, accessTokenExpiresAt, refreshToken, refreshTokenExpiresAt, agent };
}

export async function exchangeMobileIdToken(idToken: string, nonce: string): Promise<ExchangeResult> {
  const issuer = process.env.SUPPORT_OIDC_ISSUER?.trim();
  const audiences = (process.env.SUPPORT_OIDC_ANDROID_CLIENT_ID ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  if (!issuer || !audiences.length) return { problem: "not_configured" };

  let claims;
  try {
    const config = await getOidcConfiguration();
    const jwksUri = config.serverMetadata().jwks_uri;
    if (!jwksUri || new URL(jwksUri).protocol !== "https:") return { problem: "not_configured" };
    jwks ??= createRemoteJWKSet(new URL(jwksUri));
    ({ payload: claims } = await jwtVerify(idToken, jwks, {
      issuer, audience: audiences, requiredClaims: ["exp", "iat", "sub", "nonce"],
      maxTokenAge: MOBILE_ID_TOKEN_MAX_AGE_SECONDS, clockTolerance: 60,
    }));
  } catch (error) {
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : "Unknown error";
    console.error("[support-mobile-auth] ID token verification failed:", detail);
    return { problem: "token_rejected" };
  }

  const now = new Date();
  const checked = mobileAgentClaims(claims, nonce, audiences, mobileAllowlist(), Math.floor(now.getTime() / 1000));
  if (!("identity" in checked)) return checked;
  const { identity } = checked;

  // Store a single redemption per signed login nonce beyond its exchange window.
  const redemptionId = hash(JSON.stringify([issuer, identity.oidcSubject, nonce]));
  try {
    return await prisma.$transaction(async (tx) => {
      const agent = await saveSupportAgent(tx, identity);
      return { session: await issueTokens(tx, agent, randomUUID(), now, redemptionId) };
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") return { problem: "already_used" };
    throw error;
  }
}

// Serialize refresh rotation, logout and device changes on the agent row.
async function lockAgent(tx: Prisma.TransactionClient, agentId: string) {
  await tx.$queryRaw`SELECT id FROM SupportAgent WHERE id = ${agentId} FOR UPDATE`;
}

async function revokeFamily(tx: Prisma.TransactionClient, agentId: string, familyId: string, now: Date) {
  await tx.supportMobileRefreshToken.updateMany({ where: { agentId, familyId, revokedAt: null }, data: { revokedAt: now } });
  await tx.supportAgentSession.deleteMany({ where: { agentId, mobileFamilyId: familyId } });
  await tx.supportDevice.deleteMany({ where: { agentId, mobileFamilyId: familyId } });
}

export async function rotateMobileRefreshToken(refreshToken: string) {
  const tokenHash = hash(refreshToken);
  const owner = await prisma.supportMobileRefreshToken.findUnique({ where: { tokenHash }, select: { agentId: true } });
  if (!owner) return null;

  return prisma.$transaction(async (tx) => {
    await lockAgent(tx, owner.agentId);
    const token = await tx.supportMobileRefreshToken.findUnique({ where: { tokenHash }, include: { agent: { select: publicAgent } } });
    if (!token) return null;
    const now = new Date();
    if (token.usedAt || token.revokedAt || !isApprovedSupportAgentEmail(token.agent.email, mobileAllowlist())) {
      await revokeFamily(tx, token.agentId, token.familyId, now);
      return null;
    }
    if (token.expiresAt <= now) return null;
    await tx.supportMobileRefreshToken.update({ where: { id: token.id }, data: { usedAt: now } });
    return issueTokens(tx, token.agent, token.familyId, now);
  });
}

export async function withMobileSession<T>(
  accessToken: string,
  update: (tx: Prisma.TransactionClient, agentId: string, familyId: string) => Promise<T>,
) {
  const tokenHash = hash(accessToken);
  const owner = await prisma.supportAgentSession.findUnique({ where: { tokenHash }, select: { agentId: true } });
  if (!owner) return null;

  return prisma.$transaction(async (tx) => {
    await lockAgent(tx, owner.agentId);
    const session = await tx.supportAgentSession.findUnique({
      where: { tokenHash }, include: { agent: { select: { email: true } } },
    });
    if (
      !session?.mobileFamilyId || session.expiresAt <= new Date() ||
      !isApprovedSupportAgentEmail(session.agent.email, mobileAllowlist())
    ) return null;
    return update(tx, session.agentId, session.mobileFamilyId);
  });
}

export function logoutMobileSession(accessToken: string) {
  return withMobileSession(accessToken, async (tx, agentId, familyId) => {
    await revokeFamily(tx, agentId, familyId, new Date());
    return true;
  });
}

export async function registerSupportDevice(
  accessToken: string,
  { fcmToken, appVersion, deviceName }: { fcmToken: string; appVersion?: string; deviceName?: string },
) {
  const upsert = () => withMobileSession(accessToken, async (tx, agentId, mobileFamilyId) => {
    const device = { agentId, mobileFamilyId, appVersion: appVersion || null, deviceName: deviceName || null, lastSeenAt: new Date() };
    await tx.supportDevice.upsert({ where: { fcmToken }, create: { fcmToken, ...device }, update: device });
    return true;
  });
  try {
    return await upsert();
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") return upsert();
    throw error;
  }
}

export function unregisterSupportDevice(accessToken: string, fcmToken: string) {
  return withMobileSession(accessToken, async (tx, agentId, mobileFamilyId) => {
    await tx.supportDevice.deleteMany({ where: { fcmToken, agentId, mobileFamilyId } });
    return true;
  });
}
