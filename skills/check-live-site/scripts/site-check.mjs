#!/usr/bin/env node
// Looks at a running site from the outside, as any visitor's browser does. It only reads.
//   node site-check.mjs https://example.com --my-site example.com [--json]
import fs from "node:fs";
import { findKeys } from "./lib/keys.mjs";

const LEVEL = { blocker: 0, serious: 1, worth: 2, small: 3 };
const WORD = { blocker: "Blocker", serious: "Serious", worth: "Worth fixing", small: "Small" };
const MAX_FILES = 40;
const MAX_BYTES = 5_000_000;
const SIGN_IN = /session|token|auth|\bsid\b|jwt/i;
export const isLocal = host => /^(localhost|.+\.localhost|127(\.\d{1,3}){3}|\[::1\])$/.test(host);

export function checkOwner(address, mySite) {
  let url;
  try { url = new URL(address); } catch { throw new Error("Give a full address, such as https://example.com"); }
  if (!/^https?:$/.test(url.protocol)) throw new Error("The address must start with http:// or https://");
  if (url.username || url.password) throw new Error("Do not put a password in the address.");
  if (!isLocal(url.hostname) && mySite?.toLowerCase() !== url.hostname) throw new Error(`Ask the user: "Is ${url.hostname} your own site?" After a clear yes, add --my-site ${url.hostname}`);
  return url;
}

