import prisma from "../db.server";
import type {
    Campaign,
    Donation,
    PosDonationLog,
    RecurringDonationLog,
    RoundUpDonationLog,
} from "@prisma/client";

export interface NormalizedDonation {
    id: string;
    orderId: string;
    orderNumber: string;
    donationAmount: number;
    currency: string;
    status: string;
    receiptStatus: string;
    donationType: string;
    donationSource: string;
    frequency: string;
    campaignName: string;
    createdAt: Date;
    subscriptionContractId?: string;
}

type PresetDonationRecord = Donation & { campaign: Pick<Campaign, "name"> };
type DonationRecord = PosDonationLog | RecurringDonationLog | RoundUpDonationLog | PresetDonationRecord;
type DonationLookup =
    | { record: PosDonationLog; source: "pos" }
    | { record: RecurringDonationLog; source: "recurring" }
    | { record: RoundUpDonationLog; source: "roundup" }
    | { record: PresetDonationRecord; source: "preset" };

export function mapFrequencyLabel(freq: string | null | undefined): string {
    if (freq === "monthly") return "Monthly";
    if (freq === "weekly") return "Weekly";
    return "One-time";
}

export function mapDonationType(source: string, frequency?: string | null): string {
    switch (source) {
        case "recurring": {
            const freq = mapFrequencyLabel(frequency);
            return freq !== "One-time" ? `Recurring (${freq})` : "One-time";
        }
        case "roundup": return "Round Up";
        case "preset": return "Preset";
        case "pos": default: return "Portion of Sale";
    }
}

export function normalizeOrderIdToNumeric(orderId: string): string {
    if (!orderId) return "";
    if (orderId.startsWith("gid://")) return orderId.split("/").pop() || orderId;
    return orderId;
}

export function toOrderGid(orderId: string): string {
    if (!orderId) return "";
    if (orderId.startsWith("gid://")) return orderId;
    return `gid://shopify/Order/${orderId}`;
}

export async function fetchDonationsByOrderIds(
    orderIds: string[],
    shop: string
): Promise<NormalizedDonation[]> {
    if (!orderIds.length) return [];

    const gidVariants = orderIds.map(id => `gid://shopify/Order/${id}`);
    const allVariants = [...orderIds, ...gidVariants];

    const [posLogs, recurringLogs, roundupLogs, presetDonations] = await Promise.all([
        prisma.posDonationLog.findMany({
            where: { shop, orderId: { in: allVariants } },
            orderBy: { createdAt: "desc" },
        }),
        prisma.recurringDonationLog.findMany({
            where: { shop, orderId: { in: allVariants } },
            orderBy: { createdAt: "desc" },
        }),
        prisma.roundUpDonationLog.findMany({
            where: { shop, orderId: { in: allVariants } },
            orderBy: { createdAt: "desc" },
        }),
        prisma.donation.findMany({
            where: { campaign: { shop }, orderId: { in: allVariants } },
            include: { campaign: { select: { name: true } } },
            orderBy: { createdAt: "desc" },
        }),
    ]);

    const normalized: NormalizedDonation[] = [
        ...posLogs.map((log) => normalizeDonationRecord(log, "pos")),
        ...recurringLogs.map((log) => normalizeDonationRecord(log, "recurring")),
        ...roundupLogs.map((log) => normalizeDonationRecord(log, "roundup")),
        ...presetDonations.map((donation) => normalizeDonationRecord(donation, "preset")),
    ];

    normalized.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return normalized;
}

export function normalizeDonationRecord(
    record: DonationRecord,
    source: "pos" | "recurring" | "roundup" | "preset"
): NormalizedDonation {
    if (source === "preset") {
        if (!("amount" in record)) {
            throw new Error("Preset donation record is missing its amount");
        }
        if (!("campaign" in record)) {
            throw new Error("Preset donation record is missing its campaign");
        }
        return {
            id: record.id,
            orderId: record.orderId || "",
            orderNumber: record.orderNumber || (record.orderId ? `#${normalizeOrderIdToNumeric(record.orderId)}` : "N/A"),
            donationAmount: record.amount || 0,
            currency: record.currency || "USD",
            status: record.status || "active",
            receiptStatus: record.receiptStatus || "pending",
            donationType: "Preset",
            donationSource: "preset",
            frequency: "One-time",
            campaignName: record.campaign.name || "Donation",
            createdAt: record.createdAt,
        };
    }

    if (!("donationAmount" in record)) {
        throw new Error("Donation log record is missing its amount");
    }

    return {
        id: record.id,
        orderId: record.orderId || "",
        orderNumber: record.orderNumber || "N/A",
        donationAmount: record.donationAmount || 0,
        currency: record.currency || "USD",
        status: record.status || "active",
        receiptStatus: record.receiptStatus || "pending",
        donationType: mapDonationType(source, "frequency" in record ? record.frequency : undefined),
        donationSource: source,
        frequency: source === "recurring" && "frequency" in record ? mapFrequencyLabel(record.frequency) : "One-time",
        campaignName: "",
        createdAt: record.createdAt,
        subscriptionContractId: "subscriptionContractId" in record ? record.subscriptionContractId || undefined : undefined,
    };
}

export async function findDonationById(
    id: string,
    shop: string
): Promise<DonationLookup | null> {
    if (!id || !shop) return null;

    const posRecord = await prisma.posDonationLog.findFirst({ where: { id, shop } });
    if (posRecord) return { record: posRecord, source: "pos" };

    const recurringRecord = await prisma.recurringDonationLog.findFirst({ where: { id, shop } });
    if (recurringRecord) return { record: recurringRecord, source: "recurring" };

    const roundupRecord = await prisma.roundUpDonationLog.findFirst({ where: { id, shop } });
    if (roundupRecord) return { record: roundupRecord, source: "roundup" };

    const donation = await prisma.donation.findFirst({
        where: { id, campaign: { shop } },
        include: { campaign: true },
    });
    if (donation) return { record: donation, source: "preset" };

    return null;
}
