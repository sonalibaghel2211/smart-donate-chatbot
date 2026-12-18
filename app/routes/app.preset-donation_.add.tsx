import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useNavigate, data, useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { setupSellingPlans } from "../models/recurring.server";
import AddCampaign, { type CampaignFormData } from "../components/AddCampaign";
import { useState, useEffect } from "react";
import { PLAN_FEATURES, type PlanType } from "../utils/features";
import { parseCampaignDate } from "../utils/campaign-dates";
import { getShopFormatSettings } from "../utils/shop-format.server";
import { getReadyShopifyImageUrl } from "../utils/shopify-media.server";

/**
 * Upload a base64 data URL image to a Shopify product using the Staged Uploads API.
 * Returns the Shopify media GID on success, or null on failure (non-fatal).
 */
async function uploadImageToShopifyProduct(
  admin: any,
  productId: string,
  base64DataUrl: string,
): Promise<string | null> {
  try {
    // Parse the data URL: "data:<mime>;base64,<data>"
    const match = base64DataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (!match) {
      console.warn("Image upload skipped: invalid data URL format");
      return null;
    }
    const mimeType = match[1]; // e.g. "image/jpeg"
    const base64Data = match[2];
    const imageBuffer = Buffer.from(base64Data, "base64");
    const fileSize = imageBuffer.byteLength;
    const fileName = `campaign-image.${mimeType.split("/")[1] || "jpg"}`;



    // Step A: Request a staged upload URL from Shopify
    const stageRes = await admin.graphql(
      `#graphql
      mutation stagedUploadsCreate($input: [StagedUploadInput!]!) {
        stagedUploadsCreate(input: $input) {
          stagedTargets {
            url
            resourceUrl
            parameters { name value }
          }
          userErrors { field message }
        }
      }`,
      {
        variables: {
          input: [
            {
              resource: "PRODUCT_IMAGE",
              filename: fileName,
              mimeType,
              fileSize: String(fileSize),
              httpMethod: "POST",
            },
          ],
        },
      },
    );
    const stageJson: any = await stageRes.json();
    const stageErrors = stageJson.data?.stagedUploadsCreate?.userErrors || [];
    if (stageErrors.length > 0 || !stageJson.data?.stagedUploadsCreate?.stagedTargets?.length) {
      console.warn("Staged upload creation failed:", stageErrors);
      return null;
    }

    const target = stageJson.data.stagedUploadsCreate.stagedTargets[0];
    const uploadUrl: string = target.url;
    const resourceUrl: string = target.resourceUrl;
    const params: { name: string; value: string }[] = target.parameters || [];



    // Step B: Upload the image bytes using multipart/form-data to the staged URL
    const formPayload = new FormData();
    params.forEach(({ name, value }) => formPayload.append(name, value));
    formPayload.append(
      "file",
      new Blob([imageBuffer], { type: mimeType }),
      fileName,
    );

    const uploadRes = await fetch(uploadUrl, { method: "POST", body: formPayload });
    if (!uploadRes.ok) {
      const uploadErr = await uploadRes.text();
      console.warn("Staged upload PUT failed:", uploadRes.status, uploadErr);
      return null;
    }


    // Step C: Attach the uploaded image to the product as media
    const mediaRes = await admin.graphql(
      `#graphql
      mutation productCreateMedia($productId: ID!, $media: [CreateMediaInput!]!) {
        productCreateMedia(productId: $productId, media: $media) {
          media { ... on MediaImage { id image { url } } }
          mediaUserErrors { field message }
          product { id }
        }
      }`,
      {
        variables: {
          productId,
          media: [
            {
              originalSource: resourceUrl,
              mediaContentType: "IMAGE",
              alt: "Campaign image",
            },
          ],
        },
      },
    );
    const mediaJson: any = await mediaRes.json();
    const mediaErrors = mediaJson.data?.productCreateMedia?.mediaUserErrors || [];
    if (mediaErrors.length > 0) {
      console.warn("productCreateMedia errors:", mediaErrors);
      return null;
    }
    const mediaId: string | undefined =
      mediaJson.data?.productCreateMedia?.media?.[0]?.id;
    if (!mediaId) {
      console.warn("Shopify did not return a campaign image media ID.");
      return null;
    }

    // Shopify processes media asynchronously, so fetch the CDN URL only when ready.
    return await getReadyShopifyImageUrl(admin, mediaId);
  } catch (err) {
    console.warn("uploadImageToShopifyProduct threw (non-fatal):", err);
    return null;
  }
}

