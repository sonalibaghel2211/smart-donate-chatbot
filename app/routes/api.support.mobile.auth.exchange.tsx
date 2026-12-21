import { randomBytes } from "node:crypto";
import type { ActionFunctionArgs } from "react-router";
import { exchangeMobileIdToken } from "../utils/support-mobile-auth.server";
import { optionalMobileText, type SignInProblem } from "../utils/support-mobile-helpers";
import {
  handleMobileRequest, invalidMobileRequest, mobileJson, mobileMethodNotAllowed,
} from "../utils/support-mobile-http.server";

const methods = ["POST"];
const PROBLEMS: Record<SignInProblem, [status: number, error: string]> = {
  not_configured: [503, "Mobile sign-in is not set up on this server."],
  token_rejected: [401, "The sign-in could not be verified."],
  already_used: [401, "This sign-in was already used."],
  email_not_verified: [403, "This account's email address is not verified."],
  account_not_approved: [403, "This account is not on the support team list."],
};
export const loader = () => mobileMethodNotAllowed(methods);
export const action = ({ request }: ActionFunctionArgs) =>
  handleMobileRequest(request, methods, { rateScope: "exchange" }, async ({ idToken, nonce, deviceName }) => {
    if (
      typeof idToken !== "string" || !idToken || idToken.length > 12_000 ||
      typeof nonce !== "string" || !nonce || nonce.length > 256 ||
      optionalMobileText(deviceName, 191) === null
    ) return invalidMobileRequest();
    const result = await exchangeMobileIdToken(idToken, nonce);
    if ("session" in result) return mobileJson(result.session);
    // The same reference is shown in the app, so one failed sign-in can be found in the logs.
    const reference = randomBytes(4).toString("hex");
    const [status, error] = PROBLEMS[result.problem];
    console.error(`[support-mobile-auth] Sign-in refused: ${result.problem} (reference ${reference}).`);
    return mobileJson({ error, code: result.problem, reference, ...(result.email && { email: result.email }) }, status);
  });
