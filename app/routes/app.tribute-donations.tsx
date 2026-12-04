import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { getShopFormatSettings } from "../utils/shop-format.server";

const TRIBUTE_TYPES = ["In Memory Of", "In Honor Of"] as const;

export const loader = async ({ request }: LoaderFunctionArgs) => {
    const { session, admin } = await authenticate.admin(request);
    const shopFormat = await getShopFormatSettings(admin, request);
    const url = new URL(request.url);
    const selectedType = url.searchParams.get("type") || "all";
    const tributeType = TRIBUTE_TYPES.find((type) => type === selectedType);

    const [donations, roundUpDonations, recurringDonations] = await Promise.all([
        db.donation.findMany({
            where: {
                campaign: { shop: session.shop },
                status: "active",
                tributeType: tributeType ? tributeType : { in: [...TRIBUTE_TYPES] },
            },
            include: { campaign: { select: { name: true } } },
            orderBy: { createdAt: "desc" },
        }),
        db.roundUpDonationLog.findMany({
            where: {
                shop: session.shop,
                status: "active",
                tributeType: tributeType ? tributeType : { in: [...TRIBUTE_TYPES] },
            },
            include: { campaign: { select: { name: true } } },
            orderBy: { createdAt: "desc" },
        }),
        db.recurringDonationLog.findMany({
            where: {
                shop: session.shop,
                status: "active",
                tributeType: tributeType ? tributeType : { in: [...TRIBUTE_TYPES] },
            },
            orderBy: { createdAt: "desc" },
        }),
    ]);

    const entries = [
        ...donations.map((donation) => ({
            id: `campaign-${donation.id}`,
            tributeType: donation.tributeType || "",
            honoreeName: donation.honoreeName || "",
            message: donation.tributeMessage,
            donorName: donation.isAnonymous ? null : donation.donorName,
            isAnonymous: donation.isAnonymous,
            amount: donation.amount,
            currency: donation.currency,
            orderNumber: donation.orderNumber || donation.orderId || "—",
            campaignName: donation.campaign.name,
            createdAt: donation.createdAt,
            source: "Campaign",
        })),
        ...roundUpDonations.map((donation) => ({
            id: `roundup-${donation.id}`,
            tributeType: donation.tributeType || "",
            honoreeName: donation.honoreeName || "",
            message: donation.tributeMessage,
            donorName: donation.isAnonymous ? null : donation.donorName,
            isAnonymous: donation.isAnonymous,
            amount: donation.donationAmount,
            currency: donation.currency,
            orderNumber: donation.orderNumber || donation.orderId,
            campaignName: donation.campaign?.name || "Round-Up",
            createdAt: donation.createdAt,
            source: "Round-Up",
        })),
        ...recurringDonations.map((donation) => ({
            id: `recurring-${donation.id}`,
            tributeType: donation.tributeType || "",
            honoreeName: donation.honoreeName || "",
            message: donation.tributeMessage,
            donorName: donation.isAnonymous ? null : donation.donorName,
            isAnonymous: donation.isAnonymous,
            amount: donation.donationAmount,
            currency: donation.currency,
            orderNumber: donation.orderNumber || donation.orderId,
            campaignName: "Recurring",
            createdAt: donation.createdAt,
            source: "Recurring",
        })),
    ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    const totalsByCurrency = entries.reduce<Record<string, number>>((totals, entry) => {
        totals[entry.currency] = (totals[entry.currency] || 0) + entry.amount;
        return totals;
    }, {});

    return {
        entries,
        selectedType: tributeType || "all",
        donationCount: entries.length,
        totalsByCurrency,
        locale: shopFormat.locale,
        timeZone: shopFormat.timeZone,
    };
};

export default function TributeDonations() {
    const { entries, selectedType, donationCount, totalsByCurrency, locale, timeZone } =
        useLoaderData<typeof loader>();
    const totalDisplay = Object.entries(totalsByCurrency)
        .map(([currency, amount]) =>
            new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount),
        )
        .join(" · ") || "—";
    const dateTimeFormatter = new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeZone,
    });

    return (
        <s-page heading="Tribute Donations">
            <div style={{
                width: "min(1140px, calc(100vw - 32px))",
                maxWidth: "none",
                marginLeft: "50%",
                transform: "translateX(-50%)",
                padding: "24px 28px 44px",
            }}>
                <section
                    style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
                        gap: 18,
                        marginBottom: 24,
                    }}
                >
                    <article style={summaryCardStyle}>
                        <div style={summaryLabelStyle}>Tribute donation total</div>
                        <strong style={summaryValueStyle}>{totalDisplay}</strong>
                    </article>
                    <article style={summaryCardStyle}>
                        <div style={summaryLabelStyle}>Tribute donations</div>
                        <strong style={summaryValueStyle}>{donationCount}</strong>
                    </article>
                </section>

                <form method="get" style={filterPanelStyle}>
                    <div>
                        <label htmlFor="tribute-type-filter" style={{ display: "block", marginBottom: 6, color: "#344054", fontSize: 13, fontWeight: 650 }}>
                            Tribute type
                        </label>
                        <select
                            id="tribute-type-filter"
                            name="type"
                            defaultValue={selectedType}
                            onChange={(event) => event.currentTarget.form?.requestSubmit()}
                            style={selectStyle}
                        >
                            <option value="all">All tribute donations</option>
                            {TRIBUTE_TYPES.map((type) => (
                                <option key={type} value={type}>{type}</option>
                            ))}
                        </select>
                    </div>
                    <span style={filterCountStyle}>{donationCount} {donationCount === 1 ? "donation" : "donations"}</span>
                </form>

                {entries.length === 0 ? (
                    <div style={emptyStyle}>
                        <strong>No tribute donations yet</strong>
                        <p style={{ margin: "8px 0 0", color: "#6d7175" }}>
                            Donations made in someone&apos;s memory or honor will appear here.
                        </p>
                    </div>
                ) : (
                    <div style={{ overflowX: "auto", border: "1px solid #e4e7ec", borderRadius: 12, background: "#fff", boxShadow: "0 1px 3px rgba(16,24,40,.05)" }}>
                        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 900 }}>
                            <thead>
                                <tr>
                                    {["Date", "Tribute", "Honoree", "Message", "Donor", "Campaign / Type", "Order", "Amount"].map((heading) => (
                                        <th key={heading} style={tableHeaderStyle}>{heading}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {entries.map((entry) => (
                                    <tr key={entry.id}>
                                        <td style={tableCellStyle}>{dateTimeFormatter.format(new Date(entry.createdAt))}</td>
                                        <td style={tableCellStyle}>{entry.tributeType}</td>
                                        <td style={tableCellStyle}>{entry.honoreeName}</td>
                                        <td style={{ ...tableCellStyle, maxWidth: 240, whiteSpace: "pre-wrap" }}>{entry.message || "—"}</td>
                                        <td style={tableCellStyle}>{entry.isAnonymous ? "Anonymous" : entry.donorName || "—"}</td>
                                        <td style={tableCellStyle}>{entry.campaignName} · {entry.source}</td>
                                        <td style={tableCellStyle}>{entry.orderNumber}</td>
                                        <td style={tableCellStyle}>
                                            {new Intl.NumberFormat(locale, {
                                                style: "currency",
                                                currency: entry.currency,
                                            }).format(entry.amount)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </s-page>
    );
}

const summaryCardStyle = {
    padding: "22px 24px",
    border: "1px solid #e4e7ec",
    borderRadius: 14,
    background: "linear-gradient(135deg, #ffffff 0%, #f8fcfa 100%)",
    boxShadow: "0 2px 8px rgba(16,24,40,.04)",
};

const summaryLabelStyle = {
    marginBottom: 8,
    color: "#667085",
    fontSize: 13,
    fontWeight: 550,
};

const summaryValueStyle = {
    color: "#08745a",
    fontSize: 28,
    letterSpacing: "-0.03em",
};

const filterPanelStyle = {
    display: "flex",
    alignItems: "end",
    justifyContent: "space-between",
    gap: 16,
    flexWrap: "wrap" as const,
    marginBottom: 18,
    padding: "16px 18px",
    border: "1px solid #e4e7ec",
    borderRadius: 12,
    background: "#fff",
};

const filterCountStyle = {
    padding: "6px 10px",
    borderRadius: 999,
    background: "#ecf8f3",
    color: "#08745a",
    fontSize: 12,
    fontWeight: 650,
};

const selectStyle = {
    minWidth: 260,
    padding: "10px 12px",
    border: "1px solid #cfd4dc",
    borderRadius: 9,
    background: "#fff",
    color: "#202223",
    fontSize: 13,
};

const emptyStyle = {
    padding: 44,
    border: "1px dashed #cfd8d4",
    borderRadius: 14,
    background: "linear-gradient(180deg, #fbfdfc 0%, #fff 100%)",
    textAlign: "center" as const,
};

const tableHeaderStyle = {
    padding: "12px 14px",
    borderBottom: "1px solid #e4e7ec",
    background: "#f8faf9",
    color: "#475467",
    fontSize: 12,
    fontWeight: 650,
    textAlign: "left" as const,
    whiteSpace: "nowrap" as const,
};

const tableCellStyle = {
    padding: "15px 14px",
    borderBottom: "1px solid #f0f2f1",
    color: "#344054",
    fontSize: 13,
    verticalAlign: "top" as const,
};
