import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./helpers.mjs";
import { COPIES, copyOf } from "../scripts/sync-shared.mjs";

const read = file => fs.readFileSync(path.join(ROOT, file), "utf8");
const files = fs.readdirSync(ROOT, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => path.relative(ROOT, path.join(e.parentPath, e.name)).split(path.sep).join("/")).filter(f => !/^(\.git|node_modules)\//.test(f));
const skills = fs.readdirSync(path.join(ROOT, "skills"));

test("each skill follows the shared format", () => {
  assert.deepEqual(skills.filter(s => !s.startsWith(".")).sort(), ["check-live-site", "launch-review", "load-test-and-cost", "plan-architecture", "seo-readiness", "test-user-access"]);
  for (const skill of skills) {
    const text = read(`skills/${skill}/SKILL.md`);
    const front = /^---\n([\s\S]*?)\n---\n/.exec(text)[1];
    const fields = Object.fromEntries(front.split("\n").map(l => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 2)]));
    for (const key of Object.keys(fields)) assert.ok(["name", "description", "license", "compatibility", "metadata", "allowed-tools"].includes(key), `${skill}: ${key}`);
    assert.equal(fields.name, skill);
    assert.ok(fields.description.length > 100 && fields.description.length <= 1024, skill);
    assert.ok(!/: /.test(fields.description) && !/: /.test(fields.compatibility || ""), `${skill}: a colon and a space breaks YAML`);
    assert.ok((fields.compatibility || "").length <= 500);
    assert.ok(text.split("\n").length < 200, `${skill} is too long`);
    assert.doesNotMatch(text, /\$ARGUMENTS|\$\{CLAUDE_|\/vibeproof:|AskUserQuestion|WebFetch|\bBash\b|\bClaude Code\b/, skill);
  }
});

test("each skill works alone: its files exist, and no script reaches outside its folder", () => {
  for (const skill of skills) {
    const text = read(`skills/${skill}/SKILL.md`);
    for (const [, target] of text.matchAll(/\b((?:scripts|references)\/[\w./-]+\.\w+)/g)) assert.ok(files.includes(`skills/${skill}/${target}`), `${skill}: ${target}`);
    for (const file of files.filter(f => f.startsWith(`skills/${skill}/`) && f.endsWith(".mjs"))) {
      for (const [, spec] of read(file).matchAll(/from "([^"]+)"/g)) {
        if (spec.startsWith("node:")) continue;
        assert.ok(path.posix.join(path.posix.dirname(file), spec).startsWith(`skills/${skill}/`), `${file}: ${spec}`);
        assert.ok(files.includes(path.posix.join(path.posix.dirname(file), spec)), `${file}: ${spec}`);
      }
    }
  }
});

test("shared files and their copies are the same", () => {
  for (const [name, places] of Object.entries(COPIES)) for (const place of places) assert.equal(read(`skills/${place}/${name}`), copyOf(name), `${place}/${name}: run node scripts/sync-shared.mjs`);
});

test("manifests agree", () => {
  const [a, b, c] = [".claude-plugin/plugin.json", ".claude-plugin/marketplace.json", "plugin.json"].map(f => JSON.parse(read(f)));
  assert.deepEqual([b.plugins[0].version, c.version, b.plugins[0].description, c.description], [a.version, a.version, a.description, a.description]);
  assert.ok(read("CHANGELOG.md").includes(`[${a.version}]`));
  // The fields that https://agent-plugins.org/schemas/1.0.0/plugin.schema.json allows.
  for (const key of Object.keys(c)) assert.ok(["$schema", "name", "version", "description", "author", "homepage", "repository", "license", "keywords", "extensions"].includes(key));
  assert.ok(!JSON.stringify([a, b, c]).includes("@"));
});

test("links work, and no private details or long dashes are in the files", () => {
  for (const file of files.filter(f => !/\.(png|svg)$/.test(f))) {
    const text = read(file);
    assert.doesNotMatch(text, /[\w.+-]+@(gmail|outlook|hotmail|yahoo|icloud)\./i, file);
    assert.doesNotMatch(text, /\/Users\/\w|\/home\/\w/, file);
    assert.doesNotMatch(text, /[\u2013\u2014]/, file);
    if (file.endsWith(".md")) for (const [, target] of text.matchAll(/\]\((?!https?:|#)([^)#]+)[^)]*\)/g)) assert.ok(fs.existsSync(path.join(ROOT, path.dirname(file), target)), `${file}: ${target}`);
  }
});

test("the README numbers are the ones in the proof", () => {
  const readme = read("README.md");
  const proof = read("docs/proof.md");
  const { planted } = JSON.parse(read("demo/planted.json"));
  assert.ok(readme.includes(`${planted.length} planted problems`) && proof.includes(`${planted.length} planted problems`));
  const [, yes, look, no] = /\*\*(\d+)\*\* reported[\s\S]*?\*\*(\d+)\*\* marked[\s\S]*?\*\*(\d+)\*\* not found/.exec(proof);
  assert.ok(readme.includes(`reported ${yes}, marked ${look} for a closer look, and missed ${no}`));
  for (const [, rate, slow] of proof.matchAll(/^\s+20\s+\d+\s+(\d+)\s+[\d.]+\s+(\d+)\.\d/gm)) assert.ok(readme.includes(`| ${rate} `) && readme.includes(`| ${Number(slow).toLocaleString("en-US")} ms |`), `${rate} ${slow}`);
});
