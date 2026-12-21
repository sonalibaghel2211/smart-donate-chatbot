/**
 * The Shopify apps that share this support inbox. They are listed in the
 * SUPPORT_PROJECTS environment variable; see docs/support-projects.md.
 */
export const DEFAULT_PROJECT_ID = "smart-donate";

export type SupportProject = { id: string; name: string; color: string };
type ConfiguredProject = SupportProject & { keyHash?: string };

const DEFAULT_PROJECT: ConfiguredProject = { id: DEFAULT_PROJECT_ID, name: "Smart Donate", color: "#6C4A79" };
const FALLBACK_COLOR = "#5B6470";
export const PROJECT_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

export function parseSupportProjects(value: string | undefined): ConfiguredProject[] {
  let entries: unknown = [];
  try {
    entries = value?.trim() ? JSON.parse(value) : [];
  } catch {
    console.error("[support-projects] SUPPORT_PROJECTS is not valid JSON.");
  }
  const projects = new Map([[DEFAULT_PROJECT.id, DEFAULT_PROJECT]]);
  for (const entry of Array.isArray(entries) ? entries : []) {
    const { id, name, color, keyHash } = (entry ?? {}) as Record<string, unknown>;
    if (typeof id !== "string" || !PROJECT_ID_PATTERN.test(id) || typeof name !== "string" || !name.trim()) {
      console.error("[support-projects] Skipped a project without a valid id and name.");
      continue;
    }
    projects.set(id, {
      id,
      name: name.trim().slice(0, 60),
      color: typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color) ? color : FALLBACK_COLOR,
      ...(typeof keyHash === "string" && /^[0-9a-f]{64}$/.test(keyHash) ? { keyHash } : {}),
    });
  }
  return [...projects.values()];
}

function configured() {
  return parseSupportProjects(process.env.SUPPORT_PROJECTS);
}

/** Never includes key hashes, so the result can be sent to agents. */
export function supportProjects(): SupportProject[] {
  return configured().map(({ id, name, color }) => ({ id, name, color }));
}

/** A project removed from the settings still labels its older conversations. */
export function supportProject(id: string): SupportProject {
  return supportProjects().find((project) => project.id === id) ?? { id, name: id, color: FALLBACK_COLOR };
}

export function supportProjectByKeyHash(hash: string, equal: (left: string, right: string) => boolean) {
  return configured().find(({ keyHash }) => keyHash && equal(keyHash, hash)) ?? null;
}
