import type { JWTPayload } from "jose";
import { isApprovedSupportAgentEmail } from "./support-auth-helpers";

export const MOBILE_ID_TOKEN_MAX_AGE_SECONDS = 600;

/** Why a sign-in was refused. The app shows a specific message for each. */
export type SignInProblem =
  | "not_configured" | "token_rejected" | "already_used" | "email_not_verified" | "account_not_approved";

type Identity = { oidcSubject: string; email: string; name: string };
type ClaimsResult = { identity: Identity } | { problem: SignInProblem; email?: string };

/** Email problems are only reported once the token is known to belong to this sign-in. */
export function mobileAgentClaims(
  claims: JWTPayload, nonce: string, audiences: string[], allowlist: string, now: number,
): ClaimsResult {
  const tokenAudiences = typeof claims.aud === "string" ? [claims.aud] : claims.aud;
  if (
    !tokenAudiences?.some((audience) => audiences.includes(audience)) ||
    ((tokenAudiences.length > 1 || claims.azp !== undefined) &&
      (typeof claims.azp !== "string" || !tokenAudiences.includes(claims.azp) || !audiences.includes(claims.azp))) ||
    typeof claims.iat !== "number" || claims.iat > now + 60 || now - claims.iat > MOBILE_ID_TOKEN_MAX_AGE_SECONDS ||
    typeof claims.exp !== "number" || claims.exp <= now || claims.nonce !== nonce ||
    typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 191
  ) return { problem: "token_rejected" };
  if (claims.email_verified !== true || typeof claims.email !== "string") return { problem: "email_not_verified" };
  const email = claims.email.trim().toLowerCase();
  if (email.length > 191 || !isApprovedSupportAgentEmail(email, allowlist)) return { problem: "account_not_approved", email };
  const name = typeof claims.name === "string" ? claims.name.trim().slice(0, 191) : "";
  return { identity: { oidcSubject: claims.sub, email, name: name || email } };
}

export function optionalMobileText(value: unknown, maxLength: number) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > maxLength) return null;
  return value.trim();
}

export function isFcmToken(value: unknown): value is string {
  return typeof value === "string" && /^[!-~]{1,512}$/.test(value);
}

export function isMobileRefreshToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}
