const MEDIA_READY_ATTEMPTS = 15;
const MEDIA_POLL_INTERVAL_MS = 1_000;

export async function getReadyShopifyImageUrl(
  admin: any,
  mediaId: string,
): Promise<string | null> {
  for (let attempt = 0; attempt < MEDIA_READY_ATTEMPTS; attempt += 1) {
    const response = await admin.graphql(
      `#graphql
      query GetCampaignImage($id: ID!) {
        node(id: $id) {
          ... on MediaImage {
            fileStatus
            image { url }
          }
        }
      }`,
      { variables: { id: mediaId } },
    );
    const result: any = await response.json();

    if (result.errors?.length) {
      throw new Error("Shopify failed to check campaign image processing status");
    }

    const image = result.data?.node;
    if (image?.fileStatus === "FAILED") {
      throw new Error("Shopify could not process the campaign image");
    }
    if (image?.fileStatus === "READY" && image.image?.url) {
      return image.image.url;
    }

    if (attempt < MEDIA_READY_ATTEMPTS - 1) {
      await new Promise((resolve) => setTimeout(resolve, MEDIA_POLL_INTERVAL_MS));
    }
  }

  console.warn("Shopify campaign image is still processing after the upload wait period.");
  return null;
}
