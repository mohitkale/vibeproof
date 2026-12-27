#!/usr/bin/env node
// A small, capped load test. Sends GET requests only, and stops early when the app struggles.
//   node load-test.mjs http://localhost:3000 --path / --path /api/items [--users 20] [--seconds 5]
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { checkTarget } from "./lib/target.mjs";

export const CAPS = { users: 50, seconds: 20, requests: 5000, perSecond: 300 };
const COSTLY = /\b(ai|chat|generate|summary|checkout|pay|charge|webhook|email|sms|send|export|logout|sign-?out|delete)\b/i;

export async function run({ address, paths = ["/"], users = 20, seconds = 5, cookie, bearer, allowCostly }, flags = {}) {
  const { url: base, local } = checkTarget(address, flags);
  if (!(users >= 1 && users <= CAPS.users)) throw new Error(`Use 1 to ${CAPS.users} users.`);
  if (!(seconds >= 1 && seconds <= CAPS.seconds)) throw new Error(`Use 1 to ${CAPS.seconds} seconds for each step.`);
  const urls = paths.map(p => {
    const url = new URL(p, base);
    if (url.origin !== base.origin) throw new Error("Every path must be on the same site.");
    if (COSTLY.test(url.pathname.replace(/[_/]/g, " ")) && !allowCostly) throw new Error(`${url.pathname} may cost money or change something. Leave it out, or add --allow-costly after the user says yes.`);
    return url;
  });
  const steps = [...new Set([1, Math.max(1, Math.round(users / 4)), users])];
  const client = base.protocol === "https:" ? https : http;
  const agent = new client.Agent({ keepAlive: true, maxSockets: users });
  const headers = { "user-agent": "vibeproof-load-test", ...(cookie && { cookie }), ...(bearer && { authorization: `Bearer ${bearer}` }) };
  const report = [];
  let total = 0;
  let stopped = "";

  const once = url => new Promise(resolve => {
    const start = performance.now();
    let bytes = 0;
    const request = client.get(url, { agent, headers, timeout: 10_000 }, answer => {
      answer.on("data", chunk => { bytes += chunk.length; });
      answer.on("end", () => resolve({ ms: performance.now() - start, status: answer.statusCode, bytes }));
      answer.on("error", () => resolve({ ms: performance.now() - start, status: 0, bytes }));
    });
    request.on("timeout", () => request.destroy());
    request.on("error", () => resolve({ ms: performance.now() - start, status: 0, bytes }));
  });

  for (const step of steps) {
    const samples = [];
    const began = performance.now();
    const until = began + seconds * 1000;
    await Promise.all(Array.from({ length: step }, async (_, n) => {
      let turn = n;
      while (performance.now() < until && total < CAPS.requests && !stopped) {
        const started = performance.now();
        total++;
        const sample = await once(urls[turn++ % urls.length]);
        samples.push(sample);
        const bad = samples.filter(s => !s.status || s.status >= 500).length;
        if (samples.length >= 20 && bad / samples.length > 0.2) stopped = "More than 20% of the requests failed.";
        const pause = (step * 1000) / CAPS.perSecond - (performance.now() - started);
        if (pause > 0) await new Promise(r => setTimeout(r, pause));
      }
    }));
    const elapsed = (performance.now() - began) / 1000;
    const times = samples.map(s => s.ms).sort((x, y) => x - y);
    const at = share => times[Math.min(times.length - 1, Math.floor(times.length * share))] ?? 0;
    const statuses = {};
    for (const s of samples) statuses[s.status || "no answer"] = (statuses[s.status || "no answer"] || 0) + 1;
    report.push({ users: step, requests: samples.length, perSecond: samples.length / elapsed, median: at(0.5), slow: at(0.95), failed: samples.filter(s => !s.status || s.status >= 500).length, refused: samples.filter(s => s.status >= 400 && s.status < 500).length, statuses, averageKb: samples.reduce((sum, s) => sum + s.bytes, 0) / Math.max(1, samples.length) / 1024 });
    if (at(0.95) > 5000) stopped ||= "One in 20 requests took longer than 5 seconds.";
    if (total >= CAPS.requests) stopped ||= `The limit of ${CAPS.requests} requests was reached.`;
    if (stopped) break;
  }
  agent.destroy();
  return { target: base.origin, local, paths: urls.map(u => u.pathname + u.search), seconds, total, stopped, steps: report };
}

