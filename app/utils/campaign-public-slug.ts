/** A readable, stable storefront path for campaign links. */
export function campaignPublicSlug(slug: string | null | undefined, name: string, id: string) {
  const isUuid = Boolean(slug && /^[\da-f]{8}-[\da-f-]{27,}$/i.test(slug));
  if (slug && !isUuid) return slug;
  const titleSlug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "campaign";
  const uniqueSuffix = id.replace(/-/g, "").slice(0, 6).toLowerCase();
  return `${titleSlug}-${uniqueSuffix}`;
}
