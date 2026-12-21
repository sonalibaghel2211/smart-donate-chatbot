import type { LoaderFunctionArgs } from "react-router";
import {
  clearSupportAuthStateCookie,
  finishSupportLogin,
  supportSessionCookie,
} from "../utils/support-auth.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  try {
    const session = await finishSupportLogin(request);
    if (!session || "problem" in session) {
      const headers = new Headers({
        Location: `/support?error=${session?.problem ?? "authentication_failed"}`,
        "Cache-Control": "no-store",
      });
      headers.append("Set-Cookie", clearSupportAuthStateCookie());
      return new Response(null, {
        status: 302,
        headers,
      });
    }

    const headers = new Headers({
      Location: "/support",
      "Cache-Control": "no-store",
    });
    headers.append("Set-Cookie", supportSessionCookie(session.token, session.expiresAt));
    headers.append("Set-Cookie", clearSupportAuthStateCookie());
    return new Response(null, {
      status: 302,
      headers,
    });
  } catch (error) {
    const detail = error instanceof Error ? `${error.name}: ${error.message}` : "Unknown error";
    console.error("[support.auth.callback] OIDC validation failed:", detail);
    const headers = new Headers({
      Location: "/support?error=authentication_failed",
      "Cache-Control": "no-store",
    });
    headers.append("Set-Cookie", clearSupportAuthStateCookie());
    return new Response(null, {
      status: 302,
      headers,
    });
  }
};