export function toText(r) {
  const first = r.steps[0];
  const last = r.steps.at(-1);
  const failed = r.steps.reduce((n, s) => n + s.failed, 0);
  const refused = r.steps.reduce((n, s) => n + s.refused, 0);
  const row = cells => cells.map((c, i) => String(c).padStart(i ? 12 : 9)).join("");
  const times = last.slow / Math.max(first.slow, 0.1);
  const held = last.perSecond / Math.max(first.perSecond, 0.1) >= (last.users / first.users) * 0.5 || last.perSecond >= CAPS.perSecond * 0.8;
  return [`Load test on ${r.target}: ${r.paths.join(", ")}`, "",
    row(["Users", "Requests", "Per second", "Median ms", "Slow ms*", "Failed", "Refused", "Size KB"]),
    ...r.steps.map(s => row([s.users, s.requests, s.perSecond.toFixed(0), s.median.toFixed(1), s.slow.toFixed(1), s.failed, s.refused, s.averageKb.toFixed(1)])), "",
    "* 1 in 20 requests was slower than this.",
    failed ? `PROBLEM: ${failed} requests failed.` : refused === r.total ? "UNKNOWN: every request was refused (status 400 to 499). Check the path and the sign-in." : last.slow > 1000 ? "PROBLEM: with more users, some people wait longer than 1 second." : held ? "The app kept up at this load." : `The app got ${times.toFixed(0)} times slower with ${last.users} users. It is close to its limit.`,
    ...(refused && refused < r.total ? [`${refused} requests were refused (status 400 to 499).`] : []),
    ...(r.stopped ? [`Stopped early: ${r.stopped}`] : []),
    r.local ? "This was on your own computer, so real hosting will give other numbers. Compare before and after a change." : "This was a short test. It does not show how the app does over hours."].join("\n");
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url).pathname)) {
  try {
    const args = process.argv.slice(2);
    const flags = {};
    const options = { paths: [] };
    let json;
    const env = name => { if (!process.env[name]) throw new Error(`Set the environment variable ${name} first.`); return process.env[name]; };
    while (args.length) {
      const arg = args.shift();
      if (arg === "--path") options.paths.push(args.shift());
      else if (arg === "--users" || arg === "--seconds") options[arg.slice(2)] = Number(args.shift());
      else if (arg === "--cookie-env") options.cookie = env(args.shift());
      else if (arg === "--bearer-env") options.bearer = env(args.shift());
      else if (arg === "--allow-costly") options.allowCostly = true;
      else if (arg === "--my-test-site") flags.confirmedHost = args.shift();
      else if (arg === "--not-production") flags.notProduction = true;
      else if (arg === "--json") json = true;
      else if (arg.startsWith("-") || options.address) throw new Error(`Unknown option: ${arg}`);
      else options.address = arg;
    }
    if (!options.address) throw new Error("Use: load-test.mjs http://localhost:3000 --path /");
    if (!options.paths.length) options.paths = ["/"];
    const result = await run(options, flags);
    if (result.steps.every(s => s.statuses["no answer"] === s.requests)) throw new Error("Nothing answers at this address. Start the app first.");
    console.log(json ? JSON.stringify(result, null, 2) : toText(result));
    process.exitCode = result.steps.some(s => s.failed) ? 1 : 0;
  } catch (error) {
    console.error(`vibeproof: ${error.message}`);
    process.exitCode = 2;
  }
}
