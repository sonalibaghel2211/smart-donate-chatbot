import type { LoaderFunctionArgs } from "react-router";
import PDFDocument from "pdfkit";
import { authenticate } from "../shopify.server";
import { loadDonationReport, reportDateRange } from "../utils/donation-report.server";
import { getShopFormatSettings } from "../utils/shop-format.server";

function csvCell(value: string | number | Date) {
  let text = value instanceof Date ? value.toISOString() : String(value ?? "");
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function createPdf(args: {
  records: Awaited<ReturnType<typeof loadDonationReport>>["records"];
  totalAmount: number;
  currency: string;
  locale: string;
  timeZone: string;
  rangeLabel: string;
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 36, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const pageWidth = doc.page.width - 72;
    const money = new Intl.NumberFormat(args.locale, { style: "currency", currency: args.currency });
    doc.fontSize(20).fillColor("#202223").font("Helvetica-Bold").text("Donation Report");
    doc.moveDown(0.25).fontSize(10).fillColor("#6d7175").font("Helvetica");
    doc.text(`Period: ${args.rangeLabel}`);
    doc.text(`Records: ${args.records.length}     Active donation total: ${money.format(args.totalAmount)}`);
    doc.moveDown(1);

    const columns = [
      { label: "Date", width: 74 },
      { label: "Order", width: 66 },
      { label: "Type", width: 62 },
      { label: "Campaign", width: 145 },
      { label: "Donor", width: 105 },
      { label: "Amount", width: 80 },
      { label: "Status", width: 58 },
    ];
    const tableWidth = columns.reduce((sum, column) => sum + column.width, 0);
    const scale = pageWidth / tableWidth;
    const widths = columns.map((column) => column.width * scale);
    const rowHeight = 24;
    const drawHeader = () => {
      const y = doc.y;
      doc.rect(36, y, pageWidth, rowHeight).fill("#f2eef5");
      let x = 40;
      columns.forEach((column, index) => {
        doc.font("Helvetica-Bold").fontSize(8).fillColor("#3b3340")
          .text(column.label, x, y + 7, { width: widths[index] - 7, lineBreak: false });
        x += widths[index];
      });
      doc.y = y + rowHeight;
    };
    drawHeader();
    for (const record of args.records) {
      if (doc.y + rowHeight > doc.page.height - 36) {
        doc.addPage({ size: "A4", layout: "landscape", margin: 36 });
        drawHeader();
      }
      const date = new Intl.DateTimeFormat(args.locale, { dateStyle: "medium", timeZone: args.timeZone }).format(record.createdAt);
      const values = [date, record.orderNumber, record.type, record.campaign, record.donor, money.format(record.amount), record.status];
      const y = doc.y;
      if (Math.floor(y / rowHeight) % 2 === 0) doc.rect(36, y, pageWidth, rowHeight).fill("#faf9fb");
      let x = 40;
      values.forEach((value, index) => {
        doc.font("Helvetica").fontSize(7.5).fillColor("#202223")
          .text(String(value || "—").replace(/[\r\n]+/g, " "), x, y + 7, { width: widths[index] - 7, height: 11, ellipsis: true, lineBreak: false });
        x += widths[index];
      });
      doc.y = y + rowHeight;
      doc.strokeColor("#e8e5e9").lineWidth(0.4).moveTo(36, doc.y).lineTo(36 + pageWidth, doc.y).stroke();
    }
    doc.end();
  });
}

export async function loader({ request }: LoaderFunctionArgs) {
  const { session, admin } = await authenticate.admin(request);
  const url = new URL(request.url);
  const format = url.searchParams.get("format");
  if (format !== "csv" && format !== "pdf") {
    return Response.json({ error: "Choose csv or pdf format." }, { status: 400 });
  }

  const range = reportDateRange(url);
  const [loadedReport, shopFormat] = await Promise.all([
    loadDonationReport(session.shop, range),
    getShopFormatSettings(admin, request),
  ]);
  const typeFilter = url.searchParams.get("type") || "all";
  const campaignName = url.searchParams.get("campaign_name");
  const report = {
    ...loadedReport,
    records: loadedReport.records.filter((record) => {
      const typeMatches = typeFilter === "all"
        || (typeFilter === "preset" && record.type === "Campaign")
        || (typeFilter === "recurring" && record.type === "Recurring")
        || (typeFilter === "roundup" && record.type === "Round-Up")
        || (typeFilter === "pos" && record.type === "POS");
      const campaignMatches = !campaignName || campaignName === "all"
        || (record.type === "Campaign" && record.campaign === campaignName);
      return typeMatches && campaignMatches;
    }),
  };
  const dateLabel = range.startValue || range.endValue
    ? `${range.startValue || "Beginning"} to ${range.endValue || "Today"}`
    : "All dates";
  const filename = `donation-report-${new Date().toISOString().slice(0, 10)}`;

  if (format === "csv") {
    const header = ["Date", "Order", "Type", "Campaign", "Donor", "Email", "Amount", "Currency", "Frequency", "Status"];
    const rows = report.records.map((record) => [
      record.createdAt,
      record.orderNumber,
      record.type,
      record.campaign,
      record.donor,
      record.email,
      record.amount.toFixed(2),
      record.currency,
      record.frequency,
      record.status,
    ]);
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
    return new Response(`\uFEFF${csv}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const activeTotal = report.records
    .filter((record) => record.status === "active")
    .reduce((sum, record) => sum + record.amount, 0);
  const pdf = await createPdf({
    records: report.records,
    totalAmount: activeTotal,
    currency: shopFormat.currency,
    locale: shopFormat.locale,
    timeZone: shopFormat.timeZone,
    rangeLabel: dateLabel,
  });
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
