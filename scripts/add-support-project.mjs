// Prints the SUPPORT_PROJECTS entry and secret key for another Shopify app.
// Usage: npm run support:project -- "App name" "#1F6FEB"
import { createHash, randomBytes } from "node:crypto";

const [name, color = "#1F6FEB"] = process.argv.slice(2);
const id = name?.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-$/, "");
if (!id || !/^#[0-9a-f]{6}$/i.test(color)) {
  console.error('Usage: npm run support:project -- "App name" "#1F6FEB"');
  process.exit(1);
}
const key = `spk_${randomBytes(32).toString("base64url")}`;
const keyHash = createHash("sha256").update(key).digest("hex");
console.log(`Add this entry to the SUPPORT_PROJECTS list on the support server:

${JSON.stringify({ id, name, color, keyHash })}

Save this key in ${name}'s server settings. It is shown once and must stay out of browser code:

${key}
`);
