import fs from "fs";
import puppeteer from "puppeteer-core";
import PDFDocument from "pdfkit";
import {
    ReceiptPDFArgs,
    buildReceiptHtml,
    getEffectiveLogoUrl,
    sanitizeDataImageUrl,
} from "./receipt-shared";

export type { ReceiptPDFArgs };

/**
 * Auto-detects an existing Chrome/Chromium executable on the system.
 * Checks CHROME_EXECUTABLE_PATH first, then scans standard candidate paths
 * across Linux, macOS, and Windows.
 */
export function getChromeExecutablePath(): string | null {
    const configuredPath = process.env.CHROME_EXECUTABLE_PATH?.trim();
    if (configuredPath) {
        if (!fs.existsSync(configuredPath)) {
            console.warn(
                `[ReceiptPDF] CHROME_EXECUTABLE_PATH points to a missing executable (${configuredPath}); ` +
                "falling back to automatic browser detection."
            );
        } else {
            return configuredPath;
        }
    }

    const candidatePaths = [
        "/usr/bin/chromium-browser",
        "/usr/bin/chromium",
        "/usr/bin/google-chrome",
        "/usr/bin/google-chrome-stable",
        "/snap/bin/chromium",
        "/snap/bin/google-chrome",
        "/opt/google/chrome/google-chrome",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    ];

    for (const p of candidatePaths) {
        try {
            if (fs.existsSync(p)) {
                return p;
            }
        } catch {
            // Ignore permissions/access errors
        }
    }

    return null;
}

/**
 * Generates a receipt PDF using Puppeteer (HTML-to-PDF) when a browser is available,
 * falling back to a PDFKit-based generator when Chromium/Chrome is not installed.
 */
export async function generateReceiptPDF(args: ReceiptPDFArgs): Promise<Buffer> {
    const isVoided = args.status === "cancelled" || args.status === "refunded";

    // Resolve effective logo URL (base64 Data URI)
    const logoUrl = getEffectiveLogoUrl(args.logoUrl);
    const pdfArgs = { ...args, logoUrl };

    const { finalHtml, isHtml } = buildReceiptHtml(pdfArgs, isVoided);

    // Try Puppeteer first (best quality)
    const executablePath = getChromeExecutablePath();
    let fallbackReason: string;

    if (executablePath) {
        let browser;
        try {
            browser = await puppeteer.launch({
                executablePath,
                args: [
                    "--disable-gpu",
                    "--disable-dev-shm-usage",
                    "--disable-extensions",
                    "--disable-background-networking",
                ],
            });
            const page = await browser.newPage();
            await page.setJavaScriptEnabled(false);
            await page.setOfflineMode(true);
            await page.setRequestInterception(true);
            page.on("request", (req) => {
                const reqUrl = req.url();
                if (reqUrl === "about:blank" || Boolean(sanitizeDataImageUrl(reqUrl))) {
                    req.continue().catch(() => {});
                } else {
                    req.abort().catch(() => {});
                }
            });
            await page.setContent(finalHtml, { waitUntil: "domcontentloaded" });
            const pdfBuffer = await page.pdf({
                format: "A4",
                printBackground: true,
                preferCSSPageSize: true,
                margin: {
                    top: "20px",
                    bottom: "20px",
                    left: "25px",
                    right: "25px",
                },
            });
            return Buffer.from(pdfBuffer);
        } catch (err: any) {
            fallbackReason = err instanceof Error ? err.message : String(err);
        } finally {
            if (browser) {
                await browser.close().catch(() => {});
            }
        }
    } else {
        fallbackReason = "No Chrome or Chromium executable was found";
    }

    // ── PDFKit fallback ──────────────────────────────────────────────
    console.error(`[ReceiptPDF] Using PDFKit fallback for shop ${args.shopName}: ${fallbackReason}`);
    const hasHtmlFooter = Boolean(args.footerNote && /<[a-z][\s\S]*>/i.test(args.footerNote));
    if (isHtml || hasHtmlFooter) {
        console.error(
            `[ReceiptPDF] Merchant HTML customisation dropped for shop ${args.shopName}: PDFKit fallback does not render HTML`,
        );
    }
    return generateReceiptPDFWithPDFKit(pdfArgs, isVoided);
}

/**
 * PDFKit fallback — generates a structured PDF receipt without needing a browser.
 */