async function readText(answer) {
  const chunks = [];
  let size = 0;
  if (!answer.body) return "";
  for await (const chunk of answer.body) {
    size += chunk.length;
    if (size > MAX_BYTES) break;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function check(address, { mySite, wait = 100 } = {}) {
  const start = checkOwner(address, mySite);
  const local = isLocal(start.hostname);
  const problems = [];
  const add = (severity, where, title, risk, fix, verify, rule) => problems.push({ rule, severity, where, title, risk, fix, verify });
  let requests = 0;
  const get = async (url, headers = {}) => {
    if (requests++ && !local) await new Promise(r => setTimeout(r, wait));
    const answer = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { "user-agent": "Mozilla/5.0 (compatible; vibeproof-site-check)", ...headers } });
    return { url: String(url), status: answer.status, headers: answer.headers, cookies: answer.headers.getSetCookie(), text: await readText(answer) };
  };
  // Never follows a link to another site, except between example.com and www.example.com.
  const bare = host => host.replace(/^www\./, "");
  const open = async (url, headers) => {
    let current = new URL(url);
    const cookies = [];
    for (let hop = 0; hop < 6; hop++) {
      const answer = await get(current, headers);
      cookies.push(...answer.cookies);
      const next = answer.headers.get("location");
      if (answer.status < 300 || answer.status >= 400 || !next) return { ...answer, cookies };
      const target = new URL(next, current);
      if (bare(target.hostname) !== bare(start.hostname)) throw new Error(`This address sends visitors to ${target.host}. Check that site instead, if it is yours.`);
      current = target;
    }
    throw new Error("The address sends visitors in a circle.");
  };

  const home = await open(start);
  const site = new URL(home.url);
  if (home.status >= 400) throw new Error(`The page answers with status ${home.status}. Check the address, or open the site to visitors first.`);
  const header = name => home.headers.get(name) || "";
  const https = site.protocol === "https:";

  // Connection
  if (!local && !https) add("serious", home.url, "The site does not use https", "Anyone on the same network can read and change what your visitors see and send.", "Turn on https at your host, and send http visitors to it.", "The http address opens the https page.", "no-https");
  if (!local && https) {
    const plain = await get(`http://${site.host}/`).catch(() => null);
    if (plain && plain.status < 300) add("worth", `http://${site.host}/`, "The http address does not send visitors to https", "Some visitors stay on a page that others can read and change.", "Turn on \"always use https\" at your host.", "Open the http address. The browser ends up on https.", "no-https-redirect");
    if (!header("strict-transport-security")) add("worth", home.url, "Browsers are not told to always use https", "The first visit through http can be read or changed on an open network.", "Add the header `Strict-Transport-Security: max-age=31536000`.", "Run this check again.", "header-hsts");
  }

  // Protection headers
  const csp = header("content-security-policy");
  const metaCsp = /<meta[^>]+http-equiv=["']?content-security-policy/i.test(home.text);
  if (!csp && !metaCsp) add("worth", home.url, "There is no Content Security Policy", "If a bad script gets into a page, nothing stops it from running or sending data away.", "Add a `Content-Security-Policy` header. Start with `Content-Security-Policy-Report-Only`, so that you see what it would block.", "Run this check again, and use every part of the site.", "header-csp");
  if (!/frame-ancestors/i.test(csp) && !header("x-frame-options")) add("worth", home.url, "Other websites can show your site inside their page", "A bad page can hide your site under its own buttons, and make visitors click things they do not see.", "Add `Content-Security-Policy: frame-ancestors 'self'`, or `X-Frame-Options: SAMEORIGIN`.", "Run this check again.", "header-frames");
  if (!/nosniff/i.test(header("x-content-type-options"))) add("small", home.url, "Browsers may guess the type of a file", "A file that a user uploaded could run as a script.", "Add the header `X-Content-Type-Options: nosniff`.", "Run this check again.", "header-nosniff");
  const maker = header("x-powered-by") || (/\d/.test(header("server")) ? header("server") : "");
  if (maker) add("small", home.url, `The site tells visitors which software it uses: ${maker.slice(0, 60)}`, "It helps people who look for sites with known problems.", "Turn this header off in your framework or host.", "Run this check again.", "header-software");
  const other = "https://vibeproof-check.example";
  const cors = await get(home.url, { origin: other });
  if (cors.headers.get("access-control-allow-origin") === other && cors.headers.get("access-control-allow-credentials") === "true") add("serious", home.url, "Any other website may read data as your signed-in user", "A bad page can use a visitor's sign-in to read their data from your site.", "Allow only your own addresses in the CORS settings.", "Run this check again.", "open-cors");

  // Cookies
  const cookies = [];
  for (const line of home.cookies) {
    const name = line.slice(0, line.indexOf("=")).trim();
    if (!name || cookies.some(c => c.name === name)) continue;
    const cookie = { name: name.slice(0, 60), httpOnly: /;\s*httponly/i.test(line), secure: /;\s*secure/i.test(line), sameSite: /;\s*samesite=(\w+)/i.exec(line)?.[1] || "not set" };
    cookies.push(cookie);
    if (!SIGN_IN.test(name) || /csrf|xsrf/i.test(name)) continue;
    if (!cookie.httpOnly) add("worth", `Cookie "${cookie.name}"`, "A cookie that looks like a sign-in can be read by scripts", "If a bad script gets into the page, it can steal the sign-in.", "Set `HttpOnly` on the cookie. Some sign-in libraries need it to be readable. Then a Content Security Policy matters more.", "Type `document.cookie` in the browser console. The cookie is not shown.", "cookie-readable");
    if (https && !cookie.secure) add("worth", `Cookie "${cookie.name}"`, "A cookie that looks like a sign-in may be sent without https", "On an open network, someone can copy the sign-in.", "Set `Secure` on the cookie.", "Look at the cookie in the developer tools. \"Secure\" is ticked.", "cookie-not-secure");
    if (/none/i.test(cookie.sameSite)) add("worth", `Cookie "${cookie.name}"`, "Other websites may send requests as your user", "A bad page can make a signed-in visitor's browser change their data (CSRF).", "Use `SameSite=Lax`. If you need `None`, check the `Origin` header or a CSRF token on every change.", "Look at the cookie in the developer tools.", "forged-requests");
  }

  // The files that every visitor's browser gets
  const same = (link, base) => {
    try {
      const url = new URL(link, base);
      url.hash = "";
      return url.origin === site.origin ? url.href : null;
    } catch { return null; }
  };
  const queue = [];
  const want = url => { if (url && !queue.includes(url)) queue.push(url); };
  const elsewhere = new Set();
  for (const m of home.text.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)=["']([^"']+)["'][^>]*>/gi)) {
    if (/^<link/i.test(m[0]) && !/rel=["']?(?:modulepreload|preload)/i.test(m[0])) continue;
    if (/^<link/i.test(m[0]) && !/\.m?js(?:$|\?)/.test(m[1])) continue;
    const url = same(m[1], home.url);
    if (url) want(url);
    else try { elsewhere.add(new URL(m[1], home.url).host); } catch { /* not an address */ }
  }
  const report = (where, text) => {
    const seen = new Set();
    for (const k of findKeys(text)) {
      if (seen.has(k.kind)) continue;
      seen.add(k.kind);
      const line = text.slice(0, k.index).split("\n").length;
      add(k.severity, `${where}, line ${line}`, `${k.sure ? "" : "Possible: "}${k.kind} in a file that every visitor gets`, "Every visitor can copy it and use it: read your data or spend your money. Treat it as stolen.", "Create a new key and turn off the old one. Use the key only on the server.", "Run this check again. The old key no longer works at the provider.", "key-in-browser");
    }
  };
  report(home.url, home.text);
  const maps = [];
  let read = 0;
  while (read < queue.length && read < MAX_FILES) {
    const url = queue[read++];
    const answer = await get(url).catch(() => null);
    if (!answer || answer.status !== 200 || /text\/html/i.test(answer.headers.get("content-type") || "")) continue;
    report(url, answer.text);
    for (const m of answer.text.matchAll(/["'`](\.{0,2}\/?[\w@~./-]*[\w-]+\.m?js)["'`]/g)) {
      const link = m[1];
      if (/^(\.|\/)/.test(link)) want(same(link, url));
      else if (/^static\/chunks\//.test(link)) want(same(`/_next/${link}`, url));
      else if (/^assets\//.test(link)) want(same(`/${link}`, url));
    }
    const map = /\/\/[#@]\s*sourceMappingURL=(?!data:)(\S+)\s*$/.exec(answer.text.slice(-500));
    if (map && maps.length < 3) {
      const found = same(map[1], url);
      const body = found && await get(found).catch(() => null);
      if (body?.status === 200 && /"sources(?:Content)?"\s*:/.test(body.text)) maps.push(found);
    }
  }
  if (maps.length) add("small", maps[0], "Visitors can read your original source code", "It shows your comments, file names and unused code. That is fine for an open-source project.", "Turn off source maps for the live build, or send them only to your error tracker.", "Open the address of the .map file. The answer is 404.", "source-map");

  // Files that must never be public. The answer is checked and thrown away.
  for (const [name, looksReal, severity, title] of [
    [".env", t => /^\s*(?:export\s+)?[A-Z][A-Z0-9_]{2,}\s*=/m.test(t), "blocker", "The settings file with your secrets is public"],
    [".env.local", t => /^\s*(?:export\s+)?[A-Z][A-Z0-9_]{2,}\s*=/m.test(t), "blocker", "The settings file with your secrets is public"],
    [".git/HEAD", t => /^ref: refs\//.test(t) || /^[0-9a-f]{40}\s*$/.test(t), "blocker", "Your whole code history is public"]
  ]) {
    const answer = await get(`${site.origin}/${name}`).catch(() => null);
    if (answer?.status === 200 && !/^\s*</.test(answer.text) && looksReal(answer.text)) add(severity, `${site.origin}/${name}`, title, "Anyone can download it and use every secret in it.", "Remove the file from the public folder, block names that start with a dot, and create new values for every secret.", "Open the address. The answer is 404.", "file-public");
  }

  // An address that does not exist
  const missing = await get(`${site.origin}/vibeproof-check-${Date.now().toString(36)}`).catch(() => null);
  if (missing && /\bat .+\(?(?:\/|[A-Z]:\\|node:|file:).+:\d+:\d+\)?|Traceback \(most recent call last\)|Werkzeug Debugger|DEBUG = True/.test(missing.text.slice(0, 200_000)) && !/<script/i.test(missing.text.slice(0, 50))) add("worth", missing.url, "The error page shows internal details", "It shows file names, versions and sometimes data. That helps an attacker and confuses a visitor.", "Turn off debug mode in the live app, and show a short message.", "Open a made-up address. The page shows no file names.", "error-details-shown");

  problems.sort((a, b) => LEVEL[a.severity] - LEVEL[b.severity]);
  return { site: site.origin, page: home.url, local, problems, cookies, files: read, more: queue.length > read, elsewhere: [...elsewhere], requests };
}

export function toText(r) {
  const text = v => String(v).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ").slice(0, 300);
  return [`# Live site check: ${r.site}`, "", r.problems.length ? `${r.problems.length} thing${r.problems.length > 1 ? "s" : ""} to look at.` : "Nothing to fix was found in what was checked.",
    ...r.problems.flatMap(p => ["", `## [${WORD[p.severity]}] ${text(p.title)}`, "", `- **Where:** ${text(p.where)}`, `- **What could happen:** ${p.risk}`, `- **Smallest fix:** ${p.fix}`, `- **How to check:** ${p.verify}`]),
    "", "## What was read", "", `- The page ${text(r.page)} and ${r.files} script file${r.files === 1 ? "" : "s"} from the same site, with ${r.requests} normal requests.${r.more ? ` There are more files than the limit of ${MAX_FILES}.` : ""}`,
    `- Cookies on this page: ${r.cookies.map(c => `${text(c.name)} (HttpOnly ${c.httpOnly ? "yes" : "no"}, Secure ${c.secure ? "yes" : "no"}, SameSite ${text(c.sameSite)})`).join("; ") || "none"}.`,
    ...(r.elsewhere.length ? [`- Not read: scripts from ${r.elsewhere.slice(0, 8).map(text).join(", ")}.`] : []),
    "", "Not checked: pages behind the sign-in and their cookies, forms, whether text can be injected, and every other page. This is not a security test by a professional."].join("\n");
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url).pathname)) {
  try {
    const args = process.argv.slice(2);
    let address, json, mySite;
    while (args.length) {
      const arg = args.shift();
      if (arg === "--json") json = true;
      else if (arg === "--my-site" && args.length) mySite = args.shift();
      else if (arg.startsWith("-") || address) throw new Error(`Unknown option: ${arg}`);
      else address = arg;
    }
    if (!address) throw new Error("Use: site-check.mjs https://example.com --my-site example.com");
    const result = await check(address, { mySite });
    console.log(json ? JSON.stringify(result, null, 2) : toText(result));
  } catch (error) {
    console.error(`vibeproof: ${error.cause?.code === "ECONNREFUSED" ? "Nothing answers at this address. Start the app first." : error.message}`);
    process.exitCode = 2;
  }
}
