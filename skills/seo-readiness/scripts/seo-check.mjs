#!/usr/bin/env node
// Reads a few public pages the way a crawler without JavaScript does.
//   node seo-check.mjs https://example.com [--pages 10] [--json]
import fs from "node:fs";
import { checkPage } from "./lib/seo-page.mjs";
import { isAllowed, parseRobots } from "./lib/robots.mjs";

const SEARCH = [["Googlebot", "Google Search and its AI answers"], ["Bingbot", "Bing"], ["OAI-SearchBot", "ChatGPT search"], ["Claude-SearchBot", "Claude search"], ["PerplexityBot", "Perplexity"]];
const TRAINING = [["GPTBot", "OpenAI"], ["ClaudeBot", "Anthropic"], ["Google-Extended", "Google Gemini"]];
const LEVEL = { serious: 0, worth: 1, small: 2 };

export async function check(address, { pages: max = 10 } = {}) {
  const start = new URL(address);
  if (!/^https?:$/.test(start.protocol) || start.username) throw new Error("Give an address such as https://example.com");
  const problems = [];
  const add = (page, severity, title, risk, fix, verify, rule) => problems.push({ page, severity, title, risk, fix, verify, rule });
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(start.hostname);
  const get = async url => {
    let current = new URL(url);
    for (let hop = 0; hop < 6; hop++) {
      const answer = await fetch(current, { redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { "user-agent": "Mozilla/5.0 (compatible; vibeproof-seo-check)", accept: "text/html,*/*" } });
      const next = answer.headers.get("location");
      if (answer.status >= 300 && answer.status < 400 && next) {
        await answer.body?.cancel();
        const target = new URL(next, current);
        if (target.hostname.replace(/^www\./, "") !== start.hostname.replace(/^www\./, "")) return { url: target.href, status: answer.status, text: "", headers: {}, hops: hop + 1, left: target.host };
        current = target;
        continue;
      }
      return { url: current.href, status: answer.status, text: (await answer.text()).slice(0, 3_000_000), headers: Object.fromEntries(answer.headers), hops: hop };
    }
    return { url: current.href, status: 310, text: "", headers: {}, hops: 6 };
  };

  const home = await get(start);
  if (home.left) throw new Error(`This address sends visitors to ${home.left}. Check that site instead.`);
  if (home.status !== 200) add(home.url, "serious", `The page answers with status ${home.status}`, "Search engines only list pages that answer with status 200.", "Make the page answer with 200, or check the address.", "Open it in a private window.", "status");
  const origin = new URL(home.url).origin;
  if (!local && origin.startsWith("http:")) add(home.url, "worth", "The site does not use https", "Browsers show a warning, and Google prefers the https page.", "Turn on https at your host, and redirect http to it.", "The http address opens the https page.", "https");

  const robotsAnswer = await get(`${origin}/robots.txt`);
  const hasRobots = robotsAnswer.status === 200 && !/^\s*</.test(robotsAnswer.text);
  const robots = parseRobots(hasRobots ? robotsAnswer.text : "");
  if (robotsAnswer.status >= 500 || robotsAnswer.status === 429) add(`${origin}/robots.txt`, "serious", `robots.txt answers with status ${robotsAnswer.status}`, "Google stops reading the site while robots.txt fails.", "Make it answer with 200, or 404 if you have none.", "Open /robots.txt.", "robots-error");
  const crawlers = SEARCH.map(([name, use]) => ({ name, use, kind: "search", allowed: isAllowed(robots, name, new URL(home.url).pathname) }));
  const training = TRAINING.map(([name, use]) => ({ name, use, kind: "training", allowed: isAllowed(robots, name, new URL(home.url).pathname) }));
  for (const c of crawlers.filter(c => !c.allowed)) add(`${origin}/robots.txt`, c.name === "Googlebot" ? "serious" : "worth", `robots.txt blocks ${c.name}`, `The site can be missing from ${c.use}.`, "Remove the rule if you want to be found there.", "Run this check again.", "crawler-blocked");

  const sitemapUrl = robots.sitemaps[0] ? new URL(robots.sitemaps[0], origin).href : `${origin}/sitemap.xml`;
  let sitemap = { url: sitemapUrl, found: false, pages: 0 };
  let listed = [];
  const sitemapPath = new URL(sitemapUrl).pathname;
  const mapAnswer = await get(`${origin}${sitemapPath}`).catch(() => ({ status: 0, text: "" }));
  if (mapAnswer.status === 200 && /<(urlset|sitemapindex)\b/.test(mapAnswer.text)) {
    listed = [...mapAnswer.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(m => m[1].replace(/&amp;/g, "&"));
    sitemap = { url: sitemapUrl, found: true, pages: listed.length, index: /<sitemapindex/.test(mapAnswer.text) };
    if (listed.some(u => /\/\/(localhost|127\.0\.0\.1)/.test(u))) add(sitemapUrl, "serious", "The sitemap lists addresses on your own computer", "Search engines cannot open them.", "Use the public address when you build the sitemap.", "Open the sitemap. Every address has your domain.", "sitemap-localhost");
  } else add(sitemapUrl, "small", "There is no sitemap", "Search engines may find new pages later. A small site with good links often does fine without one.", "Add a sitemap.xml with your public pages, and name it in robots.txt.", "Open /sitemap.xml.", "sitemap-missing");

  const missing = await get(`${origin}/vibeproof-check-${Date.now().toString(36)}`).catch(() => null);
  if (missing?.status === 200) add(missing.url, "worth", "A page that does not exist answers with status 200", "Search engines can fill up with empty pages, and spend less time on the real ones.", "Answer with status 404 for unknown addresses.", "Open a made-up address and look at the status in the network tab.", "soft-404");

  const pages = [];
  const queue = [home.url];
  const seen = new Set();
  const enqueue = link => {
    try {
      const url = new URL(link, home.url);
      url.hash = "";
      if (url.hostname.replace(/^www\./, "") !== new URL(origin).hostname.replace(/^www\./, "") && !(local && listed.includes(link))) return;
      const here = new URL(url.pathname + url.search, origin).href;
      if (!/\.(png|jpe?g|gif|svg|webp|pdf|zip|css|js|xml|txt|ico|mp4|json)$/i.test(url.pathname) && !queue.includes(here)) queue.push(here);
    } catch { /* not an address */ }
  };
  if (!sitemap.index) listed.slice(0, 50).forEach(enqueue);
  while (queue.length && pages.length < max) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    if (url !== home.url && !isAllowed(robots, "Googlebot", new URL(url).pathname)) continue;
    const answer = url === home.url ? home : await get(url).catch(() => null);
    if (!answer || answer.left) continue;
    if (answer.status !== 200) { if (url !== home.url) add(url, "worth", `A linked page answers with status ${answer.status}`, "Visitors and search engines reach a dead end.", "Fix the link or the page.", "Open the page.", "status"); continue; }
    if (!/html/.test(answer.headers["content-type"] || "")) continue;
    const { problems: found, facts } = checkPage({ html: answer.text, url: answer.url, headers: answer.headers });
    for (const { line, ...p } of found) problems.push({ page: answer.url, ...p });
    pages.push({ url: answer.url, ...facts, outsideLinks: new Set(facts.links.filter(l => /^https?:/.test(l) && !l.startsWith(origin)).map(l => { try { return new URL(l).host; } catch { return ""; } })).size, links: facts.links.length });
    facts.links.forEach(enqueue);
    if (!local) await new Promise(r => setTimeout(r, 200));
  }
  for (const key of ["title", "description"]) {
    const same = Map.groupBy(pages.filter(p => p[key] && !p.hidden), p => p[key]);
    for (const [text, group] of same) if (group.length > 1) add(group[0].url, key === "title" ? "worth" : "small", `${group.length} pages have the same ${key}: "${text.slice(0, 60)}"`, "People and search engines cannot tell the pages apart.", `Write a ${key} for each page.`, "Run this check again.", `${key}-same`);
  }
  const llms = await get(`${origin}/llms.txt`).catch(() => null);
  problems.sort((a, b) => LEVEL[a.severity] - LEVEL[b.severity]);
  return { site: origin, local, pages, problems, crawlers, training, hasRobots, sitemap, llmsTxt: llms?.status === 200 && !/^\s*</.test(llms.text), more: queue.some(u => !seen.has(u)) };
}

