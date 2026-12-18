import type { JWTPayload } from "jose";
import { isApprovedSupportAgentEmail } from "./support-auth-helpers";

export const MOBILE_ID_TOKEN_MAX_AGE_SECONDS = 600;

export function mobileAgentClaims(claims: JWTPayload, nonce: string, audiences: string[], allowlist: string, now: number) {
  const tokenAudiences = typeof claims.aud === "string" ? [claims.aud] : claims.aud;
  if (
    !tokenAudiences?.some((audience) => audiences.includes(audience)) ||
    ((tokenAudiences.length > 1 || claims.azp !== undefined) &&
      (typeof claims.azp !== "string" || !tokenAudiences.includes(claims.azp) || !audiences.includes(claims.azp))) ||
    typeof claims.iat !== "number" || claims.iat > now + 60 || now - claims.iat > MOBILE_ID_TOKEN_MAX_AGE_SECONDS ||
    typeof claims.exp !== "number" || claims.exp <= now || claims.nonce !== nonce ||
    typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 191 ||
    claims.email_verified !== true || typeof claims.email !== "string"
  ) return null;
  const email = claims.email.trim().toLowerCase();
  if (email.length > 191 || !isApprovedSupportAgentEmail(email, allowlist)) return null;
  const name = typeof claims.name === "string" ? claims.name.trim().slice(0, 191) : "";
  return { oidcSubject: claims.sub, email, name: name || email };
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
