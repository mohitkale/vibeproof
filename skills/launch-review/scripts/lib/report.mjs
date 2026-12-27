import { clean } from "./source.mjs";

export const AREAS = {
  secrets: "Leaked secrets", database: "Open databases", access: "Access control", payments: "Payments and webhooks", injection: "Injection", dependencies: "Packages",
  costs: "Limits and AI costs", errors: "Error handling", releases: "Backups and releases", monitoring: "Alerts", growth: "Database growth", accessibility: "Accessibility", seo: "Search (SEO)"
};
export const SEVERITY = { blocker: "Blocker", serious: "Serious", worth: "Worth fixing", small: "Small" };
const ORDER = Object.keys(SEVERITY);
export const idOf = f => `${f.rule}@${f.file}:${f.line}`;

// Puts the same problem in many places into one entry, and sorts the worst first.
export function tidy(findings) {
  const groups = new Map();
  for (const f of findings) {
    const key = `${f.rule}|${f.group || idOf(f)}|${f.confidence}`;
    const place = { file: f.file, line: f.line };
    const known = groups.get(key);
    if (!known) groups.set(key, { ...f, id: idOf(f), also: [] });
    else if (![known, ...known.also].some(p => p.file === place.file && p.line === place.line)) known.also.push(place);
  }
  const areas = Object.keys(AREAS);
  return [...groups.values()].map(({ group, ...f }) => f).sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) || areas.indexOf(a.area) - areas.indexOf(b.area) || a.file.localeCompare(b.file) || a.line - b.line);
}

// Adds what the agent decided after reading the code.
export function applyJudgement(all, judged) {
  const setAside = [];
  let findings = all;
  if (judged) {
    const known = new Set(all.map(f => f.id));
    for (const id of [...(judged.confirm || []), ...(judged.change || []).map(c => c.id), ...(judged.dismiss || []).map(d => d.id)]) if (!known.has(id)) throw new Error(`The judgement names an unknown finding: ${clean(id)}`);
    findings = [];
    for (const f of all) {
      const no = (judged.dismiss || []).find(d => d.id === f.id);
      if (no && !no.reason) throw new Error(`Give a reason for setting aside ${f.id}`);
      const other = (judged.change || []).find(c => c.id === f.id);
      if (other && no) throw new Error(`${f.id} is both changed and set aside`);
      if (other && (!SEVERITY[other.severity] || !other.reason)) throw new Error(`Give a known severity and a reason for changing ${f.id}`);
      if (no) setAside.push({ ...f, reason: no.reason });
      else if (other) findings.push({ ...f, severity: other.severity, fix: other.fix || f.fix, verify: other.verify || f.verify, confidence: "likely", confirmed: true, changed: other.reason });
      else findings.push((judged.confirm || []).includes(f.id) ? { ...f, confidence: "likely", confirmed: true } : f);
    }
    for (const f of judged.add || []) {
      for (const key of ["area", "severity", "file", "line", "title", "risk", "fix", "verify"]) if (!f[key]) throw new Error(`An added finding has no "${key}"`);
      if (!AREAS[f.area] || !SEVERITY[f.severity]) throw new Error("An added finding has an unknown area or severity");
      findings.push({ rule: "read-by-agent", confidence: "likely", ...f, id: idOf({ rule: "read-by-agent", ...f }), also: f.also || [], byAgent: true });
    }
    findings = tidyOrder(findings);
  }
  return { findings, setAside };
}
const tidyOrder = list => [...list].sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity));

export function decide(findings, judged) {
  const bad = f => f.severity === "blocker" || f.severity === "serious";
  const stops = findings.filter(f => bad(f) && f.confidence !== "check").length;
  const open = findings.filter(f => bad(f) && f.confidence === "check").length;
  if (stops) return { ready: false, label: "NOT READY", text: `${stops} problem${stops > 1 ? "s" : ""} to fix before launch.` };
  if (!judged) return { ready: null, label: "NOT DECIDED YET", text: `The script found no confirmed launch blocker.${open ? ` ${open} possible one${open > 1 ? "s need" : " needs"} a look.` : ""} The code still has to be read.` };
  if (open) return { ready: null, label: "NOT DECIDED YET", text: `${open} possible blocker${open > 1 ? "s need" : " needs"} a decision.` };
  return { ready: true, label: "READY", text: "No launch blocker was found in what was checked. This does not mean the app has no problems." };
}

