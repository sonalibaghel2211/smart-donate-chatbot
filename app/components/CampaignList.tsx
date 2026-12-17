import type { Campaign } from "@prisma/client";
import { useNavigate, useFetcher } from "react-router";
import { useState } from "react";
import { campaignPublicSlug } from "../utils/campaign-public-slug";

type CampaignWithProgress = Campaign & {
  availabilityStatus?: "Active" | "Inactive" | "Scheduled" | "Expired";
  totalCollected?: number;
  donationCount?: number;
  remainingAmount?: number;
  completionPercentage?: number;
  qrDataUrl?: string;
};

type PaginationData = {
  page: number;
  totalPages: number;
  totalCount: number;
  itemsPerPage: number;
};

type CampaignListProps = {
  campaigns: CampaignWithProgress[];
  pagination: PaginationData | null;
  onPageChange: (page: number) => void;
  currency: string;
  locale: string;
  shop: string;
  canUsePublicCampaignPages: boolean;
  /** Omit when the store has reached its campaign limit. */
  onAddCampaign?: () => void;
};

const progressFillWidth = (value: number) => (value > 0 ? Math.max(1, Math.min(100, value)) : 0);
const formatProgress = (value: number) => value > 0 && value < 1 ? `${value.toFixed(1)}%` : `${Math.round(value)}%`;

