import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import type { LoaderFunctionArgs } from "react-router";
import { data, useSubmit, useNavigation, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import type { Chart as ChartInstance } from "chart.js";
import { getYearMonthInTimeZone, getYearRangeInTimeZone } from "../utils/campaign-dates";
import { getShopFormatSettings } from "../utils/shop-format.server";
import { loadDonationReport } from "../utils/donation-report.server";
import { DonationExportButtons } from "../components/DonationExportButtons";
import type { Prisma } from "@prisma/client";

export const loader = async ({ request }: LoaderFunctionArgs) => {
    const { session, admin } = await authenticate.admin(request);
    const shop = session.shop;

    // Fetch all campaigns for this shop, sorted alphabetically
    const campaigns = await prisma.campaign.findMany({
        where: { shop },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
    });

    const shopFormat = await getShopFormatSettings(admin, request);

    // Generate years from 2020 up to the current year in the store timezone.
    const START_YEAR = 2020;
    const currentYear = getYearMonthInTimeZone(new Date(), shopFormat.timeZone).year;
    const years = Array.from(
        { length: currentYear - START_YEAR + 1 },
        (_, i) => (START_YEAR + i).toString()
    );

    const url = new URL(request.url);
    const typeFilter = url.searchParams.get("type") || "all";
    const campaign_name = url.searchParams.get("campaign_name");
    const requestedYear = Number(url.searchParams.get("year"));
    const requestYear = Number.isInteger(requestedYear) && requestedYear >= START_YEAR && requestedYear <= currentYear
        ? requestedYear
        : currentYear;
    const reportRange = getYearRangeInTimeZone(requestYear, shopFormat.timeZone);

    let chartData: { month: string; amount: number }[] = [];

    try {
        const { start: startDate, end: endDate } = getYearRangeInTimeZone(requestYear, shopFormat.timeZone);

        const where: Prisma.DonationWhereInput = {
            createdAt: {
                gte: startDate,
                lt: endDate,
            }
        };

        let allDonations: { amount: number, createdAt: Date }[] = [];

        // Fetch Campaign Donations
        if (typeFilter === "all" || typeFilter === "preset") {
            const campaignWhere: Prisma.DonationWhereInput = { ...where };
            if (campaign_name && campaign_name !== "all") {
                campaignWhere.campaign = { name: campaign_name };
            }
            const presetDonations = await prisma.donation.findMany({
                where: {
                    ...campaignWhere,
                    campaign: { shop },
                    status: "active"
                },
                select: { amount: true, createdAt: true }
            });
            allDonations = [...allDonations, ...presetDonations];
        }

        // Fetch POS Donations
        if (typeFilter === "all" || typeFilter === "pos") {
            const rawLogs = await prisma.posDonationLog.findMany({
                where: {
                    shop,
                    status: "active"
                }
            });

            const filteredPos = rawLogs.filter((log) => {
                const dDate = log.createdAt;
                return dDate >= startDate && dDate < endDate;
            });

            allDonations = [...allDonations, ...filteredPos.map((donation) => ({ amount: donation.donationAmount, createdAt: donation.createdAt }))];
        }

        // Fetch Round-Up Donations
        if (typeFilter === "all" || typeFilter === "roundup") {
            const rawRoundup = await prisma.roundUpDonationLog.findMany({
                where: {
                    shop,
                    status: "active"
                }
            });

            const filteredRoundup = rawRoundup.filter((log) => {
                const dDate = log.createdAt;
                return dDate >= startDate && dDate < endDate;
            });

            allDonations = [...allDonations, ...filteredRoundup.map((donation) => ({ amount: donation.donationAmount, createdAt: donation.createdAt }))];
        }

        // Fetch Recurring Donations
        if (typeFilter === "all" || typeFilter === "recurring") {
            const rawRecurring = await prisma.recurringDonationLog.findMany({
                where: {
                    shop,
                    status: "active",
                    frequency: { in: ["monthly", "weekly"] }
                }
            });
            const filteredRecurring = rawRecurring.filter((log) => {
                const dDate = log.createdAt;
                return dDate >= startDate && dDate < endDate;
            });
            allDonations = [...allDonations, ...filteredRecurring.map((donation) => ({ amount: donation.donationAmount, createdAt: donation.createdAt }))];
        }

        const months = Array.from({ length: 12 }, (_, index) =>
            new Intl.DateTimeFormat(shopFormat.locale, {
                month: "long",
                timeZone: "UTC",
            }).format(new Date(Date.UTC(2020, index, 1))),
        );
        chartData = months.map((month, index) => {
            const monthDonations = allDonations.filter(
                (donation) => {
                    const donationMonth = getYearMonthInTimeZone(donation.createdAt, shopFormat.timeZone);
                    return donationMonth.year === requestYear && donationMonth.month === index + 1;
                }
            );
            const totalAmount = monthDonations.reduce((sum, donation) => sum + donation.amount, 0);
            return { month, amount: totalAmount };
        });
    } catch (error) {
        console.error("Error fetching donation filter metrics:", error);
    }

    const report = await loadDonationReport(shop, {
        start: reportRange.start,
        endExclusive: reportRange.end,
    });

    return data({
        campaigns,
        years,
        chartData,
        report,
        query: { campaign_name, requestYear: requestYear.toString(), typeFilter },
        currency: shopFormat.currency,
        locale: shopFormat.locale,
        timeZone: shopFormat.timeZone,
    });
};

export default function TrackDonationPage() {
    const { campaigns: trackCampaigns, years, chartData, report, query, currency, locale, timeZone } = useLoaderData<typeof loader>();

    const moneyFormatter = useMemo(() => new Intl.NumberFormat(locale, {
        style: 'currency',
        currency,
    }), [locale, currency]);
    const submit = useSubmit();
    const navigation = useNavigation();

    const [selectedType, setSelectedType] = useState(query.typeFilter || "all");
    const [selectedDonationName, setSelectedDonationName] = useState(query.campaign_name || "all");
    const [selectedYear, setSelectedYear] = useState(query.requestYear || "all");
    const chartInstance = useRef<ChartInstance | null>(null);

    const isLoading = navigation.state === "loading" || navigation.state === "submitting";

    // Draw / redraw the Chart.js chart whenever chartData changes
    useEffect(() => {
        let cancelled = false;
        void import("chart.js").then(({ Chart, registerables }) => {
            if (cancelled) return;
            Chart.register(...registerables);
        const canvas = document.getElementById(
            "donation-chart",
        ) as HTMLCanvasElement | null;

        if (canvas && chartData.length > 0) {
            if (chartInstance.current) {
                chartInstance.current.destroy();
            }

            const ctx = canvas.getContext("2d");
            if (ctx) {
                chartInstance.current = new Chart(ctx, {
                    type: "line",
                    data: {
                        labels: chartData.map((d) => d.month),
                        datasets: [
                            {
                                label: `Donation Amount (${currency})`,
                                data: chartData.map((d) => d.amount),
                                borderColor: "#6C4A79",
                                backgroundColor: "rgba(108, 74, 121, 0.1)",
                                borderWidth: 2,
                                fill: true,
                                tension: 0.3,
                                pointBackgroundColor: "#6C4A79",
                                pointBorderColor: "#ffffff",
                                pointBorderWidth: 2,
                                pointRadius: 5,
                                pointHoverRadius: 7,
                            },
                        ],
                    },
                    options: {
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: {
                            legend: {
                                display: true,
                                position: "top",
                                labels: { usePointStyle: true, padding: 20 },
                            },
                            tooltip: {
                                backgroundColor: "#202223",
                                titleColor: "#ffffff",
                                bodyColor: "#ffffff",
                                padding: 12,
                                cornerRadius: 8,
                                displayColors: false,
                                callbacks: {
                                    label: (context) => moneyFormatter.format(context.parsed.y ?? 0),
                                },
                            },
                        },
                        scales: {
                            x: {
                                grid: { display: false },
                                ticks: { color: "#6d7175" },
                            },
                            y: {
                                beginAtZero: true,
                                grid: { color: "#e3e3e3" },
                                ticks: {
                                    color: "#6d7175",
                                    callback: (value) => moneyFormatter.format(Number(value)),
                                },
                            },
                        },
                        interaction: { intersect: false, mode: "index" },
                    },
                });
            }
        }
        });

        return () => {
            cancelled = true;
            if (chartInstance.current) {
                chartInstance.current.destroy();
            }
        };
    }, [chartData, currency, moneyFormatter]);

    const handleTrack = useCallback(() => {
        const formData = new FormData();
        formData.append("type", selectedType);
        formData.append("campaign_name", selectedDonationName);
        formData.append("year", selectedYear);
        submit(formData, { method: "get" });
    }, [selectedType, selectedDonationName, selectedYear, submit]);

    return (
        <s-page heading="Track Donation">
            <s-block-stack gap="base">
                <div style={{ background: "white", padding: "20px", borderRadius: "12px", border: "1px solid #e1e3e5", marginBottom: "20px" }}>
                    <div data-guide="track-filters" style={{ display: "flex", gap: "16px", alignItems: "flex-end", flexWrap: "wrap" }}>
                        <div style={{ flex: 1, minWidth: "200px" }}>
                            <label htmlFor="donation-type-filter" style={{ display: "block", fontSize: "14px", fontWeight: "600", marginBottom: "8px" }}>Donation Type</label>
                            <select
                                id="donation-type-filter"
                                value={selectedType}
                                onChange={(e) => setSelectedType(e.target.value)}
                                style={{ width: "100%", padding: "8px", borderRadius: "8px", border: "1px solid #e1e3e5" }}
                            >
                                <option value="all">All Donations</option>
                                <option value="preset">Preset Donation</option>
                                <option value="recurring">Recurring (Subscriptions)</option>
                                <option value="roundup">Round Up</option>
                                <option value="pos">POS</option>
                            </select>
                        </div>

                        {selectedType === "preset" && (
                            <div style={{ flex: 1, minWidth: "200px" }}>
                                <label htmlFor="campaign-name-filter" style={{ display: "block", fontSize: "14px", fontWeight: "600", marginBottom: "8px" }}>Campaign Name</label>
                                <select
                                    id="campaign-name-filter"
                                    value={selectedDonationName}
                                    onChange={(e) => setSelectedDonationName(e.target.value)}
                                    style={{ width: "100%", padding: "8px", borderRadius: "8px", border: "1px solid #e1e3e5" }}
                                >
                                    <option value="all">All Campaigns</option>
                                    {trackCampaigns.map((campaign) => <option key={campaign.id} value={campaign.name}>{campaign.name}</option>)}
                                </select>
                            </div>
                        )}

                        <div style={{ flex: 1, minWidth: "200px" }}>
                            <label htmlFor="donation-year-filter" style={{ display: "block", fontSize: "14px", fontWeight: "600", marginBottom: "8px" }}>Year</label>
                            <select
                                id="donation-year-filter"
                                value={selectedYear}
                                onChange={(e) => setSelectedYear(e.target.value)}
                                style={{ width: "100%", padding: "8px", borderRadius: "8px", border: "1px solid #e1e3e5" }}
                            >
                                {years.map(y => <option key={y} value={y}>{y}</option>)}
                            </select>
                        </div>

                        <button
                            onClick={handleTrack}
                            disabled={isLoading}
                            style={{
                                background: "#6C4A79",
                                color: "white",
                                border: "none",
                                padding: "10px 24px",
                                borderRadius: "8px",
                                fontWeight: "600",
                                cursor: isLoading ? "not-allowed" : "pointer",
                                opacity: isLoading ? 0.7 : 1,
                                height: "40px"
                            }}
                        >
                            {isLoading ? "Loading..." : "Track"}
                        </button>
                    </div>
                    <div data-guide="track-export" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginTop: 18, paddingTop: 16, borderTop: "1px solid #eee" }}>
                        <div>
                            <strong style={{ display: "block", fontSize: 14 }}>Export this report</strong>
                            <span style={{ color: "#6d7175", fontSize: 12 }}>Includes the selected year and donation filters.</span>
                        </div>
                        <DonationExportButtons
                            start={`${query.requestYear}-01-01`}
                            end={`${query.requestYear}-12-31`}
                            type={query.typeFilter}
                            campaignName={query.campaign_name || "all"}
                        />
                    </div>
                </div>

                <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, marginBottom: 20 }}>
                    {[
                        { label: "Total donations", value: moneyFormatter.format(report.summary.totalAmount), detail: `${report.summary.donationCount} active donation records` },
                        { label: "Recurring revenue", value: moneyFormatter.format(report.summary.recurringRevenue), detail: `${report.summary.recurringCount} recurring records` },
                    ].map((card) => <article key={card.label} style={{ background: "white", border: "1px solid #e1e3e5", borderRadius: 10, padding: "16px 18px" }}>
                        <span style={{ display: "block", color: "#6d7175", fontSize: 12 }}>{card.label}</span>
                        <strong style={{ display: "block", marginTop: 7, fontSize: 22, color: "#202223" }}>{card.value}</strong>
                        <small style={{ display: "block", marginTop: 5, color: "#6d7175" }}>{card.detail}</small>
                    </article>)}
                </section>

                <div style={{ background: "white", padding: "20px", borderRadius: "12px", border: "1px solid #e1e3e5", height: "400px" }}>
                    <canvas id="donation-chart"></canvas>
                </div>

                <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 16, marginTop: 20 }}>
                    <article style={{ background: "white", padding: 20, borderRadius: 12, border: "1px solid #e1e3e5" }}>
                        <h2 style={{ margin: "0 0 6px", fontSize: 17 }}>Donations by type</h2>
                        <p style={{ margin: 0, color: "#6d7175", fontSize: 12 }}>Share of annual donation revenue by amount.</p>
                        <div style={{ display: "grid", gap: 16, marginTop: 20 }}>
                            {report.typeTotals.map((row, index) => {
                                const percent = report.summary.totalAmount > 0
                                    ? Math.min(100, Math.max(0, row.amount / report.summary.totalAmount * 100))
                                    : 0;
                                return <div key={row.type}>
                                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13, marginBottom: 6 }}><span>{row.type}</span><strong>{moneyFormatter.format(row.amount)}</strong></div>
                                    <div style={{ height: 8, background: "#f0eff1", borderRadius: 99, overflow: "hidden" }}><span style={{ display: "block", height: "100%", width: `${percent}%`, minWidth: percent > 0 ? 1 : 0, background: ["#4388f5", "#1c9b50", "#db7909", "#8b5cf6"][index] }} /></div>
                                    <small style={{ color: "#6d7175", fontSize: 11 }}>{percent.toFixed(2)}% · {row.count} donations</small>
                                </div>;
                            })}
                        </div>
                    </article>

                    <article style={{ background: "white", padding: 20, borderRadius: 12, border: "1px solid #e1e3e5" }}>
                        <h2 style={{ margin: "0 0 6px", fontSize: 17 }}>Campaign performance</h2>
                        <p style={{ margin: 0, color: "#6d7175", fontSize: 12 }}>Campaign donations and targeted round-ups.</p>
                        {report.campaigns.length ? <div style={{ display: "grid", gap: 0, marginTop: 12 }}>
                            {report.campaigns.slice(0, 8).map((campaign) => <div key={campaign.name} style={{ display: "flex", justifyContent: "space-between", gap: 14, padding: "11px 0", borderBottom: "1px solid #f0eff1", fontSize: 13 }}>
                                <span>{campaign.name}<small style={{ display: "block", color: "#6d7175", marginTop: 3 }}>{campaign.count} donations</small></span>
                                <strong style={{ whiteSpace: "nowrap" }}>{moneyFormatter.format(campaign.amount)}</strong>
                            </div>)}
                        </div> : <p style={{ color: "#6d7175", fontSize: 13, marginTop: 18 }}>No campaign donations for this year.</p>}
                    </article>
                </section>

                <section style={{ marginTop: 20, background: "white", padding: 20, borderRadius: 12, border: "1px solid #e1e3e5" }}>
                    <h2 style={{ margin: "0 0 6px", fontSize: 17 }}>Recent donation records</h2>
                    <p style={{ margin: 0, color: "#6d7175", fontSize: 12 }}>Showing the latest records for {query.requestYear}.</p>
                    <div style={{ overflowX: "auto", marginTop: 14 }}><table style={{ width: "100%", borderCollapse: "collapse", minWidth: 620, fontSize: 12 }}>
                        <thead><tr>{["Date", "Order", "Type", "Campaign", "Amount", "Status"].map((heading) => <th key={heading} style={{ padding: "10px 8px", textAlign: "left", color: "#6d7175", borderBottom: "1px solid #e1e3e5" }}>{heading}</th>)}</tr></thead>
                        <tbody>{report.records.slice(0, 10).map((record) => <tr key={`${record.type}-${record.id}`}>
                            <td style={{ padding: "10px 8px", borderBottom: "1px solid #f0eff1" }}>{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone }).format(record.createdAt)}</td>
                            <td style={{ padding: "10px 8px", borderBottom: "1px solid #f0eff1" }}>{record.orderNumber || "—"}</td>
                            <td style={{ padding: "10px 8px", borderBottom: "1px solid #f0eff1" }}>{record.type}{record.frequency !== "One-time" ? ` · ${record.frequency}` : ""}</td>
                            <td style={{ padding: "10px 8px", borderBottom: "1px solid #f0eff1" }}>{record.campaign}</td>
                            <td style={{ padding: "10px 8px", borderBottom: "1px solid #f0eff1", whiteSpace: "nowrap" }}>{moneyFormatter.format(record.amount)}</td>
                            <td style={{ padding: "10px 8px", borderBottom: "1px solid #f0eff1", textTransform: "capitalize" }}>{record.status}</td>
                        </tr>)}</tbody>
                    </table></div>
                </section>
            </s-block-stack>
        </s-page>
    );
}
