export const CHATBOT_ACTIONS = {
  dashboard: { label: "Home", href: "/app" },
  campaigns: { label: "Donation Preferences", href: "/app/preset-donation" },
  recurring: {
    label: "Subscription Management",
    href: "/app/recurring-subscriptions",
  },
  portionSale: { label: "Portion of Sale", href: "/app/portion-sale" },
  roundUp: { label: "Round Up Donation", href: "/app/roundup" },
  activity: { label: "Donation Activity", href: "/app/donation-activity" },
  tributes: { label: "Tribute Donations", href: "/app/tribute-donations" },
  analytics: { label: "Track Donation", href: "/app/track-donation" },
  emailSettings: {
    label: "Email/Receipt Settings",
    href: "/app/email-settings",
  },
  paymentRecovery: {
    label: "Payment Recovery",
    href: "/app/payment-recovery",
  },
  billingAttempts: {
    label: "Billing Attempts",
    href: "/app/billing-attempts",
  },
  pricing: { label: "Pricing Plans", href: "/app/pricing" },
  help: { label: "Help & Support", href: "/app/help" },
} as const;

export type ChatbotActionKey = keyof typeof CHATBOT_ACTIONS;
