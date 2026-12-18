import { readJsonPayload } from "./chat-request.server";
import { checkProxyRateLimit } from "./rate-limit.server";
import { getSupportBearerToken } from "./support-auth-helpers";

type MobileHandler = (body: Record<string, unknown>, bearer: string) => Promise<Response>;
const headers = { "Cache-Control": "no-store" };
export const mobileUnauthenticated = () => mobileJson({ error: "Agent authentication required." }, 401);
export const invalidMobileRequest = () => mobileJson({ error: "Invalid request." }, 400);

export function mobileJson(body: object, status = 200) {
  return Response.json(body, { status, headers });
}

export function mobileNoContent() {
  return new Response(null, { status: 204, headers });
}

export function mobileMethodNotAllowed(methods: string[]) {
  return Response.json({ error: "Method not allowed." }, { status: 405, headers: { ...headers, Allow: methods.join(", ") } });
}

export async function handleMobileRequest(
  request: Request, methods: string[], options: { bearer?: boolean; rateScope?: string }, handle: MobileHandler,
) {
  if (!methods.includes(request.method)) return mobileMethodNotAllowed(methods);
  const bearer = getSupportBearerToken(request);
  if (options.bearer && !bearer) return mobileUnauthenticated();
  if (options.rateScope) {
    const limit = checkProxyRateLimit(request, "support-mobile", options.rateScope, 30);
    if (!limit.allowed) return Response.json({ error: "Try again later." }, {
      status: 429, headers: { ...headers, "Retry-After": String(limit.retryAfterSec) },
    });
  }
  const payload = await readJsonPayload(request, 16_000);
  if (!payload.ok) return mobileJson({ error: "Invalid request." }, payload.status);
  if (!payload.payload || typeof payload.payload !== "object" || Array.isArray(payload.payload)) return invalidMobileRequest();
  try {
    return await handle(payload.payload as Record<string, unknown>, bearer ?? "");
  } catch {
    console.error("[support-mobile] Request could not be completed.");
    return mobileJson({ error: "Request could not be completed." }, 500);
  }
}
