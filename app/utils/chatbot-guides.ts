/**
 * Hand-written walkthroughs the assistant can open without calling an AI model.
 * The chat reply for each one is in chatbot-help.server.ts.
 * A step's `target` matches a `data-guide` attribute on the destination page.
 * Put that attribute on a regular element such as a div: Shopify fields like
 * s-text-field have no measurable size, so they can't be highlighted directly.
 */
export interface ChatbotGuideStep {
  target: string;
  title: string;
  body: string;
  /** Set when this step and the ones after it are on another page. */
  href?: string;
}

export interface ChatbotGuide {
  title: string;
  /** The page the guide starts on. */
  href: string;
  steps: readonly ChatbotGuideStep[];
  /** Shown when the page opens but its form is not available. */
  unavailable: { title: string; body: string };
}

export const CHATBOT_GUIDES = {
  createCampaign: {
    title: "Create a donation campaign",
    href: "/app/preset-donation?tab=campaign",
    steps: [
      {
        target: "add-campaign",
        title: "Choose Add Campaign",
        body: "Your campaigns are listed on this page. Choose Add Campaign to start a new one, or choose Next and I'll open the form.",
      },
      {
        target: "campaign-title",
        href: "/app/preset-donation/add",
        title: "Name your campaign",
        body: "Enter a donation campaign title. Customers see this when they choose a cause. It is required.",
      },
      {
        target: "campaign-description",
        title: "Describe the cause",
        body: "Explain how donations will make a difference. A description is required.",
      },
      {
        target: "campaign-amounts",
        title: "Set donation amounts",
        body: "Type an amount and choose Add amount. Keep at least one amount in the list. Use the × on an amount to remove it.",
      },
      {
        target: "campaign-status",
        title: "Check the campaign status",
        body: "Customers can donate only while the campaign is Active. Use this button to turn it on or off.",
      },
      {
        target: "campaign-save",
        title: "Save your campaign",
        body: "Choose Save Changes to create the campaign. It isn't saved until you do. If something required is missing, a message appears next to the button.",
      },
    ],
    unavailable: {
      title: "You can't add a campaign right now",
      body: "If this page says you've reached your campaign limit, upgrade your plan or edit your existing campaign. Otherwise, refresh the page and try again.",
    },
  },
  editCampaign: {
    title: "Edit a campaign",
    href: "/app/preset-donation?tab=campaign",
    steps: [
      {
        target: "campaign-actions",
        title: "Choose Edit campaign",
        body: "Find the campaign you want and choose Edit campaign. Make your changes, then choose Save Changes at the top of the page.",
      },
    ],
    unavailable: {
      title: "No campaigns yet",
      body: "There is no campaign to edit. Create one first with Add Campaign.",
    },
  },
  recurringDonations: {
    title: "Set up recurring donations",
    href: "/app/preset-donation?tab=campaign",
    steps: [
      {
        target: "campaign-actions",
        title: "Open a campaign",
        body: "Choose Edit campaign, then tick Enable recurring donations under Donation options and save. This option needs the Advanced or Pro plan.",
      },
    ],
    unavailable: {
      title: "No campaigns yet",
      body: "Create a campaign first. You can tick Enable recurring donations on the same form. This option needs the Advanced or Pro plan.",
    },
  },
  addWidget: {
    title: "Add the donation block to your store",
    href: "/app/preset-donation?tab=configuration",
    steps: [
      {
        target: "config-product",
        title: "For your product page",
        body: "This button opens the Shopify theme editor on your product page. Choose Add block, select Preset Campaigns, then choose Save.",
      },
      {
        target: "config-cart",
        title: "For your cart page",
        body: "Use this button to add the same block to your cart page. Choose Add block, select Preset Campaigns, then choose Save.",
      },
    ],
    unavailable: {
      title: "The setup buttons didn't appear",
      body: "Refresh the page and try again, or open Online Store, then Themes, then Customize in Shopify admin.",
    },
  },
  storeDisplay: {
    title: "Control where donations appear",
    href: "/app",
    steps: [
      {
        target: "app-status",
        title: "Turn all widgets on or off",
        body: "Enable All shows your donation widgets in the store. Disable All hides every widget and keeps your settings.",
      },
      {
        target: "empty-cart",
        title: "Choose what happens in an empty cart",
        body: "Show on Empty Cart keeps donation blocks visible when the cart has no items. This saves right away.",
      },
    ],
    unavailable: {
      title: "The display settings didn't appear",
      body: "Open Home in the app menu and look for Global App Status.",
    },
  },
  roundUp: {
    title: "Set up round-up donations",
    href: "/app/roundup",
    steps: [
      {
        target: "roundup-status",
        title: "Activate the widget",
        body: "Choose Activate Widget. Customers see the round-up option only while it is Live.",
      },
      {
        target: "roundup-title",
        title: "Write the title",
        body: "Enter the title customers see in the cart. You can also change the description, image and checkbox label below it.",
      },
      {
        target: "roundup-rules",
        title: "Choose a rounding rule",
        body: "Round to the nearest 1, 5 or 10, or choose Fixed Amount.",
      },
      {
        target: "roundup-save",
        title: "Save your settings",
        body: "Choose Save Settings. Then add the Round Up Donation block to your cart page in the Shopify theme editor.",
      },
    ],
    unavailable: {
      title: "The round-up settings didn't appear",
      body: "Choose the Settings tab on the Round Up Donation page, then ask me again.",
    },
  },
  portionOfSale: {
    title: "Set up portion of sale",
    href: "/app/portion-sale?tab=settings",
    steps: [
      {
        target: "portion-status",
        title: "Enable portion of sale",
        body: "Choose Enable. The status changes to show the widget is on.",
      },
      {
        target: "portion-basis",
        title: "Choose orders or products",
        body: "Order-Based uses the order total. Product Based uses the price of each product.",
      },
      {
        target: "portion-type",
        title: "Choose percentage or fixed amount",
        body: "Fixed Amount is available on every plan. Percentage needs the Advanced or Pro plan.",
      },
      {
        target: "portion-value",
        title: "Set how much to donate",
        body: "Enter the amount or percentage. With a fixed amount you can also set a minimum value.",
      },
      {
        target: "portion-status",
        title: "Save your settings",
        body: "Choose Save here. Then open the Configuration tab to add the block to your product or cart page.",
      },
    ],
    unavailable: {
      title: "The portion of sale settings didn't appear",
      body: "Choose the Settings tab on the Portion of Sale page, then ask me again.",
    },
  },
  paymentRecovery: {
    title: "Set up payment recovery",
    href: "/app/payment-recovery",
    steps: [
      {
        target: "recovery-enable",
        title: "Turn on recovery",
        body: "Switch on Smart Recovery System so failed recurring payments are retried.",
      },
      {
        target: "recovery-retries",
        title: "Choose the retry schedule",
        body: "Set the number of attempts and the days between them. Both can be from 1 to 10.",
      },
      {
        target: "recovery-fallback",
        title: "Choose what happens if every retry fails",
        body: "Pause the subscription, cancel it, or skip the failed order.",
      },
      {
        target: "recovery-save",
        title: "Save your settings",
        body: "Choose Save Settings. Nothing changes until you do.",
      },
    ],
    unavailable: {
      title: "Payment Recovery needs the Pro plan",
      body: "Upgrade to Pro under Pricing Plans to change these settings.",
    },
  },
  emailSettings: {
    title: "Set up emails and receipts",
    href: "/app/email-settings",
    steps: [
      {
        target: "email-contact",
        title: "Enter your contact email",
        body: "Customers who reply to a donation email reach you at this address. It is required.",
      },
      {
        target: "email-logo",
        title: "Add your logo",
        body: "Upload an image under 1 MB to show at the top of your emails.",
      },
      {
        target: "email-templates",
        title: "Choose an email template",
        body: "Pick a template to view it. Editing templates needs the Pro plan.",
      },
      {
        target: "email-save",
        title: "Save your settings",
        body: "Choose Save to keep your changes. If the button says No Changes, there is nothing to save yet.",
      },
    ],
    unavailable: {
      title: "The email settings didn't appear",
      body: "Choose Emails on the left of the Email Configuration Settings page, then ask me again.",
    },
  },
  donationActivity: {
    title: "See your donations",
    href: "/app/donation-activity",
    steps: [
      {
        target: "activity-filters",
        title: "Choose a donation type",
        body: "Show all donations, or only one type. The Preset Donation and Round Up filters need the Advanced or Pro plan.",
      },
      {
        target: "activity-table",
        title: "Find the donation",
        body: "Each row shows the date, order, type, amount and receipt. Use the buttons on the right to download or resend a receipt.",
      },
    ],
    unavailable: {
      title: "The donation list didn't appear",
      body: "Refresh the page and try again.",
    },
  },
  trackDonation: {
    title: "See reports and trends",
    href: "/app/track-donation",
    steps: [
      {
        target: "track-filters",
        title: "Choose what to report on",
        body: "Pick a donation type and year, then choose Track to update the charts.",
      },
      {
        target: "track-export",
        title: "Export the report",
        body: "Download the same data as a CSV or PDF file.",
      },
    ],
    unavailable: {
      title: "The report didn't appear",
      body: "Refresh the page and try again.",
    },
  },
  upgradePlan: {
    title: "Upgrade your plan",
    href: "/app/pricing",
    steps: [
      {
        target: "next-plan",
        title: "This is the next plan up",
        body: "Check what it adds, then choose its button to switch. Shopify asks you to approve the charge before anything changes.",
      },
    ],
    unavailable: {
      title: "You're on the highest plan",
      body: "Pro includes every feature, so there is nothing to upgrade.",
    },
  },
  changePlan: {
    title: "Change your plan",
    href: "/app/pricing",
    steps: [
      {
        target: "pricing-plans",
        title: "Choose a plan",
        body: "Compare the plans and choose the button on the one you want. Shopify asks you to approve the charge before anything changes.",
      },
    ],
    unavailable: {
      title: "The plans didn't appear",
      body: "Refresh the page and try again.",
    },
  },
} as const satisfies Record<string, ChatbotGuide>;

export type ChatbotGuideKey = keyof typeof CHATBOT_GUIDES;

export function isChatbotGuideKey(value: unknown): value is ChatbotGuideKey {
  return typeof value === "string" && Object.hasOwn(CHATBOT_GUIDES, value);
}
