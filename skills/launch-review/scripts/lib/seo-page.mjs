// Copied from shared/seo-page.mjs by scripts/sync-shared.mjs. Edit that file, not this one.
// Checks one HTML page. Used on source files and on pages from a running site.
import { parseHtml } from "./html.mjs";

const STARTER = /^(vite( \+ \w+)*( app)?|react app|create next app|document|untitled|home|index|my app|app|welcome to nuxt.*|astro( basics)?|svelte app)$/i;

export function checkPage({ html, url, headers = {} }) {
  const page = parseHtml(html);
  const problems = [];
  const lineOf = element => html.slice(0, element?.index || 0).split("\n").length;
  const add = (rule, element, severity, title, risk, fix, verify) => problems.push({ rule, line: lineOf(element), severity, title, risk, fix, verify });
  const all = name => page.elements.filter(e => e.name === name);
  const meta = name => all("meta").find(e => (e.attrs.name || e.attrs.property || "").toLowerCase() === name);

  const titles = all("title").filter(t => !all("svg").length || t.index < (all("body")[0]?.index ?? Infinity));
  const title = titles[0]?.text.replace(/\s+/g, " ").trim() || "";
  if (!title) add("title-missing", all("head")[0], "worth", "The page has no title", "Search results and browser tabs show a poor or empty name.", "Add a `<title>` that says what this page is about.", "The page source has a `<title>` with text.");
  else if (STARTER.test(title)) add("title-default", titles[0], "worth", `The title is still the starter text "${title}"`, "This is what people see in search results.", "Write a title that says what this page is about.", "The browser tab shows your title.");

  const description = meta("description")?.attrs.content?.trim() || "";
  if (!description) add("description-missing", all("head")[0], "small", "The page has no description", "Google picks its own text for the search result, and it may not be the best part.", "Add `<meta name=\"description\">` with one or two sentences for this page.", "The page source has the description.");

  const robots = [headers["x-robots-tag"], ...all("meta").filter(e => /^(robots|googlebot)$/i.test(e.attrs.name || "")).map(e => e.attrs.content)].filter(Boolean).join(",").toLowerCase();
  const hidden = /\b(noindex|none)\b/.test(robots);
  if (hidden) add("hidden-from-search", meta("robots") || meta("googlebot"), "serious", "This page tells search engines to stay away", "The page will not appear in Google.", "Remove `noindex` if the page is public.", "The page source and the headers have no `noindex`.");
  else if (/\bnosnippet\b|max-snippet:\s*0\b/.test(robots)) add("no-snippet", meta("robots"), "worth", "This page does not allow a text preview", "Google needs a preview to show the page in its AI answers.", "Remove `nosnippet` if you want the page to be quoted.", "The page source has no `nosnippet`.");

  const canonicals = all("link").filter(e => /\bcanonical\b/i.test(e.attrs.rel || ""));
  let canonical = canonicals[0]?.attrs.href || "";
  if (canonicals.length > 1) add("canonical-many", canonicals[1], "worth", "The page names more than one main address", "Search engines may ignore all of them.", "Keep one `<link rel=\"canonical\">`.", "The page source has exactly one.");
  if (canonical && /\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)\b/.test(canonical)) add("canonical-localhost", canonicals[0], "serious", "The main address points to your own computer", "Search engines are sent to an address that does not exist for them.", "Use the public address of the site.", "The canonical link opens in a private window.");
  if (url && canonical) {
    try {
      const target = new URL(canonical, url);
      canonical = target.href;
      const here = new URL(url);
      if (target.host !== here.host && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(here.hostname) && !/\/\/localhost/.test(canonical)) add("canonical-other-site", canonicals[0], "worth", `The main address is on another host (${target.host})`, "Search engines will show the other address and not this one.", "Change it if this is not what you want.", "The canonical link has your host name.");
    } catch { add("canonical-broken", canonicals[0], "worth", "The main address is not a valid address", "Search engines ignore it.", "Use a full address that starts with https://.", "The canonical link opens."); }
  }

  const body = all("body")[0];
  const scripts = all("script").filter(e => e.attrs.src || e.attrs.type === "module");
  const words = page.text.split(/\s+/).filter(w => /\p{L}/u.test(w)).length;
  const shell = page.elements.some(e => e.name === "div" && /^(root|app|__next|__nuxt|svelte)$/.test(e.attrs.id || "") && !e.text.trim());
  const needsScript = Boolean(body && scripts.length && (shell || words < 20) && words < 60);
  if (needsScript) add("content-needs-javascript", page.elements.find(e => e.name === "div" && /^(root|app|__next|__nuxt|svelte)$/.test(e.attrs.id || "")) || body, "worth", "The page is empty until JavaScript runs", "Google can run JavaScript, but later and with more ways to fail. Many other crawlers do not run it, so they see an empty page.", "Render public pages on the server or at build time. Pages behind a sign-in can stay as they are.", "Run `curl` on the page. The main text is in the answer.");

  const headings = all("h1");
  if (body && !needsScript && !headings.length) add("heading-missing", body, "small", "The page has no main heading", "Readers and screen readers cannot tell quickly what the page is about.", "Add one `<h1>` that names the topic.", "The page source has an `<h1>` with text.");

  const data = [];
  for (const script of all("script").filter(e => /application\/ld\+json/i.test(e.attrs.type || ""))) {
    try {
      const json = JSON.parse(script.text);
      const items = [json].flat().flatMap(x => x?.["@graph"] || x);
      data.push(...items.map(x => [x?.["@type"]].flat().join("/")).filter(Boolean));
      if (!items.some(x => x?.["@type"])) add("structured-data-no-type", script, "small", "The structured data has no type", "Search engines cannot use it.", "Add `@context` and `@type` from schema.org.", "Google's Rich Results Test reads it.");
    } catch { add("structured-data-broken", script, "worth", "The structured data is not valid JSON", "Search engines skip it, so rich results do not appear.", "Fix the JSON, often a missing quote or an extra comma.", "Google's Rich Results Test reads it."); }
  }
  const links = all("a");
  const dead = links.filter(e => !e.attrs.href && (e.attrs.onclick || !e.attrs.name && !e.attrs.id));
  if (dead.length) add("link-no-address", dead[0], "worth", `${dead.length} link${dead.length > 1 ? "s have" : " has"} no address`, "Search engines follow only links with an `href`, so they may not find the next page.", "Use `<a href=\"/page\">`.", "The link opens in a new tab.");

  return {
    problems,
    facts: { title, description, canonical, hidden, words, needsScript, h1: headings.length, headings: all("h2").length + all("h3").length, structuredData: data, language: all("html")[0]?.attrs.lang || "", images: all("img").length, imagesWithoutText: all("img").filter(e => !("alt" in e.attrs)).length, dates: all("time").length, author: Boolean(meta("author")) || /"author"/.test(html), links: links.map(e => e.attrs.href).filter(Boolean) }
  };
}
