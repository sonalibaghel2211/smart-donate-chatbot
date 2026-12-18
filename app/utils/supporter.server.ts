type Attribute = {
  name?: unknown;
  key?: unknown;
  value?: unknown;
};

export type SupporterDetails = {
  supporterName: string | null;
  supporterMessage: string | null;
  isSupporterAnonymous: boolean;
  supporterWallConsent: boolean;
};

export function readSupporterDetails(
  lineProperties: Attribute[] = [],
  orderAttributes: Attribute[] = [],
): SupporterDetails {
  const attributes = [...lineProperties, ...orderAttributes];
  const read = (name: string) => {
    const attribute = attributes.find(
      (item) => String(item.name ?? item.key ?? "").trim().toLowerCase() === name.toLowerCase(),
    );
    const value = attribute?.value;
    return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
      ? String(value).trim()
      : "";
  };
  const hidden = ["true", "yes", "1"].includes(read("Anonymous on Supporter Wall").toLowerCase());
  const supporterWallConsent = ["true", "yes", "1"].includes(read("Supporter Wall Consent").toLowerCase());

  return {
    supporterName: read("Supporter Name").slice(0, 191) || null,
    supporterMessage: read("Supporter Message").slice(0, 500) || null,
    isSupporterAnonymous: hidden,
    supporterWallConsent,
  };
}
