import type { LoaderFunctionArgs } from "react-router";
import { redirect } from "react-router";

// Keep existing bookmarks working while analytics now lives in Track Donation.
export function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  return redirect(`/app/track-donation${url.search}`);
}

export default function LegacyAnalyticsRedirect() {
  return null;
}
