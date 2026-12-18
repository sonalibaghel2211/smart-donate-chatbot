import type { ActionFunctionArgs } from "react-router";
import { registerSupportDevice, unregisterSupportDevice } from "../utils/support-mobile-auth.server";
import { isFcmToken, optionalMobileText } from "../utils/support-mobile-helpers";
import { handleMobileRequest, invalidMobileRequest, mobileMethodNotAllowed, mobileNoContent, mobileUnauthenticated } from "../utils/support-mobile-http.server";

const methods = ["PUT", "DELETE"];
export const loader = () => mobileMethodNotAllowed(methods);
export const action = ({ request }: ActionFunctionArgs) =>
  handleMobileRequest(request, methods, { bearer: true }, async ({ fcmToken, appVersion, deviceName }, bearer) => {
    if (!isFcmToken(fcmToken)) return invalidMobileRequest();
    if (request.method === "DELETE") {
      return await unregisterSupportDevice(bearer, fcmToken) ? mobileNoContent() : mobileUnauthenticated();
    }
    const version = optionalMobileText(appVersion, 32);
    const name = optionalMobileText(deviceName, 191);
    if (version === null || name === null) return invalidMobileRequest();
    const registered = await registerSupportDevice(bearer, { fcmToken, appVersion: version, deviceName: name });
    return registered ? mobileNoContent() : mobileUnauthenticated();
  });
