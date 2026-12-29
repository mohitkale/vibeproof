// Runs every check for real against both demo apps on this computer, and writes docs/proof.md.
//   node scripts/prove.mjs [folder for the HTML reports]
// Looks up the two package names of the broken demo on npm. Everything else stays on this computer.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { review } from "../skills/launch-review/scripts/review.mjs";
import { toHtml } from "../skills/launch-review/scripts/lib/report.mjs";
import { run as accessTest, toText as accessText } from "../skills/test-user-access/scripts/access-test.mjs";
import { run as loadTest, toText as loadText } from "../skills/load-test-and-cost/scripts/load-test.mjs";
import { check as seoCheck } from "../skills/seo-readiness/scripts/seo-check.mjs";
import { check as siteCheck } from "../skills/check-live-site/scripts/site-check.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const demo = name => path.join(root, "demo", name);
const json = name => JSON.parse(fs.readFileSync(demo(name), "utf8"));
const out = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), "vibeproof-proof-"));
const { planted } = json("planted.json");
const children = [];
async function start(name) {
  const child = spawn(process.execPath, ["server.mjs"], { cwd: demo(name), env: { PATH: process.env.PATH, PORT: "0" }, stdio: ["ignore", "pipe", "inherit"] });
  children.push(child);
  return /http:\/\/localhost:\d+/.exec(String(await new Promise(r => child.stdout.once("data", r))))[0];
}

try {
  const bad = await review(demo("broken-app"), { useOnline: true, name: "Tiny Notes (broken demo)" });
  const good = await review(demo("sound-app"), { useOnline: true, name: "Tiny Notes (sound demo)" });
  if (bad.facts.online.failed) throw new Error("The npm lookup failed. Check the network and run this again.");
  const lines = file => fs.readFileSync(path.join(demo("broken-app"), file), "utf8").split("\n");
  const match = (f, p) => p.rule?.includes(f.rule) && [f, ...f.also].some(at => at.file === p.file && lines(p.file)[at.line - 1].includes(p.text));
  const rows = planted.map(p => { const f = bad.findings.find(x => match(x, p)); return { ...p, found: f ? (f.confidence === "check" ? "asks for a look" : "yes") : "no" }; });
  const extra = bad.findings.filter(f => !planted.some(p => match(f, p)));

  const badFinal = await review(demo("broken-app"), { useOnline: true, name: bad.project, judged: json("decisions-broken.json") });
  const goodFinal = await review(demo("sound-app"), { useOnline: true, name: good.project, judged: json("decisions-sound.json") });
  fs.writeFileSync(path.join(out, "broken.html"), toHtml(badFinal));
  fs.writeFileSync(path.join(out, "sound.html"), toHtml(goodFinal));

  const plan = json("access-plan.json");
  const results = {};
  for (const name of ["broken-app", "sound-app"]) {
    const access = await accessTest({ ...plan, baseUrl: await start(name) });
    // A fresh app, and a test user with 30 notes, so both apps have the same work to do.
    const url = await start(name);
    const post = (where, body, cookie) => fetch(url + where, { method: "POST", headers: { "content-type": "application/json", ...(cookie && { cookie }) }, body: JSON.stringify(body) });
    const user = { email: "load@example.test", password: "load-test-only-1" };
    await post("/api/signup", user);
    const cookie = (await post("/api/login", user)).headers.getSetCookie()[0].split(";")[0];
    for (let i = 0; i < 30; i++) await post("/api/notes", { title: `Note ${i}`, body: "Sample text" }, cookie);
    results[name] = { access, load: await loadTest({ address: url, paths: ["/api/notes"], users: 20, seconds: 4, cookie }), seo: await seoCheck(url), site: await siteCheck(url) };
  }
  const count = by => rows.filter(r => r.found === by).length;
  const port = text => text.replace(/localhost:\d+/g, "localhost");
  const block = text => ["```text", port(text), "```"].join("\n");
  const seo = r => [...new Set(r.seo.problems.map(p => p.title))];
  const text = `# Proof

Written by \`node scripts/prove.mjs\` on ${bad.date}, with Node.js ${process.versions.node} on ${os.platform()}. The numbers come from real runs against the two demo apps in [demo/](../demo). The apps, users and data are made up.

The same person wrote the demo apps and the rules, so these results show that the tool works as planned. They do not show how much it finds in your app. See "Real projects" below for that.

## Broken demo: ${planted.length} planted problems

- **${count("yes")}** reported as problems by the script
- **${count("asks for a look")}** marked "needs a closer look" by the script
- **${count("no")}** not found by the script. Someone has to read the code for these.
- **${extra.length}** findings that were not planted${extra.length ? `: ${extra.map(f => f.id).join(", ")}` : ""}

| Area | Planted problem | Found by the script |
| --- | --- | --- |
${rows.map(r => `| ${r.area} | ${r.problem} | ${r.found} |`).join("\n")}

Verdict: **${badFinal.verdict.label}**.

## Sound demo

The script reported **${good.findings.length}** findings. Verdict from the script alone: **${good.verdict.label}**, because the script never says "ready" before the code has been read. With the author's decisions in [demo/decisions-sound.json](../demo/decisions-sound.json): **${goodFinal.verdict.label}**.

## Access test

### Broken demo

${block(accessText(results["broken-app"].access))}

### Sound demo

${block(accessText(results["sound-app"].access))}

## Load test

The same page (\`/api/notes\`), the same number of sample notes in the database, and a test user with 30 notes.

### Broken demo

It returns every note of every user, and asks the database once more for each note.

${block(loadText(results["broken-app"].load))}

### Sound demo

It returns 20 notes of the signed-in user, with one database request.

${block(loadText(results["sound-app"].load))}

The test itself stops at 300 requests a second, so the sound app may be able to do more.

## SEO check on the running apps

- **Broken demo:** ${seo(results["broken-app"]).length} different problems: ${seo(results["broken-app"]).join("; ")}.
- **Sound demo:** ${seo(results["sound-app"]).length} problems.

## Live site check on the running apps

- **Broken demo:** ${results["broken-app"].site.problems.length} problems: ${results["broken-app"].site.problems.map(p => p.title).join("; ")}.
- **Sound demo:** ${results["sound-app"].site.problems.length} problems.

The demo apps run on this computer, so https and the sign-in cookies are not covered here. \`tests/live.test.mjs\` runs the check against a leaky test site with made-up keys, a public \`.env\` file, open CORS and a weak cookie, and against a careful one.
`;
  const file = path.join(root, "docs/proof.md");
  const old = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const keep = old.indexOf("\n## Real projects");
  fs.writeFileSync(file, text + (keep >= 0 ? old.slice(keep) : ""));
  fs.writeFileSync(path.join(out, "results.json"), JSON.stringify({ rows, extra: extra.length, load: Object.fromEntries(Object.entries(results).map(([k, v]) => [k, v.load.steps])) }, null, 2));
  console.log(`docs/proof.md is written. Reports: ${out}`);
} finally {
  for (const child of children) child.kill();
}
