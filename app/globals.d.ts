declare module "*.css";

interface Window {
  Tawk_API?: {
    hideWidget?: () => void;
    maximize?: () => void;
    onLoad?: () => void;
  };
  Tawk_LoadStart?: Date;
}

declare module "qrcode" {
  type QRCodeOptions = {
    width?: number;
    margin?: number;
    errorCorrectionLevel?: "L" | "M" | "Q" | "H";
  };
  const QRCode: {
    toDataURL(value: string, options?: QRCodeOptions): Promise<string>;
  };
  export default QRCode;
}

declare namespace JSX {
  interface IntrinsicElements {
    [elemName: string]: any;
  }
}
