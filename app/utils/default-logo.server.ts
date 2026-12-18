/**
 * default-logo.server.ts
 *
 * Reads the app's built-in logo (`public/app-logo.png`) and caches it as a
 * base64 Data URI.  Used once per shop installation to seed the default logo,
 * and as a fallback whenever a custom logo is missing / broken.
 */
import fs from "fs";
import path from "path";

let cachedBase64: string | null = null;

/**
 * Returns the default app logo as a base64 Data URI string.
 * The result is cached in memory so the filesystem is only read once.
 */
export function getDefaultLogoBase64(): string {
    if (cachedBase64) return cachedBase64;

    const logoPath = path.join(process.cwd(), "public", "app-logo.png");
    try {
        const buffer = fs.readFileSync(logoPath);
        cachedBase64 = `data:image/png;base64,${buffer.toString("base64")}`;
        return cachedBase64;
    } catch (err) {
        console.error("[DefaultLogo] Failed to read public/app-logo.png:", err);
        return "";
    }
}
