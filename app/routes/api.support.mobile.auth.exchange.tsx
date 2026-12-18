import type { ActionFunctionArgs } from "react-router";
import { exchangeMobileIdToken } from "../utils/support-mobile-auth.server";
import { optionalMobileText } from "../utils/support-mobile-helpers";
import {
  handleMobileRequest, invalidMobileRequest, mobileJson, mobileMethodNotAllowed, mobileUnauthenticated,
} from "../utils/support-mobile-http.server";

const methods = ["POST"];
export const loader = () => mobileMethodNotAllowed(methods);
export const action = ({ request }: ActionFunctionArgs) =>
  handleMobileRequest(request, methods, { rateScope: "exchange" }, async ({ idToken, nonce, deviceName }) => {
    if (
      typeof idToken !== "string" || !idToken || idToken.length > 12_000 ||
      typeof nonce !== "string" || !nonce || nonce.length > 256 ||
      optionalMobileText(deviceName, 191) === null
    ) return invalidMobileRequest();
    const session = await exchangeMobileIdToken(idToken, nonce);
    return session ? mobileJson(session) : mobileUnauthenticated();
  });
