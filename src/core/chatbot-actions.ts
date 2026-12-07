export const CHATBOT_ACTIONS = {
  campaigns: { label: "Donation Campaigns", href: "/app/preset-donation" },
  recurring: {
    label: "Recurring Subscriptions",
    href: "/app/recurring-subscriptions",
  },
  portionSale: { label: "Portion of Sale", href: "/app/portion-sale" },
  roundUp: { label: "Round-Up Settings", href: "/app/roundup" },
  activity: { label: "Donation Activity", href: "/app/donation-activity" },
  analytics: { label: "Analytics", href: "/app/analytics" },
  emailSettings: {
    label: "Email & Receipt Settings",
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
  help: { label: "Help & Support", href: "/app/help" },
} as const;

export type ChatbotActionKey = keyof typeof CHATBOT_ACTIONS;