const place = f => `${clean(f.file)}:${f.line}`;
const more = f => (f.also.length ? ` and ${f.also.length} more: ${f.also.slice(0, 4).map(place).join(", ")}${f.also.length > 4 ? ", ..." : ""}` : "");

export function toMarkdown(r) {
  const out = [`# Launch review: ${clean(r.project)}`, "", `**${r.verdict.label}.** ${r.verdict.text}`, "", `Built with: ${r.stack.map(s => clean(s)).join(", ") || "unknown"}. Read ${r.facts.files} files on ${r.date}. Nothing was run or changed.`];
  const section = (title, list) => {
    if (!list.length) return;
    out.push("", `## ${title}`);
    list.forEach((f, i) => out.push("", `### ${i + 1}. [${SEVERITY[f.severity]}] ${clean(f.title)}`, "", `- **Where:** \`${place(f)}\`${more(f)}`, `- **What could happen:** ${clean(f.risk, 500)}`, `- **Smallest fix:** ${clean(f.fix, 500)}`, `- **How to check:** ${clean(f.verify, 500)}`, ...(f.changed ? [`- **Why this level:** ${clean(f.changed, 400)}`] : []), `- **Id:** \`${clean(f.id, 300)}\``));
  };
  section("Problems", r.findings.filter(f => f.confidence !== "check"));
  section("Needs a closer look", r.findings.filter(f => f.confidence === "check"));
  if (r.setAside.length) out.push("", "## Looked at and set aside", "", ...r.setAside.map(f => `- ${clean(f.title)} (\`${place(f)}\`): ${clean(f.reason, 400)}`));
  out.push("", "## What was checked", "", "| Area | Result | Looked at |", "| --- | --- | --- |", ...r.areas.map(a => `| ${a.name} | ${a.result} | ${a.seen} |`));
  if (r.questions.length) out.push("", "## Only you can answer", "", ...r.questions.map(q => `- ${clean(q.question, 300)}${q.answer ? ` **${clean(q.answer, 300)}**` : ""}`));
  out.push("", "## Not checked", "", ...r.notChecked.map(t => `- ${clean(t, 400)}`));
  if (!r.judged && r.leads.length) out.push("", "## Addresses to read next", "", "Signs in the code, not proof. \"Not seen\" means the script found no sign of it.", "", "| Address | File | Sign-in | Owner check | Limit |", "| --- | --- | --- | --- | --- |", ...r.leads.map(l => `| ${clean(l.endpoint)} | \`${clean(l.file)}:${l.line}\` | ${l.signIn} | ${l.owner} | ${l.limit} |`));
  return `${out.join("\n")}\n`;
}

const html = value => clean(value, 600).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]).replace(/`([^`]+)`/g, "<code>$1</code>");
export const MARK = "<!-- vibeproof report -->";

export function toHtml(r) {
  const state = r.verdict.ready === null ? "open" : r.verdict.ready ? "yes" : "no";
  const card = f => `<article class="${f.severity}"><header><span class="tag">${SEVERITY[f.severity]}</span><span class="area">${html(AREAS[f.area])}</span></header><h3>${html(f.title)}</h3><p class="where"><code>${html(place(f))}</code>${html(more(f))}</p><dl><dt>What could happen</dt><dd>${html(f.risk)}</dd><dt>Smallest fix</dt><dd>${html(f.fix)}</dd><dt>How to check</dt><dd>${html(f.verify)}</dd>${f.changed ? `<dt>Why this level</dt><dd>${html(f.changed)}</dd>` : ""}</dl></article>`;
  const list = (title, items, note = "") => (items.length ? `<section><h2>${title} <small>${items.length}</small></h2>${note && `<p class="note">${note}</p>`}${items.map(card).join("")}</section>` : "");
  return `<!doctype html>
