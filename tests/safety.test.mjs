import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { ROOT, project, startDemo } from "./helpers.mjs";
import { review, writeReport } from "../skills/launch-review/scripts/review.mjs";
import { MARK, toHtml, toMarkdown } from "../skills/launch-review/scripts/lib/report.mjs";
import { trackedFiles } from "../skills/launch-review/scripts/lib/files.mjs";
import { deleteCopy, getCopy, gitArguments, parseLink } from "../skills/launch-review/scripts/fetch-repo.mjs";
import { checkTarget } from "../shared/target.mjs";
import { run as loadTest, CAPS } from "../skills/load-test-and-cost/scripts/load-test.mjs";
import { estimate } from "../skills/load-test-and-cost/scripts/estimate-cost.mjs";
import { isAllowed, parseRobots } from "../shared/robots.mjs";
import { checkPage } from "../shared/seo-page.mjs";

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "protocol.file.allow=always", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull } });

test("GitHub links: only github.com, and never an option", () => {
  assert.deepEqual(parseLink("https://github.com/owner/repo"), { url: "https://github.com/owner/repo.git", name: "owner/repo", branch: undefined });
  assert.equal(parseLink("owner/repo.js.git").url, "https://github.com/owner/repo.js.git");
  assert.equal(parseLink("https://github.com/owner/repo/tree/feature/x").branch, "feature/x");
  for (const bad of ["https://evil.example/owner/repo", "https://github.com.evil.example/a/b", "git@github.com:a/b.git", "ext::sh -c id", "file:///etc", "--upload-pack=id/x", "https://github.com/a/..", "https://user:pass@github.com/a/b", "https://github.com/a/b/tree/--x"]) assert.throws(() => parseLink(bad), bad);
});

test("copying a hostile repository runs nothing, skips submodules and links, and is deleted after", async t => {
  const dir = project(t, { "repo/a.txt": "hello", "other/b.txt": "sub" });
  const proof = path.join(dir, "ran");
  git(`${dir}/other`, "init", "-q"); git(`${dir}/other`, "add", "."); git(`${dir}/other`, "commit", "-qm", "x");
  const repo = `${dir}/repo`;
  git(repo, "init", "-q");
  fs.writeFileSync(`${repo}/.gitattributes`, "*.txt filter=evil\n");
  fs.symlinkSync("/etc/hosts", `${repo}/link`);
  git(repo, "submodule", "add", "-q", `${dir}/other`, "sub");
  git(repo, "add", "."); git(repo, "commit", "-qm", "x");
  fs.writeFileSync(`${repo}/.git/hooks/post-checkout`, `#!/bin/sh\ntouch ${proof}\n`, { mode: 0o755 });
  const copy = getCopy(`file://${repo}`, { protocol: "file" });
  assert.equal(fs.readFileSync(`${copy}/a.txt`, "utf8"), "hello");
  assert.ok(!fs.existsSync(proof));
  assert.deepEqual(fs.existsSync(`${copy}/sub`) ? fs.readdirSync(`${copy}/sub`) : [], []);
  assert.ok(!fs.lstatSync(`${copy}/link`).isSymbolicLink());
  assert.equal(git(copy, "rev-list", "--count", "HEAD").trim(), "1");
  assert.equal((await review(copy)).project, `${path.basename(dir)}/repo`);
  deleteCopy(copy);
  assert.ok(!fs.existsSync(path.dirname(copy)));
  assert.ok(gitArguments("u", "t").includes("--no-recurse-submodules"));
});

test("delete refuses every folder it did not make", t => {
  const dir = project(t, { "keep.txt": "x" });
  const fake = fs.mkdtempSync(path.join(os.tmpdir(), "vibeproof-"));
  t.after(() => fs.rmSync(fake, { recursive: true }));
  for (const folder of [dir, os.tmpdir(), ROOT, fake]) assert.throws(() => deleteCopy(folder), /not made by vibeproof/);
  assert.ok(fs.existsSync(`${dir}/keep.txt`));
});

test("a review changes nothing, follows no links and does not run git settings", async t => {
  const dir = project(t, { "package.json": { name: "x", scripts: { postinstall: "touch ran" } }, "src/a.js": "export const a = 1;", ".env": "API_SECRET=Hq7Lm2Zx9Pw4" });
  git(dir, "init", "-q"); git(dir, "add", ".");
  fs.appendFileSync(`${dir}/.git/config`, `[core]\n\tfsmonitor = touch ${dir}/ran\n`);
  const outside = project(t, { "secret.js": "eval(outside)" });
  fs.symlinkSync(outside, `${dir}/outside-link`);
  const list = () => fs.readdirSync(dir, { recursive: true }).filter(f => !f.startsWith("outside-link/")).map(f => `${f} ${fs.lstatSync(path.join(dir, f)).mtimeMs}`).sort();
  const before = list();
  const result = await review(dir);
  assert.deepEqual(list(), before);
  assert.ok(result.findings.some(f => f.rule === "env-committed"));
  assert.ok(!result.findings.some(f => f.rule === "eval"));
  assert.ok(result.notChecked.some(l => /links to other folders/.test(l)));
  assert.ok(!JSON.stringify(result).includes("Hq7Lm2Zx9Pw4"));
});

