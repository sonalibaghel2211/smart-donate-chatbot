import prisma from "../db.server";
import { getYearMonthInTimeZone } from "./campaign-dates";

export type DonationReportRecord = {
  id: string;
  orderNumber: string;
  createdAt: Date;
  type: "Campaign" | "Recurring" | "Round-Up" | "POS";
  campaign: string;
  donor: string;
  email: string;
  amount: number;
  currency: string;
  status: string;
  frequency: string;
};

export type DonationReportFilters = {
  start?: Date;
  endExclusive?: Date;
};

export async function loadDonationReport(shop: string, filters: DonationReportFilters = {}) {
  const createdAt = filters.start || filters.endExclusive
    ? {
        ...(filters.start ? { gte: filters.start } : {}),
        ...(filters.endExclusive ? { lt: filters.endExclusive } : {}),
      }
    : undefined;
  const dateFilter = createdAt ? { createdAt } : {};

  const [donations, recurring, roundUps, pos] = await Promise.all([
    prisma.donation.findMany({
      where: { campaign: { shop }, ...dateFilter },
      include: { campaign: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.recurringDonationLog.findMany({
      where: { shop, ...dateFilter },
      orderBy: { createdAt: "desc" },
    }),
    prisma.roundUpDonationLog.findMany({
      where: { shop, ...dateFilter },
      include: { campaign: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.posDonationLog.findMany({
      where: { shop, ...dateFilter },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const records: DonationReportRecord[] = [
    ...donations.map((entry) => ({
      id: entry.id,
      orderNumber: entry.orderNumber || entry.orderId || "",
      createdAt: entry.createdAt,
      type: "Campaign" as const,
      campaign: entry.campaign.name,
      donor: entry.isAnonymous ? "Anonymous" : entry.donorName || "",
      email: entry.isAnonymous ? "" : entry.donorEmail || "",
      amount: entry.amount,
      currency: entry.currency,
      status: entry.status,
      frequency: "One-time",
    })),
    ...recurring.map((entry) => ({
      id: entry.id,
      orderNumber: entry.orderNumber || entry.orderId,
      createdAt: entry.createdAt,
      type: "Recurring" as const,
      campaign: "Recurring donation",
      donor: entry.isAnonymous ? "Anonymous" : entry.donorName || "",
      email: entry.isAnonymous ? "" : entry.donorEmail || "",
      amount: entry.donationAmount,
      currency: entry.currency,
      status: entry.status,
      frequency: entry.frequency,
    })),
    ...roundUps.map((entry) => ({
      id: entry.id,
      orderNumber: entry.orderNumber || entry.orderId,
      createdAt: entry.createdAt,
      type: "Round-Up" as const,
      campaign: entry.campaign?.name || "Round-Up donation",
      donor: entry.isAnonymous ? "Anonymous" : entry.donorName || "",
      email: entry.isAnonymous ? "" : entry.donorEmail || "",
      amount: entry.donationAmount,
      currency: entry.currency,
      status: entry.status,
      frequency: "One-time",
    })),
    ...pos.map((entry) => ({
      id: entry.id,
      orderNumber: entry.orderNumber || entry.orderId,
      createdAt: entry.createdAt,
      type: "POS" as const,
      campaign: "Store contribution",
      donor: "",
      email: "",
      amount: entry.donationAmount,
      currency: entry.currency,
      status: entry.status,
      frequency: "One-time",
    })),
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

  const activeRecords = records.filter((record) => record.status === "active");
  const donorKeys = new Set<string>();
  for (const record of activeRecords) {
    const email = record.email.trim().toLowerCase();
    donorKeys.add(email || `order:${record.orderNumber || record.id}`);
  }

  const typeTotals = ["Campaign", "Recurring", "Round-Up", "POS"].map((type) => {
    const typed = activeRecords.filter((record) => record.type === type);
    return {
      type,
      count: typed.length,
      amount: typed.reduce((sum, record) => sum + record.amount, 0),
    };
  });

  const campaignMap = new Map<string, { count: number; amount: number }>();
  for (const record of activeRecords) {
    if (record.type !== "Campaign" && record.type !== "Round-Up") continue;
    const name = record.campaign || "Unassigned campaign";
    const current = campaignMap.get(name) || { count: 0, amount: 0 };
    current.count += 1;
    current.amount += record.amount;
    campaignMap.set(name, current);
  }
  const campaigns = [...campaignMap.entries()]
    .map(([name, stats]) => ({ name, ...stats }))
    .sort((a, b) => b.amount - a.amount);

  return {
    records,
    summary: {
      totalAmount: activeRecords.reduce((sum, record) => sum + record.amount, 0),
      donationCount: activeRecords.length,
      donorCount: donorKeys.size,
      recurringRevenue: activeRecords
        .filter((record) => record.type === "Recurring")
        .reduce((sum, record) => sum + record.amount, 0),
      recurringCount: activeRecords.filter((record) => record.type === "Recurring").length,
    },
    typeTotals,
    campaigns,
  };
}

export function makeMonthlyTotals(records: DonationReportRecord[], timeZone: string, locale: string) {
  const now = getYearMonthInTimeZone(new Date(), timeZone);
  const months = Array.from({ length: 6 }, (_, index) => {
    const utcDate = new Date(Date.UTC(now.year, now.month - 1 - (5 - index), 1));
    const year = utcDate.getUTCFullYear();
    const monthNumber = utcDate.getUTCMonth() + 1;
    const title = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" }).format(utcDate);
    const amount = records
      .filter((record) => {
        if (record.status !== "active") return false;
        const parts = getYearMonthInTimeZone(record.createdAt, timeZone);
        return parts.year === year && parts.month === monthNumber;
      })
      .reduce((sum, record) => sum + record.amount, 0);
    return { key: `${year}-${monthNumber}`, label: title, amount };
  });
  return months;
}

export function reportDateRange(url: URL, defaultDays?: number) {
  const parseDate = (value: string | null) => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isNaN(date.getTime()) ? undefined : date;
  };
  let start = parseDate(url.searchParams.get("start"));
  let end = parseDate(url.searchParams.get("end"));
  if (!start && !end && defaultDays) {
    end = new Date();
    start = new Date(end.getTime() - defaultDays * 24 * 60 * 60 * 1000);
  }
  return {
    start,
    endExclusive: end ? new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate() + 1)) : undefined,
    startValue: start?.toISOString().slice(0, 10) || "",
    endValue: end?.toISOString().slice(0, 10) || "",
  };
}
