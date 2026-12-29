// Each skill must work on its own, so it needs its own copy of the shared files.
// Edit the files in shared/, then run: node scripts/sync-shared.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
export const COPIES = {
  "html.mjs": ["launch-review/scripts/lib", "seo-readiness/scripts/lib"],
  "keys.mjs": ["launch-review/scripts/lib", "check-live-site/scripts/lib"],
  "robots.mjs": ["launch-review/scripts/lib", "seo-readiness/scripts/lib"],
  "seo-page.mjs": ["launch-review/scripts/lib", "seo-readiness/scripts/lib"],
  "target.mjs": ["test-user-access/scripts/lib", "load-test-and-cost/scripts/lib"]
};
export const copyOf = name => `// Copied from shared/${name} by scripts/sync-shared.mjs. Edit that file, not this one.\n${fs.readFileSync(path.join(root, "shared", name), "utf8")}`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [name, places] of Object.entries(COPIES)) for (const place of places) {
    fs.mkdirSync(path.join(root, "skills", place), { recursive: true });
    fs.writeFileSync(path.join(root, "skills", place, name), copyOf(name));
  }
}