test("reads git's file list in versions 2 and 4", t => {
  const dir = project(t, { "a.txt": "", "dir/long name.txt": "", "dir/long name 2.txt": "", "not-added.txt": "" });
  git(dir, "init", "-q"); git(dir, "add", "a.txt", "dir");
  const expected = ["a.txt", "dir/long name 2.txt", "dir/long name.txt"];
  assert.deepEqual([...trackedFiles(dir)].sort(), expected);
  git(dir, "update-index", "--index-version", "4");
  assert.deepEqual([...trackedFiles(dir)].sort(), expected);
  assert.deepEqual([...trackedFiles(`${dir}/dir`)].sort(), ["long name 2.txt", "long name.txt"]);
});

test("project text cannot break the report", async t => {
  const dir = project(t, { "package.json": { name: "x", dependencies: { "<script>alert(1)</script>": "latest" } }, "src/<b>x.js": "eval(a)\u202e" });
  const result = await review(dir, { name: "<img src=x>\u001b[31m" });
  const page = toHtml(result);
  assert.ok(!/<script>alert|<img src=x>|<b>x/.test(page));
  assert.ok(!/[\u001b\u202e]/.test(page + toMarkdown(result)));
});

test("reports go outside the project and never replace other files", t => {
  const dir = project(t, { "app/a.txt": "", "mine.html": "my page", "old.html": `${MARK} old` });
  assert.throws(() => writeReport(`${dir}/app/r.html`, "x", `${dir}/app`), /outside/);
  assert.throws(() => writeReport(`${dir}/mine.html`, "x", `${dir}/app`), /not a vibeproof report/);
  writeReport(`${dir}/old.html`, `${MARK} new`, `${dir}/app`);
  assert.equal(fs.readFileSync(`${dir}/old.html`, "utf8"), `${MARK} new`);
});

test("the verdict follows the decisions, and every decision needs a reason", async t => {
  const dir = project(t, { "package.json": { name: "x" }, "src/a.js": "eval(a)" });
  const id = "eval@src/a.js:1";
  assert.equal((await review(dir)).verdict.label, "NOT DECIDED YET");
  assert.equal((await review(dir, { judged: {} })).verdict.label, "NOT DECIDED YET");
  assert.equal((await review(dir, { judged: { confirm: [id] } })).verdict.label, "NOT READY");
  const ready = await review(dir, { judged: { dismiss: [{ id, reason: "The text is fixed." }] } });
  assert.equal(ready.verdict.label, "READY");
  assert.match(ready.verdict.text, /does not mean/);
  assert.equal(ready.setAside.length, 1);
  await assert.rejects(review(dir, { judged: { dismiss: [{ id }] } }), /reason/);
  await assert.rejects(review(dir, { judged: { confirm: ["made-up"] } }), /unknown finding/);
  await assert.rejects(review(dir, { judged: { add: [{ title: "x" }] } }), /no "area"/);
});

test("a decision can change a level, and added findings must name a real line", async t => {
  const dir = project(t, { "package.json": { name: "x" }, "src/a.js": "eval(a)\n" });
  const id = "eval@src/a.js:1";
  const changed = await review(dir, { judged: { change: [{ id, severity: "small", reason: "Only the author uses it." }] } });
  assert.equal(changed.verdict.label, "READY");
  assert.equal(changed.setAside.length, 0);
  assert.equal(changed.findings.find(f => f.id === id).severity, "small");
  assert.match(toHtml(changed), /Only the author uses it/);
  await assert.rejects(review(dir, { judged: { change: [{ id, severity: "tiny", reason: "x" }] } }), /known severity/);
  await assert.rejects(review(dir, { judged: { change: [{ id, severity: "small", reason: "x" }], dismiss: [{ id, reason: "x" }] } }), /both/);
  const extra = { area: "errors", severity: "worth", title: "t", risk: "r", fix: "f", verify: "v" };
  await assert.rejects(review(dir, { judged: { add: [{ ...extra, file: "src/a.js", line: 99 }] } }), /line that does not exist/);
  await assert.rejects(review(dir, { judged: { add: [{ ...extra, file: "../outside.js", line: 1 }] } }), /not read/);
});

test("questions about data are asked only when the project keeps data", async t => {
  const game = await review(project(t, { "package.json": { name: "x" }, "src/a.js": "draw();\n" }));
  assert.ok(!game.questions.some(q => /backup|database/.test(q.question)));
  const app = await review(project(t, { "package.json": { name: "x" }, "db/1.sql": "create table notes (id int primary key);\n" }));
  assert.ok(app.questions.some(q => /backup/.test(q.question)));
});

