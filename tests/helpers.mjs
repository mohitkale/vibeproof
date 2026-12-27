import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { review } from "../skills/launch-review/scripts/review.mjs";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));

export function project(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vp-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), typeof text === "string" ? text : JSON.stringify(text, null, 2));
  }
  return dir;
}
export async function rulesFor(t, files, options) {
  const result = await review(project(t, files), options);
  return result.findings.map(f => f.rule);
}
export async function startDemo(t, name) {
  const child = spawn(process.execPath, ["server.mjs"], { cwd: path.join(ROOT, "demo", name), env: { PATH: process.env.PATH, PORT: "0" }, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => child.kill());
  const line = await new Promise(resolve => child.stdout.once("data", d => resolve(String(d))));
  return /http:\/\/localhost:\d+/.exec(line)[0];
}
