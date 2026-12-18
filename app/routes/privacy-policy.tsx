import type { LinksFunction, MetaFunction } from "react-router";
import DocumentLayout, {
  documentPageLinks,
} from "../components/DocumentLayout";
import { PrivacyPolicyContent } from "../components/PrivacyPolicyContent";

export const links: LinksFunction = () => documentPageLinks();

export const meta: MetaFunction = () => {
  return [
    { title: "Privacy Policy | SmartDonate: Recurring & Receipts" },
    {
      name: "description",
      content:
        "Privacy Policy for the SmartDonate: Recurring & Receipts Shopify app by Galaxy Web Links, explaining how merchant and donor data is collected, used, and protected.",
    },
  ];
};

/**
 * Public route: /privacy-policy
 * No authentication / App Bridge required.
 */
export default function PrivacyPolicy() {
  return (
    <DocumentLayout
      title="Privacy Policy"
      updated="Last Updated: June 11, 2026"
      activePath="/privacy-policy"
    >
      <PrivacyPolicyContent />
    </DocumentLayout>
  );
}
