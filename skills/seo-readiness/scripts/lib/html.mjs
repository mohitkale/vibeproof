// Copied from shared/html.mjs by scripts/sync-shared.mjs. Edit that file, not this one.
// A small HTML reader. Good enough for page checks, not a full parser.
const RAW = new Set(["script", "style", "noscript", "template", "textarea", "title"]);
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export const decode = text => text.replace(/&(#x?[\da-f]+|\w+);/gi, (all, name) => {
  if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? all;
  const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : all;
});

export function parseHtml(html) {
  const elements = [];
  let text = "";
  const regex = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-z][\w-]*)\s*>|<([a-z][\w-]*)((?:\s+[^\s=>"'/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?|\s*\/)*)\s*>/gi;
  let at = 0;
  const open = [];
  const addText = piece => {
    const value = decode(piece);
    text += value;
    for (const element of open) element.text += value;
  };
  let m;
  while ((m = regex.exec(html))) {
    addText(html.slice(at, m.index));
    at = regex.lastIndex;
    if (m[1]) {
      const i = open.findLastIndex(e => e.name === m[1].toLowerCase());
      if (i >= 0) open.splice(i);
      text += " ";
      continue;
    }
    if (!m[2]) continue;
    const name = m[2].toLowerCase();
    const attrs = {};
    for (const a of m[3].matchAll(/([^\s=>"'/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g)) attrs[a[1].toLowerCase()] ??= decode(a[2] ?? a[3] ?? a[4] ?? "");
    const element = { name, attrs, index: m.index, text: "" };
    elements.push(element);
    if (RAW.has(name)) {
      const end = html.toLowerCase().indexOf(`</${name}`, at);
      const stop = end < 0 ? html.length : end;
      element.text = name === "title" ? decode(html.slice(at, stop)) : html.slice(at, stop);
      at = regex.lastIndex = stop;
    } else if (!/^(meta|link|img|input|br|hr|source|area|base|col|embed|track|wbr)$/.test(name)) open.push(element);
  }
  addText(html.slice(at));
  return { elements, text: text.replace(/\s+/g, " ").trim() };
}
