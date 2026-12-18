import type { ActionFunctionArgs } from "react-router";
import { logoutMobileSession } from "../utils/support-mobile-auth.server";
import { isFcmToken } from "../utils/support-mobile-helpers";
import { handleMobileRequest, invalidMobileRequest, mobileMethodNotAllowed, mobileNoContent, mobileUnauthenticated } from "../utils/support-mobile-http.server";

const methods = ["POST"];
export const loader = () => mobileMethodNotAllowed(methods);
export const action = ({ request }: ActionFunctionArgs) =>
  handleMobileRequest(request, methods, { bearer: true }, async ({ fcmToken }, bearer) => {
    if (fcmToken !== undefined && !isFcmToken(fcmToken)) return invalidMobileRequest();
    return await logoutMobileSession(bearer) ? mobileNoContent() : mobileUnauthenticated();
  });