async function generateReceiptPDFWithPDFKit(
    args: ReceiptPDFArgs,
    isVoided: boolean,
): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        try {
            const doc = new PDFDocument({
                size: "A4",
                margins: { top: 50, bottom: 50, left: 50, right: 50 },
            });

            const chunks: Buffer[] = [];
            doc.on("data", (chunk: Buffer) => chunks.push(chunk));
            doc.on("end", () => resolve(Buffer.concat(chunks)));
            doc.on("error", reject);

            const pageWidth = doc.page.width - 100; // 50px margin on each side

            // ── Logo ──
            if (args.logoUrl && args.logoUrl.startsWith("data:image/")) {
                try {
                    const match = args.logoUrl.match(/^data:image\/[a-zA-Z+]+;base64,(.+)$/);
                    if (match) {
                        const imgBuffer = Buffer.from(match[1], "base64");
                        doc.image(imgBuffer, 50, 50, { width: 80 });
                        doc.moveDown(3);
                    }
                } catch {
                    // Skip logo on error
                }
            }

            // ── Header ──
            const titleY = doc.y || 80;
            if (isVoided) {
                doc.fontSize(22).fillColor("#d82c0d").text("VOID — Donation Receipt", 50, titleY, { align: "center", width: pageWidth });
            } else {
                doc.fontSize(22).fillColor("#008060").text("Donation Receipt", 50, titleY, { align: "center", width: pageWidth });
            }
            doc.moveDown(0.5);

            // Receipt number & date
            doc.fontSize(10).fillColor("#666");
            if (args.receiptNumber) {
                doc.text(`Receipt #: ${args.receiptNumber}`, { align: "center", width: pageWidth });
            }
            doc.text(`Date: ${new Intl.DateTimeFormat(args.locale, {
                year: "numeric",
                month: "long",
                day: "numeric",
                timeZone: args.timeZone,
            }).format(new Date(args.createdDate))}`, { align: "center", width: pageWidth });
            doc.moveDown(1.5);

            // ── Divider ──
            doc.strokeColor("#e0e0e0").lineWidth(1)
                .moveTo(50, doc.y).lineTo(50 + pageWidth, doc.y).stroke();
            doc.moveDown(1);

            // ── Details ──
            doc.fontSize(11).fillColor("#333");

            const addField = (label: string, value: string) => {
                if (!value || value === "N/A") return;
                doc.font("Helvetica-Bold").text(`${label}: `, { continued: true });
                doc.font("Helvetica").text(value);
                doc.moveDown(0.3);
            };

            addField("Donor", args.customerName);
            if (args.customerEmail) addField("Email", args.customerEmail);
            addField("Order", args.orderNumber);

            const amount = args.currencyCode
                ? new Intl.NumberFormat(args.locale, {
                    style: "currency",
                    currency: args.currencyCode,
                }).format(Number(args.donationAmount))
                : args.donationAmount;
            addField("Amount", amount);

            addField("Type", args.donationType);
            if (args.frequency && args.frequency !== "One-time") addField("Frequency", args.frequency);
            if (args.campaignName) addField("Campaign", args.campaignName);
            addField("Status", isVoided ? "VOIDED / REFUNDED" : (args.status || "Active"));

            if (args.billingAddress) {
                doc.moveDown(0.5);
                addField("Billing Address", args.billingAddress.replace(/\n/g, ", "));
            }

            if (args.shippingAddress) {
                addField("Shipping Address", args.shippingAddress.replace(/\n/g, ", "));
            }

            // ── Divider ──
            doc.moveDown(1);
            doc.strokeColor("#e0e0e0").lineWidth(1)
                .moveTo(50, doc.y).lineTo(50 + pageWidth, doc.y).stroke();
            doc.moveDown(1);

            // ── Acknowledgement / Footer ──
            const acknowledgementText = isVoided
                ? args.cancelAcknowledgementText
                : args.acknowledgementText;
            if (acknowledgementText && !/<[a-z]/i.test(acknowledgementText)) {
                doc.fontSize(10).fillColor("#555").text(acknowledgementText, { width: pageWidth });
                doc.moveDown(0.5);
            }

            if (args.footerNote && !/<[a-z]/i.test(args.footerNote)) {
                doc.fontSize(9).fillColor("#888").text(args.footerNote, { width: pageWidth });
                doc.moveDown(0.5);
            }

            // ── Shop footer ──
            doc.moveDown(1);
            doc.fontSize(9).fillColor("#aaa").text(
                `Generated by ${args.shopName} • ${new Date().toISOString().split("T")[0]}`,
                { align: "center", width: pageWidth }
            );

            doc.end();
        } catch (err) {
            reject(err);
        }
    });
}
