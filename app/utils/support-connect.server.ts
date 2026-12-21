import { createHash, timingSafeEqual } from "node:crypto";
import { readJsonPayload } from "./chat-request.server";
import { checkProxyRateLimit } from "./rate-limit.server";
import { supportProjectByKeyHash, type SupportProject } from "./support-projects";

const headers = { "Cache-Control": "no-store" };
const REQUESTS_PER_MINUTE = 600;

export const connectJson = (body: object, status = 200) => Response.json(body, { status, headers });

function projectFor(request: Request) {
  const key = /^Bearer (spk_[A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!key) return null;
  return supportProjectByKeyHash(
    createHash("sha256").update(key).digest("hex"),
    (left, right) => timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex")),
  );
}

/** Handles a call from another Shopify app's server, limited to that app's own conversations. */
export async function handleConnectRequest(
  request: Request, handle: (project: SupportProject) => Promise<Response>,
) {
  const project = projectFor(request);
  if (!project) return connectJson({ error: "A valid project key is required." }, 401);
  const limit = checkProxyRateLimit(request, project.id, "support-connect", REQUESTS_PER_MINUTE);
  if (!limit.allowed) {
    return Response.json({ error: "Try again later." }, {
      status: 429, headers: { ...headers, "Retry-After": String(limit.retryAfterSec) },
    });
  }
  try {
    return await handle(project);
  } catch (error) {
    console.error(`[support-connect] Request from ${project.id} failed:`, error instanceof Error ? error.name : "Unknown error");
    return connectJson({ error: "Request could not be completed." }, 500);
  }
}

export async function connectBody(request: Request): Promise<Record<string, unknown> | null> {
  const payload = await readJsonPayload(request, 16_000);
  if (!payload.ok || !payload.payload || typeof payload.payload !== "object" || Array.isArray(payload.payload)) return null;
  return payload.payload as Record<string, unknown>;
}

export function connectShop(value: unknown) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,80}\.myshopify\.com$/i.test(value) ? value.toLowerCase() : null;
}
