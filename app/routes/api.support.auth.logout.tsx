import type { ActionFunctionArgs } from "react-router";
import {
  assertSameOrigin,
  clearSupportSessionCookie,
  revokeSupportSession,
} from "../utils/support-auth.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  assertSameOrigin(request);
  await revokeSupportSession(request);
  return new Response(null, {
    status: 204,
    headers: {
      "Set-Cookie": clearSupportSessionCookie(),
      "Cache-Control": "no-store",
    },
  });
};
