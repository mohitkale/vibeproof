// Finds the files to review. Only reads. Never runs git, follows links or runs project code.
import fs from "node:fs";
import path from "node:path";

const SKIP_DIRS = new Set([".git", "node_modules", "bower_components", "vendor", "dist", "build", "out", ".next", ".nuxt", ".output", ".svelte-kit", ".vercel", ".netlify", ".turbo", ".cache", "coverage", "__pycache__", ".venv", "venv", "env", "target", "Pods", ".gradle", ".expo", ".idea", ".vscode"]);
const TEXT = /\.(m?[jt]sx?|cjs|cts|vue|svelte|astro|html?|ejs|hbs|handlebars|njk|jinja2?|css|json|jsonc|sql|prisma|rules|py|rb|php|go|java|kt|cs|rs|toml|ya?ml|txt|md|mdx|xml|env|sh|graphql|ini|cfg|conf|pem|key)$/i;
const TEXT_NAMES = /^(\.env.*|Dockerfile.*|Containerfile|Procfile|\.gitignore|\.dockerignore|Gemfile|Pipfile|requirements.*\.txt|\.npmrc|yarn\.lock|_headers|_redirects)$/i;
export const LIMITS = { files: 6000, bytes: 512 * 1024, lockBytes: 20 * 1024 * 1024 };

// Turns .gitignore lines into a test. Later lines win, as in git.
export function ignoreRules(text, base = "") {
  return text.split(/\r?\n/).map(line => line.replace(/(?<!\\)\s+$/, "")).filter(line => line && !line.startsWith("#")).map(line => {
    const keep = line.startsWith("!");
    let glob = keep ? line.slice(1) : line;
    const dirOnly = glob.endsWith("/");
    glob = glob.replace(/\/$/, "");
    const anchored = glob.includes("/");
    glob = glob.replace(/^\//, "");
    const source = glob.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*\*\/|\/\*\*|\*+|\?/g, m => ({ "**/": "(?:.*/)?", "/**": "/.*", "?": "[^/]" })[m] || (m === "**" ? ".*" : "[^/]*"));
    let regex;
    try { regex = new RegExp(`^${anchored ? "" : "(?:.*/)?"}${source}$`); } catch { return null; }
    return { keep, dirOnly, regex, base };
  }).filter(Boolean);
}
const isIgnored = (rules, rel, dir) => {
  let ignored = false;
  for (const r of rules) {
    if (r.dirOnly && !dir) continue;
    if (r.base && !rel.startsWith(`${r.base}/`)) continue;
    if (r.regex.test(r.base ? rel.slice(r.base.length + 1) : rel)) ignored = !r.keep;
  }
  return ignored;
};

export function collect(root, tracked) {
  const files = [];
  const skipped = { large: [], links: 0, limit: false, ignored: [], repos: [] };
  const rules = [];
  const committed = new Set([...(tracked || [])].flatMap(f => f.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"))));
  const queue = [""];
  while (queue.length) {
    const dir = queue.shift();
    let entries = [];
    try { entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch { continue; }
    if (dir && entries.some(e => e.name === ".git") && !committed.has(dir)) { skipped.repos.push(dir); continue; }
    if (entries.some(e => e.name === ".gitignore" && e.isFile())) rules.push(...ignoreRules(fs.readFileSync(path.join(root, dir, ".gitignore"), "utf8"), dir));
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) { skipped.links++; continue; }
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        if (!committed.has(rel) && isIgnored(rules, rel, true)) skipped.ignored.push(rel);
        else queue.push(rel);
        continue;
      }
      if (!entry.isFile() || !(TEXT.test(entry.name) || TEXT_NAMES.test(entry.name))) continue;
      // Settings files with secrets are always read, also when git ignores them.
      if (!/^\.env/.test(entry.name) && !tracked?.has(rel) && isIgnored(rules, rel, false)) continue;
      if (files.length >= LIMITS.files) { skipped.limit = true; continue; }
      const isLock = /^(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(entry.name);
      const { size } = fs.statSync(path.join(root, rel));
      if (size > (isLock ? LIMITS.lockBytes : LIMITS.bytes)) { skipped.large.push(rel); continue; }
      const text = fs.readFileSync(path.join(root, rel), "utf8");
      if (text.includes("\0")) continue;
      files.push({ path: rel, text, isLock });
    }
  }
  return { files, skipped };
}

// Reads the list of committed files straight from .git/index. Running git here would
// let a hostile project run its own programs through its git settings.
export function trackedFiles(root) {
  let dir = root;
  for (let up = 0; up < 12; up++) {
    const git = path.join(dir, ".git");
    if (fs.existsSync(git)) {
      try {
        let gitDir = git;
        if (fs.statSync(git).isFile()) gitDir = path.resolve(dir, fs.readFileSync(git, "utf8").replace(/^gitdir:\s*/, "").trim());
        const prefix = path.relative(dir, root).split(path.sep).join("/");
        const all = parseIndex(fs.readFileSync(path.join(gitDir, "index")));
        return all && new Set(all.filter(f => !prefix || f.startsWith(`${prefix}/`)).map(f => (prefix ? f.slice(prefix.length + 1) : f)));
      } catch { return null; }
    }
    if (path.dirname(dir) === dir) break;
    dir = path.dirname(dir);
  }
  return null;
}

export function parseIndex(buffer) {
  if (buffer.toString("latin1", 0, 4) !== "DIRC") return null;
  const version = buffer.readUInt32BE(4);
  const count = buffer.readUInt32BE(8);
  if (version < 2 || version > 4) return null;
  const names = [];
  let at = 12;
  let previous = Buffer.alloc(0);
  for (let i = 0; i < count; i++) {
    const start = at;
    const extended = version >= 3 && buffer.readUInt16BE(at + 60) & 0x4000;
    at += extended ? 64 : 62;
    let strip = 0;
    if (version === 4) {
      let byte = buffer[at++];
      strip = byte & 0x7f;
      while (byte & 0x80) { byte = buffer[at++]; strip = ((strip + 1) << 7) | (byte & 0x7f); }
    }
    const end = buffer.indexOf(0, at);
    let name = buffer.subarray(at, end);
    if (version === 4) name = Buffer.concat([previous.subarray(0, previous.length - strip), name]);
    names.push(name.toString("utf8"));
    previous = name;
    at = version === 4 ? end + 1 : start + ((end - start + 8) & ~7);
  }
  return names;
}
