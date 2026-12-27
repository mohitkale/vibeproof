import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT, startDemo } from "./helpers.mjs";
import { review } from "../skills/launch-review/scripts/review.mjs";
import { run as accessTest } from "../skills/test-user-access/scripts/access-test.mjs";
import { check as seoCheck } from "../skills/seo-readiness/scripts/seo-check.mjs";

const broken = path.join(ROOT, "demo/broken-app");
const { planted } = JSON.parse(fs.readFileSync(path.join(ROOT, "demo/planted.json"), "utf8"));
// Stands in for npm: only "stripe" exists. No network in the tests.
const registry = async url => (String(url).endsWith("/stripe") ? Response.json({ time: { created: "2011-09-01T00:00:00Z" } }) : new Response("{}", { status: 404 }));
const hits = (result, p) => result.findings.filter(f => p.rule?.includes(f.rule) && [f, ...f.also].some(at => at.file === p.file && fs.readFileSync(path.join(broken, p.file), "utf8").split("\n")[at.line - 1].includes(p.text)));

test("every planted problem that the script should find is found on the right line", async () => {
  const result = await review(broken, { useOnline: true, fetchImpl: registry });
  assert.equal(result.verdict.label, "NOT READY");
  for (const p of planted) {
    assert.ok(fs.readFileSync(path.join(broken, p.file), "utf8").includes(p.text), `the planted text is gone: ${p.problem}`);
    const found = hits(result, p);
    if (p.by === "read") continue;
    assert.ok(found.length, `not found: ${p.problem}`);
    assert.ok(found.some(f => (p.by === "look") === (f.confidence === "check")), `wrong confidence: ${p.problem}`);
  }
});

test("the broken app gives no finding that was not planted", async () => {
  const result = await review(broken, { useOnline: true, fetchImpl: registry });
  const extra = result.findings.filter(f => !planted.some(p => hits({ findings: [f] }, p).length)).map(f => f.id);
  assert.deepEqual(extra, []);
});

test("the sound app has no findings at all", async () => {
  const result = await review(path.join(ROOT, "demo/sound-app"));
  assert.deepEqual(result.findings.map(f => f.id), []);
  assert.equal(result.verdict.ready, null, "the script alone never says ready");
});

const plan = { ...JSON.parse(fs.readFileSync(path.join(ROOT, "demo/access-plan.json"), "utf8")) };
test("access test: the broken app leaks, the sound app does not", async t => {
  const [bad, good] = await Promise.all([startDemo(t, "broken-app"), startDemo(t, "sound-app")]);
  const [a, b] = await Promise.all([accessTest({ ...plan, baseUrl: bad }), accessTest({ ...plan, baseUrl: good })]);
  assert.equal(a.leaks, 10);
  assert.ok(a.results.some(r => r.outcome === "leak" && r.who.startsWith("Visitor") && r.action.startsWith("delete")));
  assert.deepEqual([b.leaks, b.unknown, b.blocked], [0, 0, 14]);
});

test("access test: no record means unknown, not ok", async t => {
  const url = await startDemo(t, "sound-app");
  const r = await accessTest({ ...plan, baseUrl: url, records: [{ ...plan.records[0], create: { method: "POST", path: "/api/none", body: {} } }] });
  assert.equal(r.blocked, 0);
  assert.equal(r.unknown, 2);
});

test("SEO check: finds the planted problems, stays quiet on the sound app", async t => {
  const [bad, good] = await Promise.all([startDemo(t, "broken-app"), startDemo(t, "sound-app")]);
  const [a, b] = await Promise.all([seoCheck(bad), seoCheck(good)]);
  const rules = new Set(a.problems.map(p => p.rule));
  for (const rule of ["crawler-blocked", "hidden-from-search", "title-default", "content-needs-javascript", "sitemap-missing", "description-missing"]) assert.ok(rules.has(rule), rule);
  assert.deepEqual(b.problems, []);
});
