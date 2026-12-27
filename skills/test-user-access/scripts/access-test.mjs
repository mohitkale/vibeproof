#!/usr/bin/env node
// Two test users try to read and change each other's records in a running app.
//   node access-test.mjs plan.json [--my-test-site host] [--not-production] [--json]
import fs from "node:fs";
import crypto from "node:crypto";
import { checkTarget } from "./lib/target.mjs";

const pick = (value, path) => String(path).split(".").reduce((v, key) => v?.[key], value);

export async function run(plan, flags = {}) {
  const { url: base, local } = checkTarget(plan.baseUrl, flags);
  const run = crypto.randomBytes(4).toString("hex");
  const results = [];
  let requests = 0;

  const fill = (value, data) => {
    if (typeof value === "string") {
      const whole = /^\{(\w+)\}$/.exec(value);
      if (whole && data[whole[1]] !== undefined) return data[whole[1]];
      return value.replace(/\{env:(\w+)\}|\{(\w+)\}/g, (all, env, key) => {
        if (env) { if (!process.env[env]) throw new Error(`Set the environment variable ${env} first.`); return process.env[env]; }
        return data[key] === undefined ? all : String(data[key]);
      });
    }
    if (Array.isArray(value)) return value.map(v => fill(v, data));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, data)]));
    return value;
  };

  async function call(step, data, user) {
    const url = new URL(fill(step.path, Object.fromEntries(Object.entries(data).map(([k, v]) => [k, encodeURIComponent(v)]))), base);
    if (url.origin !== base.origin) throw new Error(`The plan has an address on another site: ${url.origin}`);
    if (++requests > 200) throw new Error("Stopped after 200 requests.");
    const headers = { origin: base.origin, "user-agent": "vibeproof-access-test", ...fill(step.headers || {}, data), ...(user?.headers || {}) };
    if (user?.cookies.size) headers.cookie = [...user.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    let body;
    if (step.body !== undefined) { body = JSON.stringify(fill(step.body, data)); headers["content-type"] = "application/json"; }
    const answer = await fetch(url, { method: step.method || "GET", headers, body, redirect: "manual", signal: AbortSignal.timeout(15_000) });
    for (const line of user ? answer.headers.getSetCookie() : []) { const [pair] = line.split(";"); user.cookies.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)); }
    const text = (await answer.text()).slice(0, 2_000_000);
    let json;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: answer.status, ok: answer.ok, text, json };
  }

  async function signIn(letter) {
    const user = { letter, name: `Test user ${letter}`, cookies: new Map(), headers: {} };
    const own = plan.users?.[letter];
    user.data = { email: `vibeproof-${letter.toLowerCase()}-${run}@example.test`, password: `Vp-${crypto.randomBytes(9).toString("base64url")}-1`, name: `Vibeproof ${letter}`, ...(own ? fill(own, {}) : {}) };
    if (plan.signUp && !own) {
      const made = await call(plan.signUp, user.data, user);
      if (!made.ok && made.status !== 302 && made.status !== 303) throw new Error(`${user.name} could not be created (status ${made.status}).`);
    }
    if (plan.signIn) {
      const done = await call(plan.signIn, user.data, user);
      if (!done.ok && done.status !== 302 && done.status !== 303) throw new Error(`${user.name} could not sign in (status ${done.status}).`);
      if (plan.signIn.tokenFrom) {
        const token = pick(done.json, plan.signIn.tokenFrom);
        if (!token) throw new Error("The sign-in answer has no token at the place that the plan names.");
        user.headers.authorization = `Bearer ${token}`;
      }
    }
    if (own?.headers) user.headers = { ...user.headers, ...fill(own.headers, {}) };
    if (!user.cookies.size && !Object.keys(user.headers).length) throw new Error(`${user.name} has no cookie or token after signing in.`);
    return user;
  }

  const a = await signIn("A");
  const b = await signIn("B");
  const add = (record, who, action, outcome, detail) => results.push({ record, who, action, outcome, detail });

  for (const record of plan.records) {
    for (const [owner, other] of [[a, b], [b, a]]) {
      const marker = `vibeproof-${run}-${owner.letter}-${crypto.randomBytes(3).toString("hex")}`;
      const data = { ...owner.data, marker };
      const create = async () => {
        const made = await call(record.create, data, owner);
        data.id = pick(made.json, record.create.idFrom || "id");
        return made;
      };
      const made = await create();
      if (!made.ok || data.id === undefined) { add(record.name, owner.name, "create own record", "unknown", `Status ${made.status}. No record, so nothing could be tested.`); continue; }
      const asOwner = () => call(record.read, data, owner);
      const before = await asOwner();
      if (!before.text.includes(marker)) { add(record.name, owner.name, "read own record", "unknown", `Status ${before.status}. The test text is not in the answer, so the other checks would prove nothing.`); continue; }

      const judgeRead = (answer, who, action) => {
        const leaked = answer.text.includes(marker);
        const outcome = leaked ? "leak" : answer.status >= 500 || answer.status === 429 ? "unknown" : "blocked";
        add(record.name, who, action, outcome, leaked ? `Status ${answer.status}. The answer has ${owner.name}'s private text.` : `Status ${answer.status}.`);
      };
      judgeRead(await call(record.read, data, other), other.name, `read a record of ${owner.name}`);
      judgeRead(await call(record.read, data, null), "Visitor without an account", `read a record of ${owner.name}`);
      if (record.list) judgeRead(await call(record.list, data, other), other.name, `find a record of ${owner.name} in the list`);

      for (const [step, verb] of [[record.update, "change"], [record.delete, "delete"]]) {
        if (!step) continue;
        for (const [user, who] of [[other, other.name], [null, "Visitor without an account"]]) {
          const changed = `changed-${crypto.randomBytes(4).toString("hex")}`;
          const answer = await call(step, { ...data, marker: changed }, user);
          // The status alone proves nothing. Look at the record again as its owner.
          const after = await asOwner();
          const harmed = verb === "change" ? after.text.includes(changed) : !after.text.includes(marker) && (after.status === 404 || after.status === 410 || after.ok);
          const unclear = !harmed && (answer.status === 429 || answer.status >= 500 || !after.text.includes(marker));
          add(record.name, who, `${verb} a record of ${owner.name}`, harmed ? "leak" : unclear ? "unknown" : "blocked", harmed ? `Status ${answer.status}. The record was really ${verb}d.` : `Status ${answer.status}. The record is unchanged.`);
          if (harmed && verb === "delete") await create();
          if (harmed && verb === "change" && record.update) await call(record.update, data, owner);
        }
      }
      if (record.delete) {
        const gone = await call(record.delete, data, owner);
        if (!gone.ok) add(record.name, owner.name, "clean up own record", "unknown", `Status ${gone.status}. Delete the test record ${data.id} by hand.`);
      }
    }
  }
  const count = outcome => results.filter(r => r.outcome === outcome).length;
  return { target: base.origin, local, requests, results, leaks: count("leak"), blocked: count("blocked"), unknown: count("unknown"), accounts: plan.users ? [] : [a.data.email, b.data.email] };
}

