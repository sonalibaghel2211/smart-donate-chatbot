import { useState, useRef, useEffect } from "react";
import CampaignPreview from "./CampaignPreview";

export type CampaignFormData = {
  name: string;
  description: string;
  category: string;
  startDate?: string;
  endDate?: string;
  imageUrl: string;
  videoUrl?: string;
  enabled: boolean;
  displayStyle: string;
  donationAmounts: string[];
  allowOtherAmount: boolean;
  otherAmountTitle: string;
  isRecurringEnabled: boolean;
  targetAmount?: number | string;
  showGoal?: boolean;
};

type AddCampaignProps = {
  formData: CampaignFormData;
  onFormChange: (data: Partial<CampaignFormData>) => void;
  currency: string;
  locale: string;
  canUseRecurringDonations?: boolean;
  onSave: () => void;
  isSaving: boolean;
  hasChanges: boolean;
  saveError: string | null;
};

export default function AddCampaign({
  formData,
  onFormChange,
  currency,
  locale,
  canUseRecurringDonations = true,
  onSave,
  isSaving,
  hasChanges,
  saveError,
}: AddCampaignProps) {
  const moneyFormatter = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
  });
  const causeCategories = ["Education", "Healthcare", "Animal Welfare", "Food Support", "Environment", "Other", "Uncategorized"];
  if (!causeCategories.includes(formData.category)) {
    causeCategories.unshift(formData.category);
  }
  const [newAmount, setNewAmount] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const choiceListRef = useRef<any>(null);

  useEffect(() => {
    const el = choiceListRef.current;
    if (!el) return;
    const handleChange = (e: any) => {
      const val = e.detail?.selected?.[0] || e.detail?.value || e.target?.value || e.target?.values?.[0];
      if (val) onFormChange({ displayStyle: String(val) });
    };
    el.addEventListener("change", handleChange);
    el.addEventListener("input", handleChange);
    return () => {
      el.removeEventListener("change", handleChange);
      el.removeEventListener("input", handleChange);
    };
  }, [onFormChange]);

  const MAX_RAW_FILE_SIZE_MB = 5;
  const MAX_RAW_FILE_SIZE_BYTES = MAX_RAW_FILE_SIZE_MB * 1024 * 1024;
  const MAX_COMPRESSED_BYTES = 500 * 1024; // 500KB after compression
  const MAX_IMAGE_DIMENSION = 800; // max width or height in pixels
  const JPEG_QUALITY = 0.7;
  /**
   * Compress an image file using canvas to keep the base64 payload small
   * and avoid 413 Request Entity Too Large from the server.
   */
  const compressImage = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;

        // Scale down if either dimension exceeds the max
        if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
          const ratio = Math.min(MAX_IMAGE_DIMENSION / width, MAX_IMAGE_DIMENSION / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Could not get canvas context"));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);

        // Compress as JPEG
        const compressed = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
        resolve(compressed);
      };
      img.onerror = () => reject(new Error("Failed to load image"));

      const reader = new FileReader();
      reader.onload = (event) => {
        img.src = event.target?.result as string;
      };
      reader.onerror = () => reject(new Error("Failed to read file"));
      reader.readAsDataURL(file);
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > MAX_RAW_FILE_SIZE_BYTES) {
      alert(`Image is too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Please upload an image smaller than ${MAX_RAW_FILE_SIZE_MB}MB.`);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      return;
    }

    try {
      const compressed = await compressImage(file);

      // Validate compressed size (base64 length × 0.75 ≈ byte size)
      const compressedBytes = Math.round(compressed.length * 0.75);
      if (compressedBytes > MAX_COMPRESSED_BYTES) {
        alert(`Image is still too large after compression (${(compressedBytes / 1024).toFixed(0)}KB). Please use a smaller image.`);
        if (fileInputRef.current) {
          fileInputRef.current.value = "";
        }
        return;
      }

      onFormChange({ imageUrl: compressed });
    } catch (err) {
      console.error("[AddCampaign] Image compression error:", err);
      alert("Failed to process the image. Please try a different file.");
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const addDonationAmount = () => {
    if (newAmount && !formData.donationAmounts.includes(newAmount)) {
      onFormChange({
        donationAmounts: [...formData.donationAmounts, newAmount],
      });
      setNewAmount("");
    }
  };

  const removeDonationAmount = (amount: string) => {
    onFormChange({
      donationAmounts: formData.donationAmounts.filter((a) => a !== amount),
    });
  };

  return (
    <div className="campaign-editor-layout">
      <div className="campaign-editor-main">
          <section className="campaign-editor-card campaign-status-card" data-guide="campaign-status">
            <div>
              <h2 className="campaign-editor-title">Campaign status</h2>
              <p className="campaign-editor-help">Control whether customers can donate to this campaign.</p>
            </div>
            <s-badge tone={formData.enabled ? "success" : "caution"}>
              {formData.enabled ? "Active" : "Inactive"}
            </s-badge>
            <s-button
              variant={formData.enabled ? "secondary" : "primary"}
              onClick={() => onFormChange({ enabled: !formData.enabled })}
            >
              {formData.enabled ? "Deactivate campaign" : "Activate campaign"}
            </s-button>
          </section>

          <section className="campaign-editor-card campaign-details-card">
            <div className="campaign-editor-card-heading">
              <h2 className="campaign-editor-title">Campaign details</h2>
              <p className="campaign-editor-help">Add the information customers will see when choosing a cause.</p>
            </div>
            <div data-guide="campaign-title">
              <s-text-field
                label="Donation campaign title"
                value={formData.name}
                onChange={(e) => onFormChange({ name: e.currentTarget.value })}
                autocomplete="off"
                placeholder="Donation for better society"
              />
            </div>

            <div data-guide="campaign-description">
              <s-text-area
                label="Campaign description"
                value={formData.description}
                onChange={(e) =>
                  onFormChange({ description: e.currentTarget.value })
                }
                autocomplete="off"
                placeholder="Explain how donations will make a difference."
                rows={4}
              />
            </div>

            <label className="campaign-editor-field">
              <span>Cause</span>
              <select
                value={formData.category}
                onChange={(e) => onFormChange({ category: e.currentTarget.value })}
              >
                {causeCategories.map((category) => <option key={category} value={category}>{category}</option>)}
              </select>
            </label>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={handleFileChange}
            />

            <div className="campaign-image-controls">
              <div>
                <h3 className="campaign-editor-subtitle">Campaign image</h3>
                <p className="campaign-editor-help">Add an image to help customers recognize this cause.</p>
              </div>
              <div className="campaign-image-actions">
                <s-button
                  variant="primary"
                  onClick={() => fileInputRef.current?.click()}
                >
                  {formData.imageUrl ? "Change Image" : "Upload Image"}
                </s-button>
                {formData.imageUrl && (
                  <s-button
                    variant="secondary"
                    onClick={() => onFormChange({ imageUrl: "" })}
                  >
                    Remove
                  </s-button>
                )}
              </div>
            </div>

            {formData.imageUrl && (
              <div className="campaign-image-preview">
                <img
                  src={formData.imageUrl}
                  alt="Campaign"
                />
              </div>
            )}
            <s-text-field
              label="Campaign video URL (optional)"
              value={formData.videoUrl || ""}
              onChange={(e) => onFormChange({ videoUrl: e.currentTarget.value })}
              autocomplete="off"
              placeholder="https://www.youtube.com/watch?v=..."
            />
          </section>

          <section className="campaign-editor-card">
            <div className="campaign-editor-card-heading">
              <h2 className="campaign-editor-title">Campaign schedule</h2>
              <p className="campaign-editor-help">Optional. Outside this date range, the campaign is hidden from the storefront.</p>
            </div>
            <div className="campaign-date-grid">
            <label className="campaign-editor-field">
              <span>Start date <span className="campaign-optional">(optional)</span></span>
              <input
                type="date"
                lang={locale}
                value={formData.startDate || ""}
                onChange={(e) => onFormChange({ startDate: e.currentTarget.value })}
              />
            </label>
            <label className="campaign-editor-field">
              <span>End date <span className="campaign-optional">(optional)</span></span>
              <input
                type="date"
                lang={locale}
                value={formData.endDate || ""}
                onChange={(e) => onFormChange({ endDate: e.currentTarget.value })}
              />
            </label>
            </div>
          </section>

          <section className="campaign-editor-card">
            <div className="campaign-editor-card-heading">
              <h2 className="campaign-editor-title">Donation options</h2>
              <p className="campaign-editor-help">Choose how donation amounts are presented to customers.</p>
            </div>

            <s-choice-list
              ref={choiceListRef}
              label="Amount display style"
              values={[formData.displayStyle]}
            >
              <s-choice value="tabs" selected={formData.displayStyle === "tabs"}>Tabs</s-choice>
              <s-choice value="dropdown" selected={formData.displayStyle === "dropdown"}>Dropdown</s-choice>
              <s-choice value="radio_button" selected={formData.displayStyle === "radio_button"}>Radio Button</s-choice>
              <s-choice value="price_bar" selected={formData.displayStyle === "price_bar"}>Price Bar</s-choice>
              <s-choice value="text_box" selected={formData.displayStyle === "text_box"}>Text Box</s-choice>
            </s-choice-list>

            <div className="campaign-amounts-section" data-guide="campaign-amounts">
              <div>
                <h3 className="campaign-editor-subtitle">Suggested amounts</h3>
                <p className="campaign-editor-help">Add the amounts customers can select.</p>
              </div>
              <div className="campaign-amount-chips">
                {formData.donationAmounts.map((amount) => (
                  <div
                    key={amount}
                    className="campaign-amount-chip"
                  >
                    <span>{moneyFormatter.format(Number(amount))}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${moneyFormatter.format(Number(amount))}`}
                      onClick={() => removeDonationAmount(amount)}
                    >
                      <svg viewBox="0 0 20 20" aria-hidden="true">
                        <path d="M13.97 15.03a.75.75 0 1 0 1.06-1.06l-3.97-3.97 3.97-3.97a.75.75 0 0 0-1.06-1.06l-3.97 3.97-3.97-3.97a.75.75 0 0 0-1.06 1.06l3.97 3.97-3.97 3.97a.75.75 0 1 0 1.06 1.06l3.97-3.97 3.97 3.97Z" />
                      </svg>
                    </button>
                  </div>
                ))}
              </div>
              <div className="campaign-add-amount-row">
                <s-text-field
                  label="Add amount"
                  value={newAmount}
                  onChange={(e) => setNewAmount(e.currentTarget.value || "")}
                  autocomplete="off"
                  placeholder="e.g. 50"
                />
                <s-button variant="primary" onClick={addDonationAmount}>
                  Add amount
                </s-button>
              </div>
            </div>

            <div className="campaign-option-group">
              <s-checkbox
                checked={formData.allowOtherAmount}
                onChange={(e) =>
                  onFormChange({
                    allowOtherAmount: (e.target as HTMLInputElement).checked,
                  })
                }
                label="Allow donors to enter a custom donation amount"
              />

            {formData.allowOtherAmount && (
              <s-text-field
                label="Title for the 'Other Amount' field"
                value={formData.otherAmountTitle}
                onChange={(e) =>
                  onFormChange({ otherAmountTitle: e.currentTarget.value })
                }
                autocomplete="off"
                placeholder="Other"
              />
            )}
            </div>

            <div className="campaign-option-group">
              <s-checkbox
                checked={canUseRecurringDonations ? formData.isRecurringEnabled : false}
                disabled={!canUseRecurringDonations}
                onChange={(e) =>
                  onFormChange({
                    isRecurringEnabled: (e.target as HTMLInputElement).checked,
                  })
                }
                label="Enable recurring donations"
              />
            {!canUseRecurringDonations && (
              <div className="campaign-plan-note">
                <span>🔒</span>
                <span>Recurring donations require the <strong>Advanced</strong> plan or above.</span>
              </div>
            )}
            </div>
          </section>

          <section className="campaign-editor-card">
            <div className="campaign-editor-card-heading">
              <h2 className="campaign-editor-title">Donation goal</h2>
              <p className="campaign-editor-help">Optionally set a target and display progress to customers.</p>
            </div>
            <s-checkbox
              checked={formData.showGoal ?? false}
              onChange={(e) =>
                onFormChange({
                  showGoal: (e.target as HTMLInputElement).checked,
                })
              }
              label="Enable donation goal & progress bar for this campaign"
            />

            {(formData.showGoal ?? false) && (
              <div className="campaign-goal-settings">
                <s-text-field
                  label={`Target Goal Amount (${currency})`}
                  value={String(formData.targetAmount || "")}
                  onChange={(e) =>
                    onFormChange({
                      targetAmount: e.currentTarget.value ? parseFloat(e.currentTarget.value) : 0,
                    })
                  }
                  autocomplete="off"
                  placeholder="e.g. 1000"
                />
                <s-text color="subdued">
                  The goal and progress bar will appear on the storefront and in the admin dashboard.
                </s-text>
              </div>
            )}
          </section>

          {/* Shopify shows the page's own Save button outside the app, where the
              chat guide can't point at it, so there is also one here. */}
          <div className="campaign-save-row">
            {saveError && <p role="alert">{saveError}</p>}
            <div data-guide="campaign-save">
              <s-button
                variant="primary"
                onClick={onSave}
                disabled={isSaving || !hasChanges}
              >
                {isSaving ? "Saving..." : hasChanges ? "Save Changes" : "No Changes"}
              </s-button>
            </div>
          </div>
      </div>

      <aside className="campaign-editor-preview">
        <CampaignPreview formData={formData} currency={currency} locale={locale} />
      </aside>

      <style>{`
        .campaign-save-row {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: flex-end;
          gap: 12px;
        }
        .campaign-save-row p {
          margin: 0;
          color: #a61b1b;
          font-size: 13px;
        }
        .campaign-editor-layout {
          display: grid;
          grid-template-columns: minmax(0, 1.65fr) minmax(300px, 0.85fr);
          align-items: start;
          gap: 24px;
          margin: 20px 0 40px;
        }
        .campaign-editor-main {
          display: grid;
          gap: 18px;
          min-width: 0;
        }
        .campaign-editor-card {
          display: grid;
          gap: 18px;
          min-width: 0;
          padding: 24px;
          border: 1px solid #e1e3e5;
          border-radius: 14px;
          background: #fff;
          box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
        }
        .campaign-editor-card-heading {
          display: grid;
          gap: 5px;
        }
        .campaign-editor-title,
        .campaign-editor-subtitle {
          margin: 0;
          color: #202223;
          font-size: 16px;
          font-weight: 650;
          line-height: 1.4;
        }
        .campaign-editor-subtitle {
          font-size: 14px;
        }
        .campaign-editor-help {
          margin: 0;
          color: #6d7175;
          font-size: 13px;
          line-height: 1.5;
        }
        .campaign-status-card {
          grid-template-columns: minmax(0, 1fr) auto auto;
          align-items: center;
          gap: 14px;
          padding: 18px 22px;
          background: #f9fafb;
        }
        .campaign-status-card > div {
          display: grid;
          gap: 3px;
        }
        .campaign-editor-field {
          display: grid;
          gap: 7px;
          min-width: 0;
          color: #303438;
          font-size: 13px;
          font-weight: 600;
        }
        .campaign-editor-field select,
        .campaign-editor-field input {
          box-sizing: border-box;
          width: 100%;
          min-height: 42px;
          padding: 9px 11px;
          border: 1px solid #8c9196;
          border-radius: 8px;
          background: #fff;
          color: #202223;
          font: inherit;
        }
        .campaign-optional {
          color: #8c9196;
          font-weight: 400;
        }
        .campaign-image-controls {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 16px;
          padding-top: 4px;
        }
        .campaign-image-actions {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-wrap: wrap;
        }
        .campaign-image-preview img {
          display: block;
          width: 100%;
          max-height: 260px;
          object-fit: cover;
          border-radius: 10px;
        }
        .campaign-date-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 16px;
        }
        .campaign-amounts-section {
          display: grid;
          gap: 12px;
        }
        .campaign-amount-chips {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          min-height: 34px;
        }
        .campaign-amount-chip {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          padding: 6px 8px 6px 12px;
          border: 1px solid #c9d8f0;
          border-radius: 999px;
          background: #f1f6ff;
          color: #285d9a;
          font-size: 13px;
          font-weight: 600;
        }
        .campaign-amount-chip button {
          display: grid;
          width: 20px;
          height: 20px;
          place-items: center;
          padding: 0;
          border: 0;
          border-radius: 50%;
          background: #e2ebf8;
          color: #285d9a;
          cursor: pointer;
        }
        .campaign-amount-chip button:hover {
          background: #d3e0f2;
        }
        .campaign-amount-chip svg {
          width: 12px;
          fill: currentColor;
        }
        .campaign-add-amount-row {
          display: grid;
          grid-template-columns: minmax(150px, 1fr) auto;
          align-items: end;
          gap: 10px;
          max-width: 460px;
        }
        .campaign-option-group {
          display: grid;
          gap: 12px;
          padding-top: 4px;
        }
        .campaign-plan-note {
          display: flex;
          align-items: center;
          gap: 7px;
          color: #6c4a79;
          font-size: 12px;
        }
        .campaign-goal-settings {
          display: grid;
          gap: 10px;
          max-width: 520px;
          padding: 16px;
          border: 1px solid #e1e3e5;
          border-radius: 10px;
          background: #f9fafb;
        }
        .campaign-editor-preview {
          position: sticky;
          top: 20px;
          min-width: 0;
        }
        @media (max-width: 1050px) {
          .campaign-editor-layout {
            grid-template-columns: minmax(0, 1fr);
          }
          .campaign-editor-preview {
            position: static;
          }
        }
        @media (max-width: 600px) {
          .campaign-editor-card {
            gap: 15px;
            padding: 18px;
          }
          .campaign-status-card {
            grid-template-columns: 1fr auto;
          }
          .campaign-status-card s-button {
            grid-column: 1 / -1;
            justify-self: start;
          }
          .campaign-date-grid {
            grid-template-columns: 1fr;
          }
          .campaign-image-controls {
            align-items: flex-start;
            flex-direction: column;
          }
          .campaign-add-amount-row {
            grid-template-columns: 1fr;
          }
        }
      `}</style>
    </div>
  );
}
