import type { ActionFunctionArgs } from "react-router";
import { rotateMobileRefreshToken } from "../utils/support-mobile-auth.server";
import { isMobileRefreshToken } from "../utils/support-mobile-helpers";
import { handleMobileRequest, mobileJson, mobileMethodNotAllowed, mobileUnauthenticated } from "../utils/support-mobile-http.server";

const methods = ["POST"];
export const loader = () => mobileMethodNotAllowed(methods);
export const action = ({ request }: ActionFunctionArgs) =>
  handleMobileRequest(request, methods, { rateScope: "refresh" }, async ({ refreshToken }) => {
    if (!isMobileRefreshToken(refreshToken)) return mobileUnauthenticated();
    const session = await rotateMobileRefreshToken(refreshToken);
    return session ? mobileJson(session) : mobileUnauthenticated();
  });
