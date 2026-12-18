import QRCode from "qrcode";

export async function generateCampaignQrDataUrl(url: string, width = 720) {
  try {
    return await QRCode.toDataURL(url, {
      width,
      margin: 2,
      errorCorrectionLevel: "H",
    });
  } catch (error) {
    console.error("Could not generate campaign QR code", error);
    return "";
  }
}
