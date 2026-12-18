/**
 * logo-resolver.server.ts
 *
 * Centralised logo resolution used by emails, PDFs, receipt downloads, and
 * previews.  Every consumer calls `resolveLogoForEmail()` or
 * `resolveLogoForPdf()` instead of reading `logoUrl` directly, so fallback
 * logic is applied consistently everywhere.
 *
 * Resolution order:
 *   1.  Valid custom logo  →  use it
 *   2.  Broken / stale `/uploads/…` URL  →  fall back to default
 *   3.  Empty / null / "null"  →  fall back to default
 *
 * For **PDFs** (Puppeteer) base64 Data URIs work perfectly.
 *
 * For **emails** (nodemailer / SMTP) base64 Data URIs are NOT reliably
 * displayed by many clients (Gmail strips them, Outlook blocks them).
 * Instead we return the raw base64 buffer + MIME type so the caller can
 * attach the logo as a CID-referenced inline attachment — the standard,
 * universally-supported approach for embedded email images.
 */

import { getDefaultLogoBase64 } from "./default-logo.server";
import { sanitizeDataImageUrl } from "./receipt-shared";

// ────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────

/**
 * Returns `true` when the stored logoUrl is something we can actually render.
 * Broken `/uploads/…` URLs (ephemeral filesystem) are treated as invalid.
 */
export function isLogoUsable(url: string | null | undefined): boolean {
    if (!url) return false;
    const trimmed = url.trim();
    if (!trimmed || trimmed === "null") return false;

    // Old-style filesystem URLs are ephemeral — treat as broken
    if (trimmed.includes("/uploads/")) return false;

    // Accept base64 Data URIs and fully-qualified external URLs
    if (trimmed.startsWith("data:image/")) return true;
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return true;
    if (trimmed.startsWith("//")) return true;

    return false;
}

// ────────────────────────────────────────────────────────
// PDF / Receipt resolution (base64 is fine)
// ────────────────────────────────────────────────────────

/**
 * Returns a safe raster data:image/* URI for PDF generation.
 * Falls back to the default app logo if the stored value is not a raster data URI.
 */
export function resolveLogoForPdf(storedLogoUrl: string | null | undefined): string {
    const safeDataUri = sanitizeDataImageUrl(storedLogoUrl);
    if (safeDataUri) return safeDataUri;
    return getDefaultLogoBase64();
}

// ────────────────────────────────────────────────────────
// Email resolution (CID attachment approach)
// ────────────────────────────────────────────────────────

export interface EmailLogoAttachment {
    /** The CID reference to use in <img src="cid:logo"> */
    cid: string;
    /** Raw binary buffer of the image */
    content: Buffer;
    /** MIME type, e.g. "image/png" */
    contentType: string;
    /** Filename hint */
    filename: string;
}

/**
 * Parses a base64 Data URI into a Buffer + MIME type.
 */
function parseDataUri(dataUri: string): { buffer: Buffer; mimeType: string; ext: string } | null {
    const match = dataUri.match(/^data:(image\/[a-zA-Z0-9+]+);base64,(.+)$/);
    if (!match) return null;
    const mimeType = match[1];
    const ext = mimeType.split("/")[1].replace("+xml", ""); // e.g. "png", "jpeg", "svg"
    return { buffer: Buffer.from(match[2], "base64"), mimeType, ext };
}

/**
 * Resolves the logo for email sending.  Returns:
 *   - An `EmailLogoAttachment` if we have a valid logo (custom or default).
 *     The caller should add this as a nodemailer attachment and use
 *     `<img src="cid:logo">` in the HTML.
 *   - `null` if no logo could be resolved (should not happen since we always
 *     fall back to the default, but handle defensively).
 */
export function resolveLogoForEmail(storedLogoUrl: string | null | undefined): EmailLogoAttachment | null {
    const effective = isLogoUsable(storedLogoUrl)
        ? storedLogoUrl!.trim()
        : getDefaultLogoBase64();

    if (!effective) return null;

    // If it's a base64 Data URI, convert to buffer
    if (effective.startsWith("data:image/")) {
        const parsed = parseDataUri(effective);
        if (!parsed) return null;
        return {
            cid: "logo",
            content: parsed.buffer,
            contentType: parsed.mimeType,
            filename: `logo.${parsed.ext}`,
        };
    }

    // For external URLs we can't easily convert to a CID attachment without
    // fetching, so just return null and let the email use the URL directly.
    // (External URLs are generally fine in emails — only base64 data URIs are
    // problematic.)
    return null;
}

/**
 * Returns the HTML `<img>` tag for the logo in an email context.
 * Uses CID reference when a CID attachment is available, otherwise uses
 * the raw URL (for external https:// URLs).
 */
export function getEmailLogoHtml(
    storedLogoUrl: string | null | undefined,
    attachment: EmailLogoAttachment | null,
): string {
    if (attachment) {
        return `<div style="margin-bottom: 24px;"><img src="cid:${attachment.cid}" alt="Logo" style="max-height: 50px; display: block;" /></div>`;
    }

    // Fallback: if the logo is a valid external URL, use it directly
    if (isLogoUsable(storedLogoUrl)) {
        const url = storedLogoUrl!.trim().startsWith("//")
            ? "https:" + storedLogoUrl!.trim()
            : storedLogoUrl!.trim();
        return `<div style="margin-bottom: 24px;"><img src="${url}" alt="Logo" style="max-height: 50px; display: block;" /></div>`;
    }

    return "";
}
