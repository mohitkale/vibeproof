import { builtinModules } from "node:module";
import path from "node:path";
import { lineAt } from "./source.mjs";

export function dependencies(project, add) {
  const { manifests, files } = project;
  const lockNames = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/;
  const hasLock = files.some(f => lockNames.test(f.path)) || (project.tracked && [...project.tracked].some(f => lockNames.test(f)));
  const aliases = new Set();
  for (const file of project.find(/(^|\/)[tj]sconfig[^/]*\.json$/)) for (const m of file.text.matchAll(/"([^"*]+)\/?\*?"\s*:\s*\[/g)) aliases.add(m[1].replace(/\/$/, ""));

  for (const { file, json } of manifests) {
    const list = Object.entries({ ...json.dependencies, ...json.devDependencies });
    const loose = list.filter(([, v]) => v === "*" || v === "latest" || v === "");
    if (loose.length) add({
      rule: "any-version", area: "dependencies", severity: "worth", confidence: "sure", file: file.path, line: lineAt(file.text, Math.max(0, file.text.indexOf(`"${loose[0][0]}"`))),
      title: `${loose.length === 1 ? `The package "${loose[0][0]}" accepts` : `${loose.length} packages accept`} any version`,
      risk: "A new release can break your app, or bring in bad code, without a change on your side.",
      fix: "Write the version you tested, and commit the lock file.", verify: "package.json has a version number for every package."
    });
  }
  const main = manifests.find(m => m.dir === ".") || manifests[0];
  if (main && !hasLock && Object.keys({ ...main.json.dependencies, ...main.json.devDependencies }).length) add({
    rule: "no-lock-file", area: "dependencies", severity: "worth", confidence: "sure", file: main.file.path, line: 1,
    title: "There is no lock file", risk: "Your live site can get other package versions than the ones you tested.",
    fix: "Run your package manager's install once and commit the lock file it writes.", verify: "The lock file is in git, and the host installs with it (for example `npm ci`)."
  });

  // Packages the code uses but nobody declared. AI tools sometimes invent package names.
  if (!manifests.length) return;
  const known = new Set([...builtinModules, ...project.deps, ...manifests.map(m => m.json.name).filter(Boolean)]);
  const topDirs = new Set(files.map(f => f.path.split("/")[0]));
  const seen = new Set();
  for (const file of project.code.filter(f => f.lang === "js" && !/(^|\/)supabase\/functions\//.test(f.path))) {
    for (const m of file.code.matchAll(/(?:^|\n)\s*import\s+(type\s+)?(?:[\w*{}\s,$]+\s+from\s+)?["']([^"'\n]+)["']|\brequire\(\s*["']([^"'\n]+)["']\s*\)/g)) {
      const spec = m[2] || m[3];
      if (m[1] || /^[./~#$]|^@\/|^[a-z][\w+.-]*:|^virtual:|\?|^\$/.test(spec)) continue;
      const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
      if (known.has(name) || known.has(`@types/${name}`) || seen.has(name) || [...aliases].some(a => spec === a || spec.startsWith(`${a}/`)) || topDirs.has(name) || !/^(@[\w.-]+\/)?[\w.-]+$/.test(name) || (name === "react" && project.deps.has("next"))) continue;
      if (/^(astro|bun|electron|vscode|cloudflare|expo-|next|react-dom)/.test(name) && project.deps.has(name.split("-")[0])) continue;
      seen.add(name);
      add({
        rule: "package-not-listed", area: "dependencies", severity: "serious", confidence: "check", file: file.path, line: lineAt(file.code, m.index + m[0].indexOf(spec)),
        title: `The code uses the package "${name}", but package.json does not list it`,
        risk: "The live build can fail. AI tools also invent package names, and attackers register those names.",
        fix: "First check that the package exists and is the one you want. Then add it to package.json, or remove the import.",
        verify: "A clean install and build works, and the package page shows a known maintainer."
      });
    }
  }
}

// Online checks. Sends only package names and versions, and only when the user agreed.
export async function online(project, add, { fetchImpl = fetch } = {}) {
  const get = async (url, options) => fetchImpl(url, { ...options, signal: AbortSignal.timeout(10_000), headers: { "user-agent": "vibeproof", ...options?.headers } });
  const direct = new Map();
  for (const { file, json } of project.manifests) {
    for (const [name, version] of Object.entries({ ...json.dependencies, ...json.devDependencies })) {
      if (typeof version !== "string" || /^(file|link|workspace|git|github|https?|npm|catalog|portal|patch):|\//.test(version) || direct.has(name)) continue;
      direct.set(name, { file, ecosystem: "npm", line: lineAt(file.text, Math.max(0, file.text.indexOf(`"${name}"`))) });
    }
  }
  for (const p of project.python) direct.set(`pypi:${p.name}`, { file: p.file, line: p.line, ecosystem: "PyPI", name: p.name });
  const result = { checked: 0, failed: 0, vulnerable: 0 };
  const jobs = [...direct].slice(0, 400);
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (jobs.length) {
      const [key, info] = jobs.shift();
      const name = info.name || key;
      try {
        const answer = await get(info.ecosystem === "npm" ? `https://registry.npmjs.org/${name.replace("/", "%2f")}` : `https://pypi.org/pypi/${encodeURIComponent(name)}/json`);
        if (answer.status !== 404 && !answer.ok) { result.failed++; continue; }
        result.checked++;
        if (answer.status === 404) {
          add({
            rule: "package-does-not-exist", area: "dependencies", severity: "blocker", confidence: name.startsWith("@") ? "check" : "sure", file: info.file.path, line: info.line,
            title: `The package "${name}" does not exist on ${info.ecosystem}`,
            risk: "An AI tool probably made up the name. Anyone can register it with harmful code, and your next install would run that code.",
            fix: "Remove it. Find the real package, or write the few lines yourself. If it is a private package of yours, ignore this.",
            verify: `The package page opens on ${info.ecosystem}, and a clean install works.`
          });
          continue;
        }
        const meta = await answer.json();
        const created = info.ecosystem === "npm" && Date.parse(meta.time?.created);
        if (created && Date.now() - created < 60 * 86400_000) add({
          rule: "very-new-package", area: "dependencies", severity: "serious", confidence: "check", file: info.file.path, line: info.line,
          title: `The package "${name}" was first published less than 60 days ago`,
          risk: "Attackers publish packages under names that AI tools invent.", fix: "Check who made it and where the code is. Use a well-known package if you are not sure.", verify: "You know the maintainer, and the page links to a real repository."
        });
      } catch { result.failed++; }
    }
  }));

  const packages = new Map();
  for (const file of project.files.filter(f => /(package-lock|npm-shrinkwrap)\.json$/.test(f.path))) {
    try {
      for (const [where, info] of Object.entries(JSON.parse(file.text).packages || {})) {
        const name = where.split("node_modules/").pop();
        if (where.includes("node_modules/") && info.version && !info.link) packages.set(`${name}@${info.version}`, { name, version: info.version, ecosystem: "npm", file, dev: Boolean(info.dev) });
      }
    } catch { /* A broken lock file is not checked. */ }
  }
  for (const p of project.python) if (p.version) packages.set(`pypi:${p.name}@${p.version}`, { name: p.name, version: p.version, ecosystem: "PyPI", file: p.file });
  const list = [...packages.values()];
  const hits = new Map();
  for (let i = 0; i < list.length; i += 500) {
    const part = list.slice(i, i + 500);
    try {
      const answer = await get("https://api.osv.dev/v1/querybatch", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ queries: part.map(p => ({ package: { name: p.name, ecosystem: p.ecosystem }, version: p.version })) }) });
      if (!answer.ok) throw new Error("bad answer");
      (await answer.json()).results.forEach((r, n) => { if (r.vulns?.length) hits.set(part[n], r.vulns.map(v => v.id)); });
    } catch { result.failed++; }
  }
  const ids = [...new Set([...hits.values()].flat())].slice(0, 150);
  const levels = new Map();
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (ids.length) {
      const id = ids.shift();
      try { const v = await (await get(`https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`)).json(); levels.set(id, String(v.database_specific?.severity || "").toUpperCase()); } catch { result.failed++; }
    }
  }));
  for (const [p, found] of hits) {
    const top = ["CRITICAL", "HIGH", "MODERATE", "LOW"].find(l => found.some(id => levels.get(id) === l)) || "UNKNOWN";
    result.vulnerable++;
    add({
      rule: "known-vulnerability", area: "dependencies", severity: p.dev ? "small" : top === "CRITICAL" || top === "HIGH" ? "serious" : "worth", confidence: top === "CRITICAL" && !p.dev ? "likely" : "check", file: p.file.path, line: Math.max(1, lineAt(p.file.text, p.file.text.indexOf(`${p.name}"`))), group: `vuln-${top}-${p.dev}`,
      title: `${p.name} ${p.version} has a known security problem (${top.toLowerCase()}, ${found[0]})`,
      risk: `The details are public, so attackers can look for apps that use this version.${p.dev ? " This package is only used while you build." : ""}`,
      fix: "Update the package to a fixed version, then test the app.", verify: `The page https://osv.dev/vulnerability/${found[0]} lists your version as fixed.`
    });
  }
  result.locked = list.length;
  result.unreadLock = !list.length && project.files.some(f => /yarn\.lock|pnpm-lock/.test(f.path));
  project.facts.online = result;
}