${MARK}
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Launch review: ${html(r.project)}</title>
<style>
:root{--bg:#f6f7f5;--card:#fff;--ink:#17201d;--soft:#55625d;--line:#dde3df;--blocker:#b42318;--serious:#b54708;--worth:#175cd3;--small:#52605b;--yes:#067647;--open:#6941c6}
@media (prefers-color-scheme:dark){:root{--bg:#111614;--card:#1a211e;--ink:#eef3f0;--soft:#a7b4ae;--line:#2e3834;--blocker:#ff8a80;--serious:#ffb068;--worth:#8ab8ff;--small:#a7b4ae;--yes:#6ce0a6;--open:#c3b0ff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}main{max-width:900px;margin:0 auto;padding:40px 20px 64px}
h1{font-size:1.05rem;font-weight:600;color:var(--soft);margin:0 0 6px}.verdict{font-size:clamp(2.2rem,7vw,3.4rem);font-weight:800;letter-spacing:-.02em;line-height:1.05;margin:0}.no{color:var(--blocker)}.yes{color:var(--yes)}.open{color:var(--open)}
.lead{font-size:1.15rem;margin:10px 0 4px}.meta,.note,.where{color:var(--soft);margin:0}.areas{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:1px;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden;margin:28px 0 8px;padding:0;list-style:none}
.areas li{background:var(--card);padding:11px 14px;margin:0;box-shadow:0 0 0 1px var(--line)}.areas b{display:block;font-size:.92rem}.areas span{font-size:.86rem;color:var(--soft)}.areas .bad span{color:var(--blocker);font-weight:600}
h2{font-size:1.3rem;margin:36px 0 12px}h2 small{color:var(--soft);font-weight:400}article{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px 18px;margin:12px 0}article header{display:flex;gap:10px;align-items:center;font-size:.84rem}
.tag{font-weight:700;color:var(--small)}.blocker .tag{color:var(--blocker)}.serious .tag{color:var(--serious)}.worth .tag{color:var(--worth)}.area{color:var(--soft)}h3{font-size:1.08rem;margin:4px 0;overflow-wrap:anywhere}
dl{display:grid;grid-template-columns:150px 1fr;gap:6px 14px;margin:12px 0 0}dt{color:var(--soft);font-size:.92rem}dd{margin:0;overflow-wrap:anywhere}code{font:.88em ui-monospace,Menlo,Consolas,monospace;background:var(--bg);padding:1px 5px;border-radius:4px;overflow-wrap:anywhere}li{margin:5px 0}
@media (max-width:600px){dl{grid-template-columns:1fr;gap:2px}dd{margin-bottom:8px}}
</style></head><body><main>
<h1>Launch review: ${html(r.project)}</h1><p class="verdict ${state}">${r.verdict.label}</p><p class="lead">${html(r.verdict.text)}</p>
<p class="meta">Built with ${html(r.stack.join(", ") || "unknown tools")}. Read ${r.facts.files} files on ${r.date}. Nothing was run or changed.</p>
<ul class="areas">${r.areas.map(a => `<li class="${a.stops ? "bad" : ""}"><b>${a.name}</b><span>${html(a.result)}</span></li>`).join("")}</ul>
${list("Problems", r.findings.filter(f => f.confidence !== "check"))}
${list("Needs a closer look", r.findings.filter(f => f.confidence === "check"), "The script cannot decide these alone. Someone has to read the code.")}
${r.setAside.length ? `<section><h2>Looked at and set aside <small>${r.setAside.length}</small></h2><ul>${r.setAside.map(f => `<li>${html(f.title)} (<code>${html(place(f))}</code>): ${html(f.reason)}</li>`).join("")}</ul></section>` : ""}
${r.questions.length ? `<section><h2>Only you can answer</h2><ul>${r.questions.map(q => `<li>${html(q.question)}${q.answer ? ` <b>${html(q.answer)}</b>` : ""}</li>`).join("")}</ul></section>` : ""}
<section><h2>Not checked</h2><ul>${r.notChecked.map(t => `<li>${html(t)}</li>`).join("")}</ul></section>
</main></body></html>
`;
}
