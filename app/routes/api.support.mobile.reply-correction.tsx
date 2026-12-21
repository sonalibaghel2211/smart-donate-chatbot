import type { ActionFunctionArgs } from "react-router";
import { capitalizeSentences, expandShorthand, fixSentences } from "../utils/reply-fixes";
import { withMobileSession } from "../utils/support-mobile-auth.server";
import { handleMobileRequest, invalidMobileRequest, mobileJson, mobileMethodNotAllowed, mobileUnauthenticated } from "../utils/support-mobile-http.server";

export const loader = () => mobileMethodNotAllowed(["POST"]);
export const action = ({ request }: ActionFunctionArgs) =>
  handleMobileRequest(request, ["POST"], { bearer: true, rateScope: "reply-correction" }, async (body, bearer) => {
    if (typeof body.text !== "string" || !body.text.trim() || body.text.length > 1000) return invalidMobileRequest();
    const result = await withMobileSession(bearer, async () => ({
      text: fixSentences(capitalizeSentences(expandShorthand(body.text as string))),
    }));
    return result ? mobileJson(result) : mobileUnauthenticated();
  });