const initialFormData: CampaignFormData = {
  name: "",
  description: "",
  category: "Other",
  imageUrl: "",
  videoUrl: "",
  enabled: true,

  displayStyle: "tabs",
  donationAmounts: [
    "0.01",
    "0.10",
    "1.00",
    "10.00",
    "100.00",
    "1000.00",
    "10",
    "20",
    "30",
    "40",
  ],
  allowOtherAmount: true,
  otherAmountTitle: "Other",
  isRecurringEnabled: false,
  targetAmount: 0,
  showGoal: false,
  startDate: "",
  endDate: "",
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  const [shopFormat, planSubscription, campaignCount] = await Promise.all([
    getShopFormatSettings(admin, request),
    prisma.planSubscription.findUnique({ where: { shop } }),
    prisma.campaign.count({ where: { shop } }),
  ]);
  const { currency, locale } = shopFormat;

  const currentPlan = (planSubscription?.plan || "basic") as PlanType;
  const planFeatures = PLAN_FEATURES[currentPlan] || PLAN_FEATURES.basic;
  const maxCampaigns = planFeatures.maxCampaigns;
  const canCreateCampaign = maxCampaigns === null || campaignCount < maxCampaigns;
  const canUseRecurringDonations = planFeatures.canUseRecurringDonations;

  return {
    currency,
    locale,
    canCreateCampaign,
    canUseRecurringDonations,
    currentPlan,
  };
};

/**
 * Removes a campaign whose setup failed, so it doesn't stay in the list or use
 * up the plan's campaign limit. Never throws: the original error matters more.
 */
async function removeUnfinishedCampaign(
  admin: any,
  campaignId: string,
  shopifyProductId?: string,
) {
  if (shopifyProductId) {
    try {
      const response = await admin.graphql(
        `#graphql
        mutation deleteUnfinishedProduct($input: ProductDeleteInput!) {
          productDelete(input: $input) {
            deletedProductId
            userErrors { field message }
          }
        }`,
        { variables: { input: { id: shopifyProductId } } },
      );
      const json: any = await response.json();
      const errors = json.errors ?? json.data?.productDelete?.userErrors ?? [];
      if (errors.length > 0) {
        console.error("Could not delete the unfinished product:", errors);
      }
    } catch (error) {
      console.error("Could not delete the unfinished product:", error);
    }
  }
  try {
    await prisma.campaign.delete({ where: { id: campaignId } });
  } catch (error) {
    console.error("Could not remove the unfinished campaign:", error);
  }
}

