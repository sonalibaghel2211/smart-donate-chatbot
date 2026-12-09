export function allowedSupportAgentEmails(value: string) {
  return new Set(
    value
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isApprovedSupportAgentEmail(email: string, allowlist: string) {
  return allowedSupportAgentEmails(allowlist).has(email.trim().toLowerCase());
}

export function supportAuthStateMatches(
  cookieState: string | null,
  queryState: string | null,
) {
  return Boolean(cookieState && queryState && cookieState === queryState);
}

export function readRequestCookie(request: Request, name: string) {
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return null;

  const cookie = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  return cookie?.slice(name.length + 1) || null;
}

export function isSameOriginSupportRequest(request: Request, publicCallbackUrl?: string) {
  if (getSupportBearerToken(request) !== null) return true;
  const origin = request.headers.get("origin");
  return Boolean(origin && origin === new URL(publicCallbackUrl || request.url).origin);
}

export function getSupportBearerToken(request: Request) {
  const authorization = request.headers.get("authorization");
  if (!authorization) return null;
  return /^Bearer ([A-Za-z0-9_-]{32,128})$/.exec(authorization)?.[1] ?? null;
}

export function getSupportSessionToken(request: Request, cookieName: string) {
  const authorization = request.headers.get("authorization");
  if (authorization) return getSupportBearerToken(request);
  return readRequestCookie(request, cookieName);
}
