import type { LoaderFunctionArgs } from "react-router";
import {
  beginSupportLogin,
  supportAuthStateCookie,
} from "../../../src/server/support-auth.server";

export const loader = async (_args: LoaderFunctionArgs) => {
  try {
    const { authorizationUrl, state } = await beginSupportLogin();
    return new Response(null, {
      status: 302,
      headers: {
        Location: authorizationUrl.href,
        "Set-Cookie": supportAuthStateCookie(state),
        "Cache-Control": "no-store",
      },
    });
  } catch {
    console.error("[support.auth.login] OIDC login is not configured.");
    return Response.json(
      { error: "Agent sign-in is unavailable. Contact the application administrator." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
};
