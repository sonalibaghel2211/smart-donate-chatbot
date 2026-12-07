declare module "*.css";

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
