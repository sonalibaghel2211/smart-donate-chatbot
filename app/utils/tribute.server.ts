const TRIBUTE_TYPES = new Set(["In Memory Of", "In Honor Of"]);

type Attribute = {
  name?: unknown;
  key?: unknown;
  value?: unknown;
};

export type TributeDetails = {
  tributeType: string | null;
  honoreeName: string | null;
  tributeMessage: string | null;
  donorName: string | null;
  isAnonymous: boolean;
};

export function readTributeDetails(
  lineProperties: Attribute[] = [],
  orderAttributes: Attribute[] = [],
): TributeDetails {
  const attributes = [...lineProperties, ...orderAttributes];
  const read = (names: string[]) => {
    const accepted = new Set(names.map((name) => name.toLowerCase()));
    const attribute = attributes.find((item) =>
      accepted.has(String(item.name ?? item.key ?? "").trim().toLowerCase()),
    );
    const value = attribute?.value;
    return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
      ? String(value).trim()
      : "";
  };

  const rawType = read(["Tribute Type"]);
  const tributeType = TRIBUTE_TYPES.has(rawType) ? rawType : null;
  const isAnonymous = ["true", "yes", "1"].includes(
    read(["Anonymous Donation", "Anonymous"]).toLowerCase(),
  );

  if (!tributeType) {
    return {
      tributeType: null,
      honoreeName: null,
      tributeMessage: null,
      donorName: null,
      isAnonymous: false,
    };
  }

  const honoreeName = read(["Honoree Name"]).slice(0, 191);
  if (!honoreeName) {
    return {
      tributeType: null,
      honoreeName: null,
      tributeMessage: null,
      donorName: null,
      isAnonymous: false,
    };
  }

  return {
    tributeType,
    honoreeName,
    tributeMessage: read(["Personal Message"]).slice(0, 2000) || null,
    donorName: isAnonymous ? null : read(["Donor Name"]).slice(0, 191) || null,
    isAnonymous,
  };
}
