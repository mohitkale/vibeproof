// Accessibility basics and search basics in the source files.
import { lineAt } from "./source.mjs";
import { checkPage } from "./seo-page.mjs";
import { parseRobots, isAllowed } from "./robots.mjs";

// Reads one tag, including JSX values such as onClick={() => a > b}.
function tagAt(code, index) {
  let depth = 0, quote = "";
  for (let i = index; i < code.length && i < index + 3000; i++) {
    const c = code[i];
    if (quote) { if (c === quote) quote = ""; continue; }
    if (c === '"' || (c === "'" && depth === 0)) quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth <= 0) return code.slice(index, i + 1);
  }
  return "";
}

export function web(project, add) {
  const ui = project.files.filter(f => f.isApp && !f.minified && (/\.(jsx|tsx|vue|svelte|astro|html?)$/.test(f.path) || (f.lang === "js" && /innerHTML|insertAdjacentHTML/.test(f.code))));
  project.facts.uiFiles = ui.length;
  for (const file of ui) {
    const { code } = file;
    const put = (index, finding) => add({ area: "accessibility", severity: "worth", confidence: "likely", file: file.path, line: lineAt(code, index), group: finding.rule, ...finding });
    for (const m of code.matchAll(/<(img|Image|input|select|textarea|div|span|html|meta)\b/g)) {
      const tag = tagAt(code, m.index);
      if (!tag || /\{\s*\.\.\./.test(tag)) continue;
      const has = regex => regex.test(tag);
      if (/^(img|Image)$/.test(m[1]) && !has(/[\s:]alt(=|\s|>|\/)/) && !has(/aria-hidden|role=["'](presentation|none)/) && has(/src/)) put(m.index, {
        rule: "image-no-text", title: "An image has no text description", risk: "People who use a screen reader do not know what the image shows.",
        fix: "Add `alt=\"...\"` that says what the image means. Use `alt=\"\"` if it is only decoration.", verify: "Turn on a screen reader. It reads the description."
      });
      if (/^(input|select|textarea)$/.test(m[1]) && !has(/type=["'{\s]*["']?(hidden|submit|button|image|reset)/) && !has(/aria-label|aria-labelledby|title=/) && !(has(/type=["']file/) && has(/hidden|sr-only|visually/))) {
        const before = code.slice(Math.max(0, m.index - 600), m.index);
        const wrapped = before.search(/<label\b(?![\s\S]*<\/label)/i) >= 0;
        const id = /\bid=(?:["']([^"']+)["']|\{([^}]+)\})/.exec(tag);
        const linked = id && new RegExp(`(?:for|htmlFor)=(?:["']${escape(id[1] || "\0")}["']|\\{${escape(id[2] || "\0")}\\})`).test(code);
        if (!wrapped && !linked) put(m.index, {
          rule: "field-no-label", title: "A form field has no label", risk: "Screen reader users do not know what to type. A placeholder disappears when typing starts.",
          fix: "Add `<label for=\"email\">Email</label>` and the same `id` on the field.", verify: "Click the label. The cursor moves into the field."
        });
      }
      if (/^(div|span)$/.test(m[1]) && has(/\s(?:on[cC]lick|@click|on:click)=/) && !has(/role=/) && !has(/on[kK]ey|@key|on:key/) && !has(/stopPropagation|aria-hidden/)) put(m.index, {
        rule: "click-only-element", title: `A <${m[1]}> works as a button, but only with a mouse`, risk: "People who use a keyboard or a screen reader cannot use it.",
        fix: "Use a real `<button type=\"button\">`.", verify: "Reach it with the Tab key and press Enter. It works."
      });
      if (/^(html|meta)$/.test(m[1]) && file.lang === "js" && !/(^|\/)(layout|_document|root|app)\.[jt]sx$/.test(file.path)) continue;
      if (m[1] === "html" && !has(/\slang=/)) put(m.index, {
        rule: "page-no-language", severity: "small", title: "The page does not say its language", risk: "Screen readers may use the wrong pronunciation.",
        fix: "Add the language, for example `<html lang=\"en\">`.", verify: "The page source shows the right language."
      });
      if (m[1] === "meta" && has(/viewport/) && has(/user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?\b/)) put(m.index, {
        rule: "zoom-blocked", title: "The page stops people from zooming in", risk: "People with low vision cannot make the text bigger.",
        fix: "Remove `maximum-scale` and `user-scalable` from the viewport setting. `touch-action` in the styles and code that stops touch gestures can block zoom too. A game can keep the block on the play area.", verify: "Zoom in on a phone. The text gets bigger."
      });
    }
  }

  // Search basics.
  const seo = (file, line, finding) => add({ area: "seo", severity: "worth", confidence: "likely", file: file.path, line, group: finding.rule, ...finding });
  const pages = project.files.filter(f => f.isApp && f.lang === "html" && /<head|<!doctype/i.test(f.text) && /^([^/]+\/)?((src|app|web|client|frontend|public|static|www|site)\/)*[^/]+\.html?$/.test(f.path) && !/(^|\/)(emails?|templates|legacy|old|lab|captures?|reports?|demo|demos)\//.test(f.path));
  for (const file of pages) for (const problem of checkPage({ html: file.text }).problems) seo(file, problem.line, problem);
  const layout = project.find(/(^|\/)app\/layout\.[jt]sx?$/)[0];
  const next = project.deps.has("next");
  if (next && layout) {
    if (!/export\s+(const\s+metadata|(async\s+)?function\s+generateMetadata)/.test(layout.code)) seo(layout, 1, { rule: "title-missing", title: "The site has no title or description", risk: "Search results and shared links show a poor or empty title.", fix: "Export `metadata` with a title and a description from the layout and from each important page.", verify: "Open the page source. `<title>` names the page." });
    else if (/title\s*:\s*["'`]Create Next App/.test(layout.code)) seo(layout, lineAt(layout.code, layout.code.search(/Create Next App/)), { rule: "title-default", title: "The site still has the starter title \"Create Next App\"", risk: "This is what people see in search results.", fix: "Write a title that says what the page is.", verify: "The browser tab shows your title." });
  }
  if (next) for (const file of project.code) {
    const m = /robots\s*:\s*\{[^}]*index\s*:\s*false/.exec(file.code);
    if (m && /(^|\/)app\/(\([^)]*\)\/)?(layout|page)\.[jt]sx?$/.test(file.path)) seo(file, lineAt(file.code, m.index), { rule: "hidden-from-search", severity: "serious", title: "The site tells search engines to stay away", risk: "Your pages will not appear in Google.", fix: "Remove `index: false` for public pages.", verify: "The page source has no `noindex`." });
  }
  for (const file of project.find(/(^|\/)(public|static|app|src|\.)?\/?robots\.txt$/)) {
    if (!isAllowed(parseRobots(file.text), "Googlebot", "/")) seo(file, lineAt(file.text, Math.max(0, file.text.search(/^\s*disallow:\s*\/\s*$/im))), { rule: "robots-blocks-all", severity: "serious", title: "robots.txt blocks the whole site", risk: "Search engines cannot read your pages.", fix: "Remove `Disallow: /`. Block only private paths such as `/api/`.", verify: "Search Console's robots.txt report shows the home page as allowed." });
  }
  const publicSite = pages.length || (next && layout) || project.deps.has("astro") || project.deps.has("nuxt");
  if (publicSite && !project.files.some(f => /(^|\/)sitemap[^/]*(\.xml|\.[jt]s)$/.test(f.path)) && !project.deps.has("@astrojs/sitemap") && !project.deps.has("next-sitemap")) {
    const file = pages[0] || layout;
    if (file) seo(file, 1, { rule: "sitemap-missing", severity: "small", title: "There is no sitemap", risk: "Search engines may find new pages later. Small sites with good links often do fine without one.", fix: "Add a sitemap.xml with your public pages, and name it in robots.txt.", verify: "Open /sitemap.xml. It lists your public pages." });
  }
  project.facts.pages = pages.length + (layout ? 1 : 0);
}
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