export function toText(r) {
  const word = { serious: "Serious", worth: "Worth fixing", small: "Small" };
  const text = value => String(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
  const list = Map.groupBy(r.problems, p => `${p.severity}|${p.title}`);
  return [`# Search readiness: ${r.site}`, "", r.problems.length ? `${list.size} thing${list.size > 1 ? "s" : ""} to look at on ${r.pages.length} page${r.pages.length === 1 ? "" : "s"}.` : `Nothing to fix was found on ${r.pages.length} page${r.pages.length === 1 ? "" : "s"}.`,
    ...[...list.values()].flatMap(group => ["", `## [${word[group[0].severity]}] ${text(group[0].title)}`, "", `- **Where:** ${text(group[0].page)}${group.length > 1 ? ` and ${group.length - 1} more` : ""}`, `- **Why it matters:** ${group[0].risk}`, `- **Smallest fix:** ${group[0].fix}`, `- **How to check:** ${group[0].verify}`]),
    "", "## Who may read the site", "", "| Crawler | For | robots.txt |", "| --- | --- | --- |", ...r.crawlers.map(c => `| ${c.name} | ${c.use} | ${c.allowed ? "allowed" : "BLOCKED"} |`), ...r.training.map(c => `| ${c.name} | AI training at ${c.use} | ${c.allowed ? "allowed" : "blocked"}, your choice |`),
    "", "## What each page gives without JavaScript", "", "| Page | Words | Main heading | Sections | Structured data | Dates | Author | Other sites linked |", "| --- | ---: | ---: | ---: | --- | ---: | --- | ---: |",
    ...r.pages.map(p => `| ${text(new URL(p.url).pathname)} | ${p.words} | ${p.h1} | ${p.headings} | ${text(p.structuredData.join(", ") || "none")} | ${p.dates} | ${p.author ? "yes" : "no"} | ${p.outsideLinks} |`),
    "", `Sitemap: ${r.sitemap.found ? `${r.sitemap.pages} addresses` : "none"}. llms.txt: ${r.llmsTxt ? "present" : "none"}. Google Search does not use llms.txt, so it is not a problem either way.`,
    "", "Not checked: if the text is good or true, how fast the pages are, what Google has indexed, and your position in results. No tool can promise a place in search or AI answers.", ...(r.more ? ["More pages exist than were read. Use --pages to read up to 30."] : [])].join("\n");
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url).pathname)) {
  try {
    const args = process.argv.slice(2);
    let address, json, pages = 10;
    while (args.length) {
      const arg = args.shift();
      if (arg === "--json") json = true;
      else if (arg === "--pages") pages = Math.min(30, Math.max(1, Number(args.shift()) || 10));
      else if (arg.startsWith("-") || address) throw new Error(`Unknown option: ${arg}`);
      else address = arg;
    }
    if (!address) throw new Error("Use: seo-check.mjs https://example.com");
    const result = await check(/^https?:\/\//.test(address) ? address : `https://${address}`, { pages });
    console.log(json ? JSON.stringify(result, null, 2) : toText(result));
  } catch (error) {
    console.error(`vibeproof: ${error.cause?.code === "ECONNREFUSED" ? "Nothing answers at this address. Start the app first." : error.message}`);
    process.exitCode = 2;
  }
}
