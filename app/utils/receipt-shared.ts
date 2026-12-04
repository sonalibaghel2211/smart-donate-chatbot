export interface ReceiptPDFArgs {
    shopName: string;
    customerName: string;
    customerEmail: string;
    orderNumber: string;
    donationAmount: string;
    donationType: string;
    frequency?: string;
    campaignName?: string;
    createdDate: Date;
    shippingAddress?: string;
    billingAddress?: string;
    currencyCode?: string;
    currencySymbol?: string;
    locale?: string;
    timeZone?: string;
    status?: string;
    receiptNumber?: string;
    cancellationDate?: Date;
    originalReceiptNumber?: string;
    logoUrl?: string;
    acknowledgementText?: string;
    footerNote?: string;
    cancelAcknowledgementText?: string;
}

export const DEFAULT_DONATION_LETTER_BODY = `Thank you for your generous donation. Your support makes a real difference in helping us achieve our mission and serve our community.`;

export const DEFAULT_CANCEL_LETTER_BODY = `This document confirms that your recurring donation subscription has been cancelled. No further recurring charges will be made.`;

export const DEFAULT_DONATION_RECEIPT_TEMPLATE = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; color: #202223; margin: 0; padding: 20px; font-size: 14px; line-height: 1.5; }
    .header { border-bottom: 2px solid #6C4A79; padding-bottom: 15px; margin-bottom: 20px; }
    .logo { max-height: 60px; margin-bottom: 10px; }
    .title { font-size: 24px; font-weight: bold; color: #6C4A79; margin: 0; }
    .shop-name { font-size: 16px; color: #6D7175; margin-top: 4px; }
    .section-title { font-size: 14px; font-weight: bold; color: #6C4A79; border-bottom: 1px solid #E0E0E0; padding-bottom: 6px; margin-top: 20px; margin-bottom: 12px; }
    .row { display: flex; justify-content: space-between; margin-bottom: 6px; }
    .label { color: #6D7175; font-weight: bold; }
    .amount-box { background: #F8F0FC; border-left: 4px solid #6C4A79; padding: 15px; margin: 20px 0; border-radius: 4px; }
    .amount-label { font-size: 12px; color: #6D7175; text-transform: uppercase; font-weight: bold; }
    .amount-value { font-size: 26px; font-weight: bold; color: #6C4A79; margin-top: 4px; }
    .footer { border-top: 1px solid #E0E0E0; padding-top: 15px; margin-top: 30px; font-size: 11px; color: #6D7175; text-align: center; }
  </style>
</head>
<body>
  <div class="header">
    {{logo_img}}
    <h1 class="title">DONATION RECEIPT</h1>
    <div class="shop-name">{{shop_name}}</div>
  </div>

  <div class="section-title">DONOR INFORMATION</div>
  <div class="row"><span class="label">Name:</span> <span>{{customer_name}}</span></div>
  <div class="row"><span class="label">Email:</span> <span>{{customer_email}}</span></div>

  <div class="section-title">DONATION DETAILS</div>
  <div class="row"><span class="label">Receipt Number:</span> <span>{{receipt_number}}</span></div>
  <div class="row"><span class="label">Order Number:</span> <span>{{order_number}}</span></div>
  <div class="row"><span class="label">Date:</span> <span>{{date}}</span></div>
  <div class="row"><span class="label">Donation Type:</span> <span>{{donation_type}}</span></div>
  <div class="row"><span class="label">Campaign:</span> <span>{{campaign_name}}</span></div>

  <div class="amount-box">
    <div class="amount-label">Donation Amount</div>
    <div class="amount-value">{{donation_amount}}</div>
  </div>

  <p>{{acknowledgement_text}}</p>

  <div class="footer">
    {{footer_note}}
  </div>
</body>
</html>`;

export const DEFAULT_CANCEL_RECEIPT_TEMPLATE = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; color: #202223; margin: 0; padding: 20px; font-size: 14px; line-height: 1.5; }
    .header { border-bottom: 2px solid #D9381E; padding-bottom: 15px; margin-bottom: 20px; }
    .logo { max-height: 60px; margin-bottom: 10px; }
    .title { font-size: 24px; font-weight: bold; color: #D9381E; margin: 0; }
    .shop-name { font-size: 16px; color: #6D7175; margin-top: 4px; }
    .section-title { font-size: 14px; font-weight: bold; color: #D9381E; border-bottom: 1px solid #E0E0E0; padding-bottom: 6px; margin-top: 20px; margin-bottom: 12px; }
    .row { display: flex; justify-content: space-between; margin-bottom: 6px; }
    .label { color: #6D7175; font-weight: bold; }
    .footer { border-top: 1px solid #E0E0E0; padding-top: 15px; margin-top: 30px; font-size: 11px; color: #6D7175; text-align: center; }
  </style>
</head>
<body>
  <div class="header">
    {{logo_img}}
    <h1 class="title">SUBSCRIPTION CANCELLATION RECEIPT</h1>
    <div class="shop-name">{{shop_name}}</div>
  </div>

  <div class="section-title">DONOR INFORMATION</div>
  <div class="row"><span class="label">Name:</span> <span>{{customer_name}}</span></div>
  <div class="row"><span class="label">Email:</span> <span>{{customer_email}}</span></div>

  <div class="section-title">CANCELLATION DETAILS</div>
  <div class="row"><span class="label">Receipt Number:</span> <span>{{receipt_number}}</span></div>
  <div class="row"><span class="label">Original Receipt:</span> <span>{{original_receipt_number}}</span></div>
  <div class="row"><span class="label">Cancellation Date:</span> <span>{{cancellation_date}}</span></div>

  <p>{{acknowledgement_text}}</p>

  <div class="footer">
    {{footer_note}}
  </div>
</body>
</html>`;

export function escapeReceiptHtml(value: string): string {
    const entities: Record<string, string> = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
        "`": "&#96;",
    };
    return value.replace(/[&<>"'`]/g, (char) => entities[char] || char);
}

const DATA_IMAGE_URI_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/i;

export function sanitizeDataImageUrl(url?: string | null): string {
    if (!url) return "";
    const trimmed = url.trim();
    return DATA_IMAGE_URI_RE.test(trimmed) ? trimmed : "";
}

const BLOCKED_SUBTREE_TAGS = new Set([
    "script", "iframe", "frame", "frameset", "object", "embed", "applet",
    "noscript", "template", "svg", "math", "form", "textarea", "select",
    "option", "video", "audio", "canvas", "portal",
]);

const DROPPED_VOID_TAGS = new Set(["base", "link", "input", "button", "source", "track"]);

const ALLOWED_HTML_TAGS = new Set([
    "html", "head", "meta", "style", "body", "div", "span", "p", "br", "hr",
    "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i", "u", "s",
    "small", "sub", "sup", "blockquote", "pre", "code", "ul", "ol", "li",
    "table", "caption", "thead", "tbody", "tfoot", "tr", "th", "td", "a", "img",
]);

const GLOBAL_ALLOWED_ATTRS = new Set(["class", "id", "style", "dir", "lang", "title", "align", "valign"]);
const TABLE_ALLOWED_ATTRS = new Set(["border", "cellpadding", "cellspacing", "width", "height", "colspan", "rowspan", "scope"]);
const IMG_ALLOWED_ATTRS = new Set(["src", "alt", "width", "height"]);
const A_ALLOWED_ATTRS = new Set(["href", "target", "rel"]);
const VOID_ALLOWED_TAGS = new Set(["meta", "br", "hr", "img"]);

function sanitizeCssText(css: string): string {
    return css
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/[<>]/g, "")
        .replace(/@import\b[^;\n]*;?/gi, "")
        .replace(/expression\s*\([^)]*\)/gi, "")
        .replace(/-moz-binding\s*:[^;\n]*;?/gi, "")
        .replace(/behavior\s*:[^;\n]*;?/gi, "")
        .replace(/(?:javascript|vbscript)\s*:/gi, "")
        .replace(/url\s*\([^)]*\)/gi, "none");
}

function sanitizeSafeLinkUrl(url: string): string {
    let cleaned = "";
    for (let k = 0; k < url.length; k++) {
        if (url.charCodeAt(k) > 0x20) cleaned += url[k];
    }
    if (/^(?:https?:\/\/|mailto:)/i.test(cleaned)) {
        return url.trim();
    }
    return "";
}

function parseTagAttributes(rawAttrs: string): Array<{ name: string; value: string }> {
    const attrs: Array<{ name: string; value: string }> = [];
    let i = 0;
    const len = rawAttrs.length;
    while (i < len) {
        while (i < len && /[\s/]/.test(rawAttrs[i])) i++;
        if (i >= len) break;
        const nameStart = i;
        while (i < len && !/[\s=/>]/.test(rawAttrs[i])) i++;
        const name = rawAttrs.slice(nameStart, i).toLowerCase();
        while (i < len && /\s/.test(rawAttrs[i])) i++;
        let value = "";
        if (rawAttrs[i] === "=") {
            i++;
            while (i < len && /\s/.test(rawAttrs[i])) i++;
            const quote = rawAttrs[i];
            if (quote === '"' || quote === "'") {
                i++;
                const valStart = i;
                while (i < len && rawAttrs[i] !== quote) i++;
                value = rawAttrs.slice(valStart, i);
                if (rawAttrs[i] === quote) i++;
            } else {
                const valStart = i;
                while (i < len && !/[\s>]/.test(rawAttrs[i])) i++;
                value = rawAttrs.slice(valStart, i);
            }
        }
        if (name) attrs.push({ name, value });
    }
    return attrs;
}

function findTagEnd(html: string, start: number): number {
    let quote: string | null = null;
    for (let i = start; i < html.length; i++) {
        const ch = html[i];
        if (quote) {
            if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (ch === ">") {
            return i;
        }
    }
    return -1;
}

export function sanitizeReceiptHtml(html: string): string {
    if (!html) return "";
    let out = "";
    let i = 0;
    let skipTag: string | null = null;
    let skipDepth = 0;

    while (i < html.length) {
        const lt = html.indexOf("<", i);
        if (lt === -1) {
            if (!skipTag) out += html.slice(i);
            break;
        }
        if (!skipTag && lt > i) {
            out += html.slice(i, lt);
        }

        if (html.startsWith("<!--", lt)) {
            const commentEnd = html.indexOf("-->", lt + 4);
            i = commentEnd === -1 ? html.length : commentEnd + 3;
            continue;
        }

        const gt = findTagEnd(html, lt + 1);
        if (gt === -1) {
            if (!skipTag) out += "&lt;" + html.slice(lt + 1);
            break;
        }

        const rawTag = html.slice(lt + 1, gt).trim();
        i = gt + 1;

        if (!rawTag) continue;
        if (rawTag.startsWith("!") || rawTag.startsWith("?")) {
            if (!skipTag && /^!doctype\s+html$/i.test(rawTag)) {
                out += "<!DOCTYPE html>";
            }
            continue;
        }

        const isClosing = rawTag.startsWith("/");
        const body = isClosing ? rawTag.slice(1).trim() : rawTag;
        const nameMatch = body.match(/^([a-zA-Z0-9:-]+)([\s\S]*)$/);
        if (!nameMatch) continue;
        const tagName = nameMatch[1].toLowerCase();
        const attrSegment = nameMatch[2];
        const isSelfClosing = !isClosing && /\/\s*$/.test(attrSegment);

        if (skipTag) {
            if (tagName === skipTag) {
                if (isClosing) {
                    skipDepth--;
                    if (skipDepth <= 0) {
                        skipTag = null;
                        skipDepth = 0;
                    }
                } else if (!isSelfClosing) {
                    skipDepth++;
                }
            }
            continue;
        }

        if (!isClosing && BLOCKED_SUBTREE_TAGS.has(tagName)) {
            if (!isSelfClosing) {
                skipTag = tagName;
                skipDepth = 1;
            }
            continue;
        }

        if (DROPPED_VOID_TAGS.has(tagName) || !ALLOWED_HTML_TAGS.has(tagName)) {
            continue;
        }

        if (tagName === "style") {
            if (isClosing || isSelfClosing) continue;
            const closeMatch = html.slice(i).match(/<\/style\b[^>]*>/i);
            if (!closeMatch || closeMatch.index === undefined) continue;
            const cssRaw = html.slice(i, i + closeMatch.index);
            i += closeMatch.index + closeMatch[0].length;
            out += `<style>${sanitizeCssText(cssRaw)}</style>`;
            continue;
        }

        if (isClosing) {
            if (!VOID_ALLOWED_TAGS.has(tagName)) {
                out += `</${tagName}>`;
            }
            continue;
        }

        const parsedAttrs = parseTagAttributes(attrSegment);
        if (tagName === "meta") {
            const charsetAttr = parsedAttrs.find((a) => a.name === "charset");
            if (charsetAttr && /^[a-z0-9-]+$/i.test(charsetAttr.value.trim())) {
                out += `<meta charset="${escapeReceiptHtml(charsetAttr.value.trim())}">`;
            }
            continue;
        }

        const safeAttrs: string[] = [];
        let hasValidImgSrc = false;
        let hasBlankTarget = false;

        for (const { name, value } of parsedAttrs) {
            if (name.startsWith("on")) continue;
            const isAllowed =
                GLOBAL_ALLOWED_ATTRS.has(name) ||
                ((tagName === "table" || tagName === "thead" || tagName === "tbody" || tagName === "tfoot" || tagName === "tr" || tagName === "td" || tagName === "th") && TABLE_ALLOWED_ATTRS.has(name)) ||
                (tagName === "img" && IMG_ALLOWED_ATTRS.has(name)) ||
                (tagName === "a" && A_ALLOWED_ATTRS.has(name));
            if (!isAllowed) continue;

            if (name === "style") {
                const safeCss = sanitizeCssText(value);
                if (safeCss.trim()) safeAttrs.push(`style="${escapeReceiptHtml(safeCss)}"`);
                continue;
            }
            if (tagName === "img" && name === "src") {
                const safeSrc = sanitizeDataImageUrl(value);
                if (!safeSrc) continue;
                hasValidImgSrc = true;
                safeAttrs.push(`src="${escapeReceiptHtml(safeSrc)}"`);
                continue;
            }
            if (tagName === "a" && name === "href") {
                const safeHref = sanitizeSafeLinkUrl(value);
                if (!safeHref) continue;
                safeAttrs.push(`href="${escapeReceiptHtml(safeHref)}"`);
                continue;
            }
            if (tagName === "a" && name === "target") {
                if (value === "_blank" || value === "_self") {
                    if (value === "_blank") hasBlankTarget = true;
                    safeAttrs.push(`target="${value}"`);
                }
                continue;
            }
            if (tagName === "a" && name === "rel") {
                continue;
            }
            safeAttrs.push(`${name}="${escapeReceiptHtml(value)}"`);
        }

        if (tagName === "img" && !hasValidImgSrc) {
            continue;
        }
        if (tagName === "a" && hasBlankTarget) {
            safeAttrs.push(`rel="noopener noreferrer"`);
        }

        const attrStr = safeAttrs.length ? ` ${safeAttrs.join(" ")}` : "";
        out += isSelfClosing && VOID_ALLOWED_TAGS.has(tagName)
            ? `<${tagName}${attrStr} />`
            : `<${tagName}${attrStr}>`;
    }

    return out;
}

export function getEffectiveLogoUrl(logoUrl?: string): string {
    // Dynamically import to avoid circular dependency issues in shared module.
    // This is only called server-side (PDF generation / previews).
    try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { resolveLogoForPdf } = require("./logo-resolver.server");
        return sanitizeDataImageUrl(resolveLogoForPdf(logoUrl));
    } catch {
        // Fallback: if import fails (e.g. client-side), return only safe raster data URI
        return sanitizeDataImageUrl(logoUrl);
    }
}

export function substituteReceiptVars(template: string, args: ReceiptPDFArgs): string {
    if (!template) return "";

    const dateStr = args.createdDate
        ? new Intl.DateTimeFormat(args.locale, {
            year: "numeric",
            month: "long",
            day: "numeric",
            timeZone: args.timeZone,
        }).format(new Date(args.createdDate))
        : "";

    const cancelDateStr = args.cancellationDate
        ? new Intl.DateTimeFormat(args.locale, {
            year: "numeric",
            month: "long",
            day: "numeric",
            timeZone: args.timeZone,
        }).format(new Date(args.cancellationDate))
        : "";

    const safeLogoUrl = sanitizeDataImageUrl(args.logoUrl);
    const logoHtml = safeLogoUrl
        ? `<img class="logo" src="${escapeReceiptHtml(safeLogoUrl)}" alt="Logo" />`
        : "";

    const numericAmount = Number(args.donationAmount);
    const amountStr = args.donationAmount
        ? args.currencyCode && Number.isFinite(numericAmount)
            ? new Intl.NumberFormat(args.locale, {
                style: "currency",
                currency: args.currencyCode,
            }).format(numericAmount)
            : `${args.currencySymbol || ""}${args.donationAmount}`
        : "";

    const replacements: Record<string, string> = {
        logo_img: logoHtml,
        shop_name: escapeReceiptHtml(args.shopName || ""),
        customer_name: escapeReceiptHtml(args.customerName || ""),
        customer_email: escapeReceiptHtml(args.customerEmail || ""),
        order_number: escapeReceiptHtml(args.orderNumber || ""),
        receipt_number: escapeReceiptHtml(args.receiptNumber || args.orderNumber || ""),
        original_receipt_number: escapeReceiptHtml(args.originalReceiptNumber || ""),
        donation_amount: escapeReceiptHtml(amountStr),
        donation_type: escapeReceiptHtml(args.donationType || ""),
        frequency: escapeReceiptHtml(args.frequency || "One-time"),
        campaign_name: escapeReceiptHtml(args.campaignName || "General Donation"),
        date: escapeReceiptHtml(dateStr),
        cancellation_date: escapeReceiptHtml(cancelDateStr),
    };

    const escapedFooterNote = escapeReceiptHtml(args.footerNote || "");
    const withFooter = template.replace(/\{\{footer_note\}\}/g, () => escapedFooterNote);

    return withFooter.replace(/\{\{([a-z_]+)\}\}/g, (match, key: string) =>
        Object.prototype.hasOwnProperty.call(replacements, key) ? replacements[key] : match,
    );
}

export function buildReceiptHtml(
    args: ReceiptPDFArgs,
    isVoided: boolean,
): { finalHtml: string; isHtml: boolean } {
    let template = isVoided
        ? (args.cancelAcknowledgementText || DEFAULT_CANCEL_RECEIPT_TEMPLATE)
        : (args.acknowledgementText || DEFAULT_DONATION_RECEIPT_TEMPLATE);

    if (!template || !template.trim()) {
        template = isVoided ? DEFAULT_CANCEL_RECEIPT_TEMPLATE : DEFAULT_DONATION_RECEIPT_TEMPLATE;
    }

    const isHtml = /<[a-z][\s\S]*>/i.test(template);
    let htmlContent = "";

    if (isHtml) {
        htmlContent = sanitizeReceiptHtml(template);
    } else {
        const defaultTemplate = isVoided ? DEFAULT_CANCEL_RECEIPT_TEMPLATE : DEFAULT_DONATION_RECEIPT_TEMPLATE;
        const formattedText = escapeReceiptHtml(template).replace(/\n/g, "<br>");
        const defaultBodyPlaceholder = isVoided ? DEFAULT_CANCEL_LETTER_BODY : DEFAULT_DONATION_LETTER_BODY;

        if (defaultTemplate.includes("{{acknowledgement_text}}")) {
            htmlContent = defaultTemplate.replace("{{acknowledgement_text}}", () => formattedText);
        } else {
            htmlContent = defaultTemplate.replace("{{acknowledgement_text}}", () => defaultBodyPlaceholder);
        }
    }

    if (htmlContent.includes("{{acknowledgement_text}}")) {
        const defaultBody = isVoided ? DEFAULT_CANCEL_LETTER_BODY : DEFAULT_DONATION_LETTER_BODY;
        htmlContent = htmlContent.replace("{{acknowledgement_text}}", () => defaultBody);
    }

    return {
        finalHtml: substituteReceiptVars(htmlContent, args),
        isHtml,
    };
}