export function toText(r) {
  const word = { leak: "PROBLEM", blocked: "ok", unknown: "UNKNOWN" };
  const line = r.leaks ? `PROBLEM: ${r.leaks} of ${r.results.length} tries got through.` : r.unknown || !r.results.length ? `UNKNOWN: ${r.unknown} of ${r.results.length} tries gave no clear answer.` : `All ${r.results.length} tries were blocked.`;
  return [`Access test on ${r.target}`, line, "", ...r.results.map(x => `${word[x.outcome].padEnd(8)} ${x.record}: ${x.who} tried to ${x.action}. ${x.detail}`), "",
    ...(r.accounts.length ? [`Test accounts left in the app: ${r.accounts.join(", ")}`] : []), "Only the records and actions in the plan were tested."].join("\n");
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url).pathname)) {
  try {
    const args = process.argv.slice(2);
    const flags = {};
    let file, json;
    while (args.length) {
      const arg = args.shift();
      if (arg === "--my-test-site") flags.confirmedHost = args.shift();
      else if (arg === "--not-production") flags.notProduction = true;
      else if (arg === "--json") json = true;
      else if (arg.startsWith("-") || file) throw new Error(`Unknown option: ${arg}`);
      else file = arg;
    }
    if (!file) throw new Error("Use: access-test.mjs plan.json");
    const plan = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(plan.records) || !plan.records.length || plan.records.some(r => !r.name || !r.create?.path || !r.read?.path)) throw new Error("The plan needs at least one record with a name, a create step and a read step.");
    const result = await run(plan, flags);
    console.log(json ? JSON.stringify(result, null, 2) : toText(result));
    process.exitCode = result.leaks ? 1 : result.unknown || !result.results.length ? 3 : 0;
  } catch (error) {
    console.error(`vibeproof: ${error.cause?.code === "ECONNREFUSED" ? "Nothing answers at this address. Start the app first." : error.message}`);
    process.exitCode = 2;
  }
}
