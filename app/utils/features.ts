export type PlanType = "basic" | "basic_legacy" | "advanced" | "pro";

export interface PlanFeatures {
    maxDonationAmount?: number;
    maxCampaigns: number | null; // null = unlimited
    canUsePercentageDonation: boolean;
    canUseRecurringDonations: boolean;
    canUsePublicCampaignPages: boolean;
    canSendReceiptEmail: boolean;
    canDownloadReceipt: boolean;
    canSendRefundEmail: boolean;
    canSendCancelEmail: boolean;
    canEditTemplates: boolean;
    canUseFilters: boolean;
    canUseCustomBranding: boolean;
    canSendReminders: boolean;
    canUsePaymentRecovery: boolean;
    showBranding: boolean;
}

export const PLAN_FEATURES: Record<PlanType, PlanFeatures> = {
    basic: {
        maxCampaigns: 1,
        canUsePercentageDonation: false,
        canUseRecurringDonations: false,
        canUsePublicCampaignPages: false,
        canSendReceiptEmail: false,
        canDownloadReceipt: true,
        canSendRefundEmail: false,
        canSendCancelEmail: false,
        canEditTemplates: false,
        canUseFilters: false,
        canUseCustomBranding: false,
        canSendReminders: false,
        canUsePaymentRecovery: false,
        showBranding: true,
    },
    basic_legacy: {
        maxCampaigns: 1,
        canUsePercentageDonation: false,
        canUseRecurringDonations: false,
        canUsePublicCampaignPages: false,
        canSendReceiptEmail: true,
        canDownloadReceipt: true,
        canSendRefundEmail: false,
        canSendCancelEmail: false,
        canEditTemplates: false,
        canUseFilters: false,
        canUseCustomBranding: false,
        canSendReminders: false,
        canUsePaymentRecovery: false,
        showBranding: true,
    },
    advanced: {
        maxCampaigns: null,
        canUsePercentageDonation: true,
        canUseRecurringDonations: true,
        canUsePublicCampaignPages: false,
        canSendReceiptEmail: true,
        canDownloadReceipt: true,
        canSendRefundEmail: true,
        canSendCancelEmail: false,
        canEditTemplates: false,
        canUseFilters: true,
        canUseCustomBranding: false,
        canSendReminders: true,
        canUsePaymentRecovery: false,
        showBranding: false,
    },
    pro: {
        maxCampaigns: null,
        canUsePercentageDonation: true,
        canUseRecurringDonations: true,
        canUsePublicCampaignPages: true,
        canSendReceiptEmail: true,
        canDownloadReceipt: true,
        canSendRefundEmail: true,
        canSendCancelEmail: true,
        canEditTemplates: true,
        canUseFilters: true,
        canUseCustomBranding: true,
        canSendReminders: true,
        canUsePaymentRecovery: true,
        showBranding: false,
    },
};

export function checkFeatureAccess(plan: string | null | undefined, feature: keyof PlanFeatures, status?: string | null): boolean {
    if (status && status !== "active" && status !== "pending") {
        return !!PLAN_FEATURES.basic[feature];
    }
    const planType = (plan as PlanType) || "basic";
    const features = PLAN_FEATURES[planType] || PLAN_FEATURES.basic;
    return !!features[feature];
}

export function hasActiveSubscription(
    subscription: { plan?: string | null; status?: string | null; isLegacy?: boolean } | null | undefined,
    requiredFeature: keyof PlanFeatures
): boolean {
    if (!subscription || subscription.status !== "active") {
        return !!PLAN_FEATURES.basic[requiredFeature];
    }
    let planType = (subscription.plan as PlanType) || "basic";
    if (planType === "basic" && subscription.isLegacy) {
        planType = "basic_legacy";
    }
    const features = PLAN_FEATURES[planType] || PLAN_FEATURES.basic;
    return !!features[requiredFeature];
}


export const PLAN_DETAILS = {
    basic: {
        name: "Basic",
        price: "Free",
        description: "Starter level (minimum usable)",
    },
    basic_legacy: {
        name: "Legacy Basic",
        price: "$1.99",
        description: "Legacy Basic plan ($1.99/mo with email)",
    },
    advanced: {
        name: "Advanced",
        price: "$4.99",
        description: "For growing merchants",
    },
    pro: {
        name: "Pro",
        price: "$9.00",
        description: "Full power for your store",
    },
};