export default function CampaignList({
  campaigns,
  pagination,
  onPageChange,
  currency,
  locale,
  shop,
  canUsePublicCampaignPages,
  onAddCampaign,
}: CampaignListProps) {
  const navigate = useNavigate();
  const fetcher = useFetcher();
  const [qrCampaignId, setQrCampaignId] = useState<string | null>(null);
  const [copiedCampaignId, setCopiedCampaignId] = useState<string | null>(null);

  const copyCampaignUrl = async (campaignId: string, url: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const input = document.createElement("textarea");
        input.value = url;
        input.setAttribute("readonly", "");
        input.style.position = "fixed";
        input.style.opacity = "0";
        document.body.appendChild(input);
        input.select();
        const copied = document.execCommand("copy");
        input.remove();
        if (!copied) throw new Error("Clipboard unavailable");
      }
      setCopiedCampaignId(campaignId);
      window.setTimeout(() => setCopiedCampaignId(null), 2000);
    } catch (error) {
      console.error("Could not copy campaign URL", error);
      window.prompt("Copy this campaign URL:", url);
    }
  };

  // Shopify shows the page's own button outside the app, where the chat guide
  // can't point at it, so there is also one here.
  const addCampaignButton = onAddCampaign && (
    <div data-guide="add-campaign" style={{ width: "fit-content" }}>
      <s-button variant="primary" onClick={onAddCampaign}>
        Add Campaign
      </s-button>
    </div>
  );

  if (!campaigns || campaigns.length === 0) {
    return (
      <s-stack gap="base">

        <s-heading>No Campaigns Added Yet</s-heading>
        <s-paragraph>
          Create a campaign to start collecting donations.
        </s-paragraph>
        {addCampaignButton}
      </s-stack>
    );
  }

  const moneyFormatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
  });
  const dateFormatter = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });

  const currentPage = pagination?.page || 1;
  const totalPages = pagination?.totalPages || 1;
  const totalCount = pagination?.totalCount || campaigns.length;
  const itemsPerPage = pagination?.itemsPerPage || 10;
  const startItem = (currentPage - 1) * itemsPerPage + 1;
  const endItem = Math.min(currentPage * itemsPerPage, totalCount);

  return (
    <div className="campaign-list">
      <div className="campaign-list-heading">
        <div>
          <h2>Donation campaigns</h2>
          <p>Manage your causes and follow their fundraising progress.</p>
        </div>
        <div className="campaign-list-actions">
          <span>{totalCount} {totalCount === 1 ? "campaign" : "campaigns"}</span>
          {addCampaignButton}
        </div>
      </div>

      <div className="campaign-card-list">
        {campaigns.map((campaign, index) => {
          const campaignUrl = `https://${shop}/apps/smart-donate/campaigns/${encodeURIComponent(campaignPublicSlug(campaign.slug, campaign.name, campaign.id))}`;
          const percentage = Math.max(0, Math.min(100, campaign.completionPercentage || 0));
          const hasGoal = campaign.showGoal && (campaign.targetAmount || 0) > 0;
          const startDate = campaign.startDate
            ? dateFormatter.format(new Date(campaign.startDate))
            : null;
          const endDate = campaign.endDate
            ? dateFormatter.format(new Date(campaign.endDate))
            : null;

          return (
            <article className="campaign-card" key={campaign.id}>
              <div className="campaign-card-main">
                <div className="campaign-card-identity">
                  <span className="campaign-card-number">{startItem + index}</span>
                  {campaign.imageUrl ? (
                    <img
                      className="campaign-card-image"
                      src={campaign.imageUrl}
                      alt=""
                    />
                  ) : (
                    <div className="campaign-card-image campaign-card-image-empty" aria-hidden="true">
                      {campaign.name.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="campaign-card-copy">
                    <div className="campaign-card-title-row">
                      <h3>{campaign.name}</h3>
                      <s-badge tone={campaign.availabilityStatus === "Active" ? "success" : "caution"}>
                        {campaign.availabilityStatus || (campaign.enabled ? "Enabled" : "Inactive")}
                      </s-badge>
                    </div>
                    <p className="campaign-card-description">{campaign.description}</p>
                    <div className="campaign-card-links">
                      {canUsePublicCampaignPages ? (
                        <>
                          <a href={campaignUrl} target="_blank" rel="noreferrer">Open public page ↗</a>
                          <button type="button" onClick={() => copyCampaignUrl(campaign.id, campaignUrl)}>
                            {copiedCampaignId === campaign.id ? "Link copied" : "Copy URL"}
                          </button>
                        </>
                      ) : (
                        <button type="button" onClick={() => navigate("/app/pricing")}>Public campaign pages · Pro plan</button>
                      )}
                    </div>
                    <div className="campaign-card-meta">
                      <span className="campaign-cause-chip">{campaign.category}</span>
                      {(startDate || endDate) && (
                        <span className="campaign-schedule">
                          {startDate && `From ${startDate}`}
                          {startDate && endDate && " · "}
                          {endDate && `Until ${endDate}`}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="campaign-card-progress">
                  {hasGoal ? (
                    <>
                      <div className="campaign-progress-heading">
                        <div>
                          <span className="campaign-progress-label">Raised</span>
                          <strong>{moneyFormatter.format(campaign.totalCollected || 0)}</strong>
                        </div>
                        <span className="campaign-progress-percent">{formatProgress(percentage)}</span>
                      </div>
                      <div
                        className="campaign-progress-track"
                        role="progressbar"
                        aria-label={`${campaign.name} fundraising progress`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={percentage}
                      >
                        <span style={{ width: `${progressFillWidth(percentage)}%` }} />
                      </div>
                      <div className="campaign-progress-details">
                        <span>Goal {moneyFormatter.format(campaign.targetAmount || 0)}</span>
                        <span>{campaign.donationCount || 0} donations</span>
                      </div>
                    </>
                  ) : (
                    <>
                      <span className="campaign-progress-label">Total collected</span>
                      <strong>{moneyFormatter.format(campaign.totalCollected || 0)}</strong>
                      <span className="campaign-progress-details">
                        {campaign.donationCount || 0} donations · No goal set
                      </span>
                    </>
                  )}
                </div>
              </div>

              <div className="campaign-card-actions" data-guide="campaign-actions">
                <s-button
                  onClick={() =>
                    navigate(`/app/preset-donation/edit/${campaign.id}`)
                  }
                >
                  Edit campaign
                </s-button>
                {canUsePublicCampaignPages && (
                  <s-button onClick={() => setQrCampaignId(qrCampaignId === campaign.id ? null : campaign.id)}>
                    {qrCampaignId === campaign.id ? "Hide QR code" : "Campaign QR code"}
                  </s-button>
                )}
                <s-button
                  onClick={() => {
                    if (confirm("Are you sure you want to delete this campaign?")) {
                      fetcher.submit(null, {
                        method: "post",
                        action: `/app/preset-donation/delete/${campaign.id}`,
                      });
                    }
                  }}
                >
                  Delete
                </s-button>
              </div>
              {canUsePublicCampaignPages && qrCampaignId === campaign.id && (
                <div className="campaign-qr-panel">
                  <div>
                    <strong>Scan to donate to {campaign.name}</strong>
                    <p>Print this QR code for posters, events, or your store.</p>
                    <a href={campaignUrl} target="_blank" rel="noreferrer">{campaignUrl}</a>
                    <div className="campaign-qr-actions">
                      {campaign.qrDataUrl && <a className="campaign-qr-button" href={campaign.qrDataUrl} download={`${campaign.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-donation-qr.png`}>Download PNG</a>}
                      {!campaign.qrDataUrl && <span className="campaign-qr-status">QR code could not be generated.</span>}
                      <button type="button" className="campaign-qr-button secondary" onClick={() => {
                        const printWindow = window.open("", "_blank");
                        if (!printWindow) return;
                        if (!campaign.qrDataUrl) { printWindow.close(); return; }
                        printWindow.document.write(`<html><head><title>Donation QR code</title><style>body{font-family:Arial,sans-serif;text-align:center;padding:40px}img{width:min(80vw,520px)}h1{font-size:28px}</style></head><body><h1>Scan to donate</h1><img src="${campaign.qrDataUrl}" alt="Scan to donate"><p>${campaignUrl}</p><script>window.onload=()=>window.print()<\\/script></body></html>`);
                        printWindow.document.close();
                      }} disabled={!campaign.qrDataUrl}>Print</button>
                    </div>
                  </div>
                  {campaign.qrDataUrl && <img src={campaign.qrDataUrl} alt={`QR code for ${campaign.name} donation page`} />}
                </div>
              )}
            </article>
          );
        })}
      </div>

      <div
        className="campaign-pagination"
      >
        <s-paragraph>
          Showing <strong>{startItem}</strong> to <strong>{endItem}</strong> of{" "}
          <strong>{totalCount}</strong> campaigns
        </s-paragraph>

        <s-stack direction="inline" gap="base">
          <s-button
            disabled={currentPage === 1}
            onClick={() => onPageChange(currentPage - 1)}
          >
            Previous
          </s-button>

          {totalPages <= 5 ? (
            Array.from({ length: totalPages }, (_, i) => i + 1).map(
              (pageNum) => (
                <s-button
                  key={pageNum}
                  variant={pageNum === currentPage ? "primary" : "tertiary"}
                  onClick={() => onPageChange(pageNum)}
                >
                  {pageNum}
                </s-button>
              ),
            )
          ) : (
            <>
              {currentPage > 2 && (
                <s-button variant="tertiary" onClick={() => onPageChange(1)}>
                  1
                </s-button>
              )}
              {currentPage > 3 && <s-paragraph>...</s-paragraph>}
              {currentPage > 1 && (
                <s-button
                  variant="tertiary"
                  onClick={() => onPageChange(currentPage - 1)}
                >
                  {currentPage - 1}
                </s-button>
              )}
              <s-button variant="primary">{currentPage}</s-button>
              {currentPage < totalPages && (
                <s-button
                  variant="tertiary"
                  onClick={() => onPageChange(currentPage + 1)}
                >
                  {currentPage + 1}
                </s-button>
              )}
              {currentPage < totalPages - 1 && <s-paragraph>...</s-paragraph>}
              {currentPage < totalPages - 2 && (
                <s-button
                  variant="tertiary"
                  onClick={() => onPageChange(totalPages)}
                >
                  {totalPages}
                </s-button>
              )}
            </>
          )}

          <s-button
            disabled={currentPage === totalPages}
            onClick={() => onPageChange(currentPage + 1)}
          >
            Next
          </s-button>
        </s-stack>
      </div>

      <style>{`
        .campaign-list {
          display: grid;
          gap: 18px;
          width: 100%;
          max-width: 1140px;
          margin-inline: auto;
          padding: 4px 0;
        }
        .campaign-list-heading {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 16px;
          padding: 4px 2px;
        }
        .campaign-list-heading h2 {
          margin: 0;
          color: #202223;
          font-size: 18px;
          font-weight: 650;
        }
        .campaign-list-heading p {
          margin: 5px 0 0;
          color: #6d7175;
          font-size: 13px;
        }
        .campaign-list-actions {
          display: flex;
          flex: 0 0 auto;
          align-items: center;
          gap: 12px;
        }
        .campaign-list-actions > span {
          padding: 6px 11px;
          border-radius: 999px;
          background: #f1f2f3;
          color: #51565a;
          font-size: 12px;
          font-weight: 600;
        }
        .campaign-card-list {
          display: grid;
          gap: 12px;
        }
        .campaign-card {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          gap: 14px;
          padding: 18px 20px 14px;
          border: 1px solid #e1e3e5;
          border-radius: 14px;
          background: #fff;
          box-shadow: 0 1px 3px rgba(0, 0, 0, 0.04);
          transition: border-color 0.15s ease, box-shadow 0.15s ease;
        }
        .campaign-card:hover {
          border-color: #c9cccf;
          box-shadow: 0 3px 10px rgba(0, 0, 0, 0.06);
        }
        .campaign-card-main {
          display: grid;
          grid-template-columns: minmax(0, 1.25fr) minmax(210px, 0.75fr);
          align-items: center;
          gap: 34px;
          min-width: 0;
        }
        .campaign-card-identity {
          display: grid;
          grid-template-columns: 24px 58px minmax(0, 1fr);
          align-items: center;
          gap: 14px;
          min-width: 0;
        }
        .campaign-card-number {
          color: #8c9196;
          font-size: 12px;
          text-align: center;
        }
        .campaign-card-image {
          width: 58px;
          height: 58px;
          border-radius: 10px;
          object-fit: cover;
          background: #f1f2f3;
        }
        .campaign-card-image-empty {
          display: grid;
          place-items: center;
          color: #6c4a79;
          font-size: 24px;
          font-weight: 650;
        }
        .campaign-card-copy {
          display: grid;
          gap: 7px;
          min-width: 0;
        }
        .campaign-card-title-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
        }
        .campaign-card-title-row h3 {
          min-width: 0;
          margin: 0;
          color: #202223;
          font-size: 15px;
          font-weight: 650;
          line-height: 1.4;
        }
        .campaign-card-title-row > s-badge {
          flex: 0 0 auto;
        }
        .campaign-card-links {
          display: flex;
          flex-wrap: wrap;
          gap: 6px 16px;
        }
        .campaign-card-links a,
        .campaign-card-links button {
          padding: 0;
          border: 0;
          background: none;
          color: #6c4a79;
          font: inherit;
          font-size: 12px;
          text-decoration: underline;
          cursor: pointer;
        }
        .campaign-card-description {
          display: -webkit-box;
          overflow: hidden;
          margin: 0;
          color: #6d7175;
          font-size: 13px;
          line-height: 1.5;
          -webkit-box-orient: vertical;
          -webkit-line-clamp: 2;
        }
        .campaign-card-meta {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 7px 10px;
        }
        .campaign-cause-chip {
          padding: 4px 9px;
          border-radius: 999px;
          background: #f4eff7;
          color: #6c4a79;
          font-size: 11px;
          font-weight: 600;
        }
        .campaign-schedule {
          color: #8c9196;
          font-size: 11px;
        }
        .campaign-card-progress {
          display: grid;
          gap: 8px;
          min-width: 0;
        }
        .campaign-progress-heading {
          display: flex;
          align-items: end;
          justify-content: space-between;
          gap: 12px;
        }
        .campaign-progress-heading > div {
          display: grid;
          gap: 3px;
        }
        .campaign-progress-label {
          color: #8c9196;
          font-size: 11px;
        }
        .campaign-card-progress > strong,
        .campaign-progress-heading strong {
          color: #202223;
          font-size: 16px;
          font-weight: 650;
          font-variant-numeric: tabular-nums;
        }
        .campaign-progress-percent {
          color: #28AC2D;
          font-size: 13px;
          font-weight: 700;
        }
        .campaign-progress-track {
          height: 8px;
          overflow: hidden;
          border-radius: 999px;
          background: #edf0ef;
        }
        .campaign-progress-track span {
          display: block;
          height: 100%;
          border-radius: inherit;
          background: #28AC2D;
          transition: width 0.3s ease;
        }
        .campaign-progress-details {
          display: flex;
          justify-content: space-between;
          gap: 8px;
          color: #8c9196;
          font-size: 11px;
        }
        .campaign-card-progress > .campaign-progress-details {
          display: block;
        }
        .campaign-card-actions {
          display: flex;
          align-items: center;
          justify-content: flex-end;
          flex-wrap: wrap;
          gap: 8px;
          padding-top: 12px;
          border-top: 1px solid #edeeef;
        }
        .campaign-qr-panel {
          grid-column: 1 / -1;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 24px;
          padding: 18px;
          border: 1px solid #e1e3e5;
          border-radius: 12px;
          background: #faf9fb;
        }
        .campaign-qr-panel p { margin: 6px 0; color: #6d7175; font-size: 13px; }
        .campaign-qr-panel a:not(.campaign-qr-button) { color: #6c4a79; font-size: 12px; overflow-wrap: anywhere; }
        .campaign-qr-panel > img { width: 180px; height: 180px; object-fit: contain; background: white; border: 1px solid #e1e3e5; border-radius: 8px; }
        .campaign-qr-actions { display: flex; gap: 8px; margin-top: 14px; }
        .campaign-qr-button { display: inline-flex; align-items: center; justify-content: center; padding: 9px 13px; border: 1px solid #6c4a79; border-radius: 7px; color: white !important; background: #6c4a79; text-decoration: none; font-size: 13px; font-weight: 600; cursor: pointer; }
        .campaign-qr-button.secondary { color: #6c4a79 !important; background: white; }
        .campaign-pagination {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 16px;
          padding: 12px 16px;
          border-radius: 10px;
          background: #f6f6f7;
        }
        @media (max-width: 1050px) {
          .campaign-card-main { gap: 22px; }
          .campaign-qr-panel { flex-direction: column-reverse; align-items: flex-start; }
          .campaign-qr-panel > img { width: 160px; height: 160px; align-self: center; }
        }
        @media (max-width: 700px) {
          .campaign-card {
            padding: 15px 14px 12px;
          }
          .campaign-card-main {
            grid-template-columns: minmax(0, 1fr);
            gap: 18px;
          }
          .campaign-card-identity {
            grid-template-columns: 22px 52px minmax(0, 1fr);
            gap: 10px;
          }
          .campaign-card-image {
            width: 52px;
            height: 52px;
          }
          .campaign-card-title-row {
            align-items: flex-start;
            flex-direction: column;
          }
          .campaign-card-actions {
            justify-content: flex-start;
          }
          .campaign-pagination {
            align-items: flex-start;
            flex-direction: column;
          }
        }
      `}</style>
    </div>
  );
}