test("tests run only on this computer or on a confirmed test site", () => {
  for (const ok of ["http://localhost:3000", "http://127.0.0.1", "http://[::1]:80", "http://app.localhost"]) assert.equal(checkTarget(ok).local, true, ok);
  const refuse = (url, flags) => assert.throws(() => checkTarget(url, flags), url);
  refuse("https://example.com"); refuse("https://staging.example.com"); refuse("https://localhost.example.com"); refuse("ftp://localhost"); refuse("http://localhost@example.com");
  refuse("https://example.com", { confirmedHost: "example.com" });
  refuse("https://example.dev", { confirmedHost: "example.dev" });
  refuse("https://staging.example.com", { confirmedHost: "other.example.com" });
  assert.equal(checkTarget("https://staging.example.com", { confirmedHost: "staging.example.com" }).local, false);
  assert.equal(checkTarget("https://my-app-git-x.host.app", { confirmedHost: "my-app-git-x.host.app", notProduction: true }).local, false);
});

test("load test: keeps to its limits, refuses costly paths, stops when the app fails", async t => {
  const url = await startDemo(t, "sound-app");
  const r = await loadTest({ address: url, paths: ["/api/health"], users: 10, seconds: 1 });
  assert.deepEqual(r.steps.map(s => s.users), [1, 3, 10]);
  assert.ok(r.steps.every(s => s.failed === 0 && s.perSecond < CAPS.perSecond * 1.3));
  await assert.rejects(loadTest({ address: url, users: 51 }), /50 users/);
  await assert.rejects(loadTest({ address: url, paths: ["/api/ai/summary"] }), /cost money/);
  await assert.rejects(loadTest({ address: url, paths: ["https://example.com/"] }), /same site/);
  let count = 0;
  const failing = http.createServer((req, res) => { count++; res.writeHead(500); res.end(); }).listen(0, "127.0.0.1");
  t.after(() => failing.close());
  await new Promise(r => failing.once("listening", r));
  const bad = await loadTest({ address: `http://127.0.0.1:${failing.address().port}`, users: 10, seconds: 2 });
  assert.match(bad.stopped, /20%/);
  assert.ok(count < 60);
});

test("cost: right sums, and no price without a source and date", () => {
  const input = { assumptions: { visits: { value: 30, from: "guess", means: "Visits" }, calls: { value: 100, from: "measured", means: "Calls per visit" } }, credit: 5, creditFor: ["Requests"], prices: [{ name: "Plan", monthly: 20, source: "https://a.example", checked: "2026-12-27" }, { name: "Requests", price: 2, per: 1_000_000, included: 1_000_000, uses: ["visits", "calls"], source: "https://a.example", checked: "2026-12-27" }] };
  const r = estimate(input, new Date("2026-12-28"));
  // 10,000 users x 30 x 100 = 30 million. Minus 1 million, at 2 per million = 58. Minus credit 5, plus plan 20.
  assert.deepEqual(r.totals.map(Math.round), [20, 20, 73]);
  assert.deepEqual(r.stale, []);
  assert.deepEqual(estimate(input, new Date("2027-03-01")).stale, ["Plan", "Requests"]);
  assert.throws(() => estimate({ ...input, prices: [{ name: "x", monthly: 1 }] }), /source link/);
  assert.throws(() => estimate({ ...input, assumptions: { visits: { value: 1 } } }), /assumption/);
});

test("robots.txt: most specific group and longest rule win", () => {
  const r = parseRobots("User-agent: *\nDisallow: /private\nAllow: /private/ok\n\nUser-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /\n\nSitemap: https://a.example/s.xml");
  assert.equal(isAllowed(r, "Googlebot", "/private/x"), false);
  assert.equal(isAllowed(r, "Googlebot", "/private/ok"), true);
  assert.equal(isAllowed(r, "ClaudeBot", "/"), false);
  assert.equal(isAllowed(r, "OAI-SearchBot", "/"), true);
  assert.deepEqual(r.sitemaps, ["https://a.example/s.xml"]);
  assert.equal(isAllowed(parseRobots("User-agent: *\nDisallow: /*.pdf$"), "x", "/a.pdf?x"), true);
  assert.equal(isAllowed(parseRobots("User-agent: *\nDisallow:"), "x", "/"), true);
});

test("page check: broken structured data, wrong canonical, header noindex", () => {
  const html = '<html lang="en"><head><title>A real title</title><meta name="description" content="x"><link rel="canonical" href="http://localhost:3000/"><script type="application/ld+json">{"@type": }</script></head><body><h1>Hi</h1><a onclick="go()">More</a></body></html>';
  const rules = checkPage({ html, url: "https://a.example/", headers: { "x-robots-tag": "noindex" } }).problems.map(p => p.rule);
  assert.deepEqual(new Set(rules), new Set(["hidden-from-search", "canonical-localhost", "structured-data-broken", "link-no-address"]));
});
