import { timingSafeEqual } from "node:crypto";

export function isCronAuthorized(request: Request): boolean {
  const expectedSecret = process.env.CRON_SECRET?.trim();
  const authorization = request.headers.get("authorization");
  if (!expectedSecret || !authorization || !authorization.startsWith("Bearer ")) {
    return false;
  }

  const suppliedSecret = authorization.slice("Bearer ".length);
  const expected = Buffer.from(expectedSecret, "utf8");
  const supplied = Buffer.from(suppliedSecret, "utf8");
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

export function unauthorizedCronResponse(): Response {
  return new Response("Unauthorized", { status: 401 });
}
