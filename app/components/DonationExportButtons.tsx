import { useState } from "react";
import { useAppBridge } from "@shopify/app-bridge-react";

type Props = {
  start?: string;
  end?: string;
  type?: string;
  campaignName?: string;
  compact?: boolean;
};

export function DonationExportButtons({ start, end, type, campaignName, compact = false }: Props) {
  const shopify = useAppBridge();
  const [downloading, setDownloading] = useState<"csv" | "pdf" | null>(null);

  const download = async (format: "csv" | "pdf") => {
    setDownloading(format);
    try {
      const idToken = await shopify.idToken();
      const params = new URLSearchParams({ format });
      if (start) params.set("start", start);
      if (end) params.set("end", end);
      if (type) params.set("type", type);
      if (campaignName && campaignName !== "all") params.set("campaign_name", campaignName);
      const response = await fetch(`/api/export-donations?${params.toString()}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!response.ok) {
        const message = await response.text();
        throw new Error(message || `Export failed (${response.status})`);
      }

      const blobUrl = URL.createObjectURL(await response.blob());
      const disposition = response.headers.get("Content-Disposition") || "";
      const filename = disposition.match(/filename="?([^";]+)"?/i)?.[1]
        || `donation-report.${format}`;
      const anchor = document.createElement("a");
      anchor.href = blobUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(blobUrl);
      shopify.toast.show(`${format.toUpperCase()} download started`);
    } catch (error) {
      console.error("[DonationExport] Download failed:", error);
      shopify.toast.show(error instanceof Error ? error.message : "Download failed", { isError: true } as any);
    } finally {
      setDownloading(null);
    }
  };

  return <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
    <button type="button" disabled={downloading !== null} onClick={() => void download("csv")} style={{ border: "1px solid #c9b8d0", borderRadius: 8, padding: compact ? "7px 10px" : "9px 13px", color: "#6c4a79", background: "#fff", fontSize: 13, fontWeight: 600, cursor: downloading ? "wait" : "pointer" }}>
      {downloading === "csv" ? "Preparing CSV…" : "Export CSV"}
    </button>
    <button type="button" disabled={downloading !== null} onClick={() => void download("pdf")} style={{ border: "1px solid #6c4a79", borderRadius: 8, padding: compact ? "7px 10px" : "9px 13px", color: "#fff", background: "#6c4a79", fontSize: 13, fontWeight: 600, cursor: downloading ? "wait" : "pointer" }}>
      {downloading === "pdf" ? "Preparing PDF…" : compact ? "Download PDF" : "Download PDF report"}
    </button>
  </div>;
}