export const action = async ({ request }: ActionFunctionArgs) => {
  // Undoes whatever has been created so far, if a later step fails.
  let undoCreate = async () => {};

  try {
    const { session, admin } = await authenticate.admin(request);
    const formData = await request.formData();
    const shop = session?.shop;
    if (!shop) {
      return data({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    // ── Server-side plan enforcement ──────────────────────────────────────
    const planSubscription = await prisma.planSubscription.findUnique({ where: { shop } });
    const currentPlan = (planSubscription?.plan || "basic") as PlanType;
    const planFeatures = PLAN_FEATURES[currentPlan] || PLAN_FEATURES.basic;

    // Check campaign limit
    const maxCampaigns = planFeatures.maxCampaigns;
    if (maxCampaigns !== null) {
      const existingCount = await prisma.campaign.count({ where: { shop } });
      if (existingCount >= maxCampaigns) {
        return data(
          { success: false, error: `Campaign limit reached for your ${currentPlan.charAt(0).toUpperCase() + currentPlan.slice(1)} plan. Please upgrade to create more campaigns.` },
          { status: 403 },
        );
      }
    }

    // Safeguard against null values from formData to prevent Prisma 'Invalid invocation' crashes
    const name = (formData.get("name") as string) || "";
    const description = (formData.get("description") as string) || "";
    const category = (formData.get("category") as string) || "Other";
    let startDate: Date | null;
    let endDate: Date | null;
    try {
      startDate = parseCampaignDate(formData.get("startDate"));
      endDate = parseCampaignDate(formData.get("endDate"), true);
    } catch (error) {
      return data(
        { success: false, error: error instanceof Error ? error.message : "Invalid campaign dates." },
        { status: 400 },
      );
    }
    if (startDate && endDate && startDate > endDate) {
      return data(
        { success: false, error: "The campaign end date must be on or after the start date." },
        { status: 400 },
      );
    }
    const imageUrl = (formData.get("imageUrl") as string) || "";
    const videoUrl = (formData.get("videoUrl") as string) || "";
    const enabled = formData.get("enabled") === "true";
    const displayStyle = (formData.get("displayStyle") as string) || "tabs";
    const donationAmountsRaw = (formData.get("donationAmounts") as string) || "[]";
    const allowOtherAmount = formData.get("allowOtherAmount") === "true";
    const otherAmountTitle = (formData.get("otherAmountTitle") as string) || "Other";
    const showGoal = formData.get("showGoal") === "true";
    const rawTargetAmount = formData.get("targetAmount");
    const targetAmount = rawTargetAmount === null || String(rawTargetAmount).trim() === ""
      ? 0
      : Number(String(rawTargetAmount).trim());
    if (!Number.isFinite(targetAmount) || targetAmount < 0 || (showGoal && targetAmount <= 0)) {
      return data(
        { success: false, error: showGoal ? "Goal target amount must be greater than zero." : "Target amount cannot be negative." },
        { status: 400 },
      );
    }
    // Force-disable recurring if plan doesn't allow it
    const isRecurringEnabled = planFeatures.canUseRecurringDonations
      ? formData.get("isRecurringEnabled") === "true"
      : false;

    if (!name || !description) {
      return data(
        { success: false, error: "Name and description are required" },
        { status: 400 },
      );
    }
    const shopFormat = await getShopFormatSettings(admin, request);
    const moneyFormatter = new Intl.NumberFormat(shopFormat.locale, {
        style: 'currency',
        currency: shopFormat.currency,
    });


    let parsedAmounts: string[] = [];
    try {
      parsedAmounts = JSON.parse(donationAmountsRaw);
    } catch (e) {
      console.error("JSON parsing failed for donationAmounts:", donationAmountsRaw);
      return data({ success: false, error: "Invalid donation amounts format" }, { status: 400 });
    }

    const formattedSet = new Set<string>();
    const hasInvalidAmount = parsedAmounts.some((amount) => {
      const val = Number(String(amount).trim());
      return !Number.isFinite(val) || val <= 0;
    });
    if (hasInvalidAmount) {
      return data(
        { success: false, error: "All donation amounts must be positive numbers greater than zero." },
        { status: 400 },
      );
    }
    parsedAmounts = parsedAmounts.filter((amount) => {
      const val = parseFloat(amount);
      if (!Number.isFinite(val) || val <= 0) return false;
      const formatted = moneyFormatter.format(val);
      if (formattedSet.has(formatted)) return false;
      formattedSet.add(formatted);
      return true;
    });

    if (parsedAmounts.length === 0) {
      return data(
        { success: false, error: "At least one donation amount is required" },
        { status: 400 },
      );
    }


    let campaign: Awaited<ReturnType<typeof prisma.campaign.create>>;
    try {
      // Using 'as any' to bypass the 'category' property existence lint issue
      const baseSlug = name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "campaign";
      const slug = `${baseSlug}-${crypto.randomUUID().slice(0, 8)}`;
      campaign = await prisma.campaign.create({
        data: {
          name,
          description,
          // Never store multi-MB base64 blobs in DB; uploaded to Shopify CDN below.
          imageUrl: imageUrl.startsWith("data:") ? "" : imageUrl,
          videoUrl: videoUrl || null,
          slug,
          enabled,
          category,
          displayStyle,
          donationAmounts: donationAmountsRaw,
          allowOtherAmount,
          otherAmountTitle,
          shop,
          shopifyVariantIds: "[]",
          isRecurringEnabled,
          targetAmount,
          showGoal,
          startDate,
          endDate,
        },
      });

    } catch (dmError: any) {
      console.error("CRITICAL PRISMA FAILURE:", dmError);
      return data({
        success: false,
        error: `Database save failed: ${dmError.message}`
      }, { status: 500 });
    }
    undoCreate = () => removeUnfinishedCampaign(admin, campaign.id);

    const productResponse = await admin.graphql(
      `#graphql
      mutation CreateProduct($input: ProductInput!) {
        productCreate(input: $input) {
          product {
            id
            title
          }
          userErrors {
            field
            message
          }
        }
      }`,
      {
        variables: {
          input: {
            title: name,
            descriptionHtml: `<p>${description}</p>`,
            status: enabled ? "ACTIVE" : "DRAFT",
            productType: "donation",
            // Omitting 'category' intentionally — Shopify treats omitted/null
            // category as "Uncategorized", which is the desired behaviour.
            tags: ["donation", "preset-donation"],
            vendor: "Donation App",
          },
        },
      },
    );

    const productJson: any = await productResponse.json();


    if (productJson.errors || (productJson.data?.productCreate?.userErrors || []).length > 0) {
      const errorMsg = productJson.errors?.[0]?.message || productJson.data?.productCreate?.userErrors?.[0]?.message || "Shopify product create failed";
      console.error("Shopify Creation Error:", errorMsg);
      await undoCreate();
      return data({ success: false, error: errorMsg }, { status: 500 });
    }

    const shopifyProductId = productJson.data.productCreate.product.id;
    undoCreate = () => removeUnfinishedCampaign(admin, campaign.id, shopifyProductId);


    // Shopify may auto-assign a taxonomy category on creation based on the
    // product title / productType. We explicitly unset it (= Uncategorized)
    // with a follow-up productUpdate setting category to null.
    try {
      const uncatResponse = await admin.graphql(
        `#graphql
        mutation productUpdate($input: ProductInput!) {
          productUpdate(input: $input) {
            product { id category { id name } }
            userErrors { field message }
          }
        }`,
        {
          variables: {
            input: {
              id: shopifyProductId,
              category: null,
            },
          },
        },
      );
      const uncatJson: any = await uncatResponse.json();
      const uncatErrors = uncatJson.data?.productUpdate?.userErrors || [];
      if (uncatErrors.length > 0) {
        console.warn("Could not unset category (non-fatal):", uncatErrors);
      }
    } catch (uncatErr) {
      // Non-fatal — product still created successfully without explicit category
      console.warn("Category update failed (non-fatal):", uncatErr);
    }




    if (imageUrl && imageUrl.startsWith("data:")) {
      const cdnUrl = await uploadImageToShopifyProduct(admin, shopifyProductId, imageUrl);
      if (cdnUrl) {
        // Replace the base64 in the DB with the lightweight Shopify CDN URL
        await prisma.campaign.update({
          where: { id: campaign.id },
          data: { imageUrl: cdnUrl },
        });

      } else {
        console.warn("Campaign image upload failed (non-fatal) — product created without image.");
      }
    }



    const finalAmounts = [...new Set([...parsedAmounts, "1.00"])];
    const variantsInput = finalAmounts.map((amount) => ({
      price: parseFloat(amount).toFixed(2),
      inventoryPolicy: "CONTINUE",
      inventoryItem: {
        tracked: false,
        requiresShipping: false,
      },
      optionValues: [
        {
          optionName: "Title",
          name: moneyFormatter.format(parseFloat(amount)),
        },
      ],
    }));

    const variantResponse = await admin.graphql(
      `#graphql
      mutation ProductVariantsBulkCreate($productId: ID!, $strategy: ProductVariantsBulkCreateStrategy, $variants: [ProductVariantsBulkInput!]!) {
        productVariantsBulkCreate(productId: $productId, strategy: $strategy, variants: $variants) {
          productVariants { id }
          userErrors { field message }
        }
      }`,
      {
        variables: {
          productId: shopifyProductId,
          strategy: "REMOVE_STANDALONE_VARIANT",
          variants: variantsInput,
        },
      },
    );

    const variantJson: any = await variantResponse.json();
    const variantUserErrors = variantJson.data?.productVariantsBulkCreate?.userErrors || [];
    if (variantUserErrors.length > 0) {
      console.error("Variant Errors:", variantUserErrors);
      await undoCreate();
      return data({ success: false, error: variantUserErrors[0].message }, { status: 500 });
    }

    // Re-fetch variants with their prices to build an order-guaranteed mapping.
    // Shopify does NOT guarantee productVariantsBulkCreate returns variants
    // in the same order as the input array, so we must sort by price.
    const refetchRes = await admin.graphql(
      `#graphql
      query getVariantPrices($id: ID!) {
        product(id: $id) {
          variants(first: 50) {
            nodes { id price }
          }
        }
      }`,
      { variables: { id: shopifyProductId } }
    );
    const refetchJson: any = await refetchRes.json();
    const fetchedVariants: { id: string; price: string }[] =
      refetchJson.data?.product?.variants?.nodes || [];

    // Build price -> variantId lookup (formatted to 2 decimal places)
    const priceToVariantId: Record<string, string> = {};
    fetchedVariants.forEach((v) => {
      priceToVariantId[parseFloat(v.price).toFixed(2)] = v.id;
    });

    // Re-order variantIds to match finalAmounts order
    const variantIds: string[] = finalAmounts.map((amt) => {
      const key = parseFloat(String(amt)).toFixed(2);
      return priceToVariantId[key] || "";
    }).filter(Boolean);




    try {
      const pubResponse = await admin.graphql(
        `#graphql
        query getPublications {
          publications(first: 50) {
            edges {
              node {
                id
                name
              }
            }
          }
        }`
      );
      const pubJson = await pubResponse.json();
      const allPubs = pubJson.data?.publications?.edges || [];
      const onlineStorePub = allPubs.find(
        (edge: any) => edge.node.name === "Online Store"
      )?.node;

      if (onlineStorePub?.id) {

        const publishResponse = await admin.graphql(
          `#graphql
          mutation publishProduct($id: ID!, $input: [PublicationInput!]!) {
            publishablePublish(id: $id, input: $input) {
              publishable {
                availablePublicationsCount {
                  count
                }
              }
              userErrors {
                field
                message
              }
            }
          }`,
          {
            variables: {
              id: shopifyProductId,
              input: [{ publicationId: onlineStorePub.id }],
            },
          }
        );
        const publishJson: any = await publishResponse.json();
        const publishErrors = publishJson.data?.publishablePublish?.userErrors || [];
        if (publishJson.errors || publishErrors.length > 0) {
          console.error("Errors publishing product:", publishJson.errors || publishErrors);
        }
      } else {
        console.error("Could not find Online Store publication channel in: ", JSON.stringify(allPubs));
      }
    } catch (err) {
      console.error("Failed to publish product:", err);
    }


    await prisma.campaign.update({
      where: { id: campaign.id },
      data: {
        shopifyProductId,
        shopifyVariantIds: JSON.stringify(variantIds),
        donationAmounts: JSON.stringify(finalAmounts),
      },
    });
    undoCreate = async () => {};

    if (isRecurringEnabled) {
      try {
        await setupSellingPlans(admin, session.shop, shopifyProductId);
      } catch (setupErr) {
        console.warn("Error setting up recurring plans (non-fatal):", setupErr);
      }
    }



    return data({
      success: true,
      campaignId: campaign.id,
      shopifyProductId,
      variantCount: variantIds.length,
    });
  } catch (error) {
    await undoCreate();
    console.error("=== ERROR IN CAMPAIGN CREATION ===");
    console.error("Error type:", typeof error);
    console.error("Error:", error);

    let errorMessage = "An error occurred. Please try again.";

    if (error instanceof Error) {
      errorMessage = error.message || errorMessage;
      console.error("Error message:", error.message);
      console.error("Error stack:", error.stack);
    } else if (typeof error === "string") {
      errorMessage = error || errorMessage;
    } else if (error && typeof error === "object") {
      console.error("Error object:", JSON.stringify(error, null, 2));
    }

    return data({ success: false, error: errorMessage }, { status: 500 });
  }
};

export default function AddCampaignPage() {
  const { currency, locale, canCreateCampaign, canUseRecurringDonations, currentPlan } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const fetcher = useFetcher<{ success?: boolean; error?: string }>();
  const [formData, setFormData] = useState<CampaignFormData>(initialFormData);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<boolean>(false);
  const [isDirty, setIsDirty] = useState(false);
  const isSubmitting = fetcher.state === "submitting";

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data) {
      if (fetcher.data.success) {
        setSubmitSuccess(true);
        setSubmitError(null);
        setIsDirty(false);
        navigate("/app/preset-donation");
      } else {
        setSubmitError(
          fetcher.data.error || "An error occurred. Please try again.",
        );
        setSubmitSuccess(false);
      }
    }
  }, [fetcher.state, fetcher.data, navigate]);

  const handleFormChange = (changes: Partial<CampaignFormData>) => {
    setFormData((prev) => ({ ...prev, ...changes }));
    setIsDirty(true);
    if (submitError) setSubmitError(null);
  };

  const handleSave = () => {
    if (!formData.name.trim()) {
      setSubmitError("Please enter a campaign title");
      return;
    }
    if (!formData.description.trim()) {
      setSubmitError("Please enter a campaign description");
      return;
    }
    if (formData.donationAmounts.length === 0) {
      setSubmitError("Please add at least one donation amount");
      return;
    }

    setSubmitError(null);
    setSubmitSuccess(false);

    const formDataToSubmit = new FormData();
    formDataToSubmit.append("name", formData.name);
    formDataToSubmit.append("description", formData.description);
    formDataToSubmit.append("category", formData.category);
    formDataToSubmit.append("imageUrl", formData.imageUrl);
    formDataToSubmit.append("videoUrl", formData.videoUrl || "");
    formDataToSubmit.append("enabled", String(formData.enabled));
    formDataToSubmit.append("displayStyle", formData.displayStyle);
    formDataToSubmit.append(
      "donationAmounts",
      JSON.stringify(formData.donationAmounts),
    );
    formDataToSubmit.append(
      "allowOtherAmount",
      String(formData.allowOtherAmount),
    );
    formDataToSubmit.append("otherAmountTitle", formData.otherAmountTitle);
    formDataToSubmit.append("isRecurringEnabled", String(formData.isRecurringEnabled));
    formDataToSubmit.append("showGoal", String(formData.showGoal ?? false));
    formDataToSubmit.append("targetAmount", String(formData.targetAmount || 0));
    formDataToSubmit.append("startDate", formData.startDate || "");
    formDataToSubmit.append("endDate", formData.endDate || "");

    fetcher.submit(formDataToSubmit, { method: "post" });
  };

  const handleCancel = () => {
    navigate("/app/preset-donation");
  };

  return (
    <s-page heading="Add Campaign">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={handleSave}
        disabled={isSubmitting || !isDirty}
      >
        {isSubmitting ? "Saving..." : (isDirty ? "Save Changes" : "No Changes")}
      </s-button>
      <s-button
        slot="secondary-action"
        onClick={handleCancel}
        disabled={isSubmitting}
      >
        Cancel
      </s-button>

      {submitSuccess && (
        <div style={{ marginBottom: '16px' }}>
          <s-banner tone="success">
            <s-paragraph>
              Campaign created successfully! Redirecting...
            </s-paragraph>
          </s-banner>
        </div>
      )}

      {submitError && (
        <div style={{ marginBottom: '16px' }}>
          <s-banner tone="critical">
            <s-paragraph>{submitError}</s-paragraph>
          </s-banner>
        </div>
      )}

      {!canCreateCampaign ? (
        <div style={{ padding: "40px 20px", textAlign: "center" }}>
          <div style={{ fontSize: "48px", marginBottom: "16px" }}>⚡</div>
          <h2 style={{ fontSize: "20px", fontWeight: 700, color: "#1a1c1d", marginBottom: "8px" }}>Campaign Limit Reached</h2>
          <p style={{ fontSize: "14px", color: "#6d7175", marginBottom: "24px", maxWidth: "400px", margin: "0 auto 24px" }}>
            Your <strong>{currentPlan.charAt(0).toUpperCase() + currentPlan.slice(1)}</strong> plan allows only 1 campaign. Upgrade to unlock unlimited campaigns.
          </p>
          <button
            onClick={() => navigate("/app/pricing")}
            style={{ padding: "12px 28px", background: "#6C4A79", color: "#fff", border: "none", borderRadius: "10px", fontWeight: 700, fontSize: "14px", cursor: "pointer" }}
          >
            Upgrade Plan
          </button>
        </div>
      ) : (
        <div style={{ marginTop: '16px' }}>
          <AddCampaign formData={formData} onFormChange={handleFormChange} currency={currency} locale={locale} canUseRecurringDonations={canUseRecurringDonations} onSave={handleSave} isSaving={isSubmitting} hasChanges={isDirty} saveError={submitError} />
        </div>
      )}
    </s-page>
  );
}
