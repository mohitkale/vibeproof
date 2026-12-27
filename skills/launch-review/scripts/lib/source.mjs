// Small helpers for reading source code without a parser.

// Replaces comments with spaces, so line numbers stay the same.
export function maskComments(text, kind) {
  if (kind === "html") return text.replace(/<!--[\s\S]*?-->/g, blank);
  if (kind === "hash") return text.replace(/(^|\s)#.*$/gm, blank);
  if (kind === "sql") return text.replace(/'(?:[^']|'')*'|--.*$|\/\*[\s\S]*?\*\//gm, m => (m[0] === "'" ? m : blank(m)));
  const out = text.split("");
  const stack = [];
  let last = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];
    if (stack.at(-1) === "`") {
      if (c === "\\") i++;
      else if (c === "`") { stack.pop(); last = "x"; }
      else if (c === "$" && next === "{") { stack.push("{"); i++; last = "{"; }
      continue;
    }
    if (c === "/" && next === "/" && text[i - 1] !== ":") {
      while (i < text.length && text[i] !== "\n") out[i++] = " ";
      continue;
    }
    if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? text.length : end + 2;
      for (; i < stop; i++) if (text[i] !== "\n") out[i] = " ";
      i--;
      continue;
    }
    if (c === "'" || c === '"') {
      // A quote that does not close on its line is plain text, such as "don't" in JSX.
      let j = i + 1;
      while (j < text.length && text[j] !== c && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
      if (text[j] === c) { i = j; last = "x"; }
      continue;
    }
    if (c === "/" && (last === "" || /[(,=:[!&|?{};+]/.test(last))) {
      const regex = /^\/(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[a-z]*/.exec(text.slice(i, i + 500));
      if (regex) { i += regex[0].length - 1; last = "x"; continue; }
    }
    if (c === "`") stack.push("`");
    else if (c === "{") stack.push("{");
    else if (c === "}" && stack.at(-1) === "{") stack.pop();
    if (!/\s/.test(c)) last = c;
  }
  return out.join("");
}
const blank = s => s.replace(/[^\n]/g, " ");

export const lineAt = (text, index) => {
  let line = 1;
  for (let i = text.indexOf("\n"); i >= 0 && i < index; i = text.indexOf("\n", i + 1)) line++;
  return line;
};

// Returns the end of the bracket group that starts at `open`. Skips strings.
export function closing(code, open) {
  const pairs = { "(": ")", "{": "}", "[": "]" };
  const stack = [];
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (stack.at(-1) === "`") {
      if (c === "\\") i++;
      else if (c === "`") stack.pop();
      else if (c === "$" && code[i + 1] === "{") { stack.push("}"); i++; }
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < code.length && code[j] !== c && code[j] !== "\n") j += code[j] === "\\" ? 2 : 1;
      if (code[j] === c) i = j;
    } else if (c === "`") stack.push("`");
    else if (pairs[c]) stack.push(pairs[c]);
    else if (c === stack.at(-1)) { stack.pop(); if (!stack.length) return i; }
  }
  return code.length - 1;
}

const RECEIVER = /\b((?:app|server|fastify|hono|router|\w*[rR]outer|\w*[rR]outes?|\w*App))\.(get|post|put|patch|delete|all)\(\s*(["'`])(\/[^"'`]*)\3/g;
const METHODS = "GET|POST|PUT|PATCH|DELETE";

// Lists the places where the outside world can call this app.
export function findEndpoints(file) {
  const { path, code } = file;
  const list = [];
  const add = (method, route, index, body, opaque = false) => list.push({ method, route, file: path, line: lineAt(code, index), index, body, opaque });
  const braces = index => { const open = code.indexOf("{", index); return open < 0 ? "" : code.slice(open, closing(code, open) + 1); };

  if (file.lang === "py") {
    for (const m of code.matchAll(/^([ \t]*)@\w+\.(get|post|put|patch|delete|route)\(\s*["']([^"']+)["']([^\n]*)/gm)) {
      const rest = code.slice(m.index + m[0].length);
      const def = /\n([ \t]*)(?:async\s+)?def\s+\w+/.exec(rest);
      if (!def) continue;
      const start = def.index + def[0].length;
      const end = rest.slice(start).search(/\n(?=\S)/);
      const method = m[2] === "route" ? (/POST|PUT|PATCH|DELETE/.exec(m[4]) || ["GET"])[0] : m[2].toUpperCase();
      add(method, m[3], m.index, rest.slice(0, end < 0 ? undefined : start + end));
    }
    return list;
  }
  if (file.lang !== "js") return list;

  const nextRoute = /(?:^|\/)app\/(.*?)\/?route\.[cm]?[jt]sx?$/.exec(path);
  const svelteRoute = /(?:^|\/)routes\/(.*?)\/?\+server\.[jt]s$/.exec(path);
  const pagesApi = /(?:^|\/)pages\/(api\/.*)\.[jt]sx?$/.exec(path);
  const edge = /(?:^|\/)supabase\/functions\/([^/_][^/]*)\/index\.ts$/.exec(path);
  if (nextRoute || svelteRoute) {
    const route = `/${(nextRoute || svelteRoute)[1].replace(/\([^)]*\)\//g, "")}`;
    for (const m of code.matchAll(new RegExp(`export\\s+(?:async\\s+)?(?:function\\s+|const\\s+)(${METHODS})\\b`, "g"))) {
      const open = code.indexOf("(", m.index);
      const after = open < 0 ? m.index : closing(code, open);
      const body = /^\s*\{|^[^;\n]*=>\s*\{/.test(code.slice(after + 1, after + 200)) ? braces(after) : code.slice(m.index, after + 1);
      add(m[1], route, m.index, body);
    }
  } else if (pagesApi) {
    add("ANY", `/${pagesApi[1].replace(/\/index$/, "")}`, Math.max(code.search(/export\s+default/), 0), code);
  } else if (edge) {
    add("ANY", `/functions/v1/${edge[1]}`, Math.max(code.search(/serve\(/), 0), code);
  } else if (/^\s*["']use server["']/.test(code)) {
    for (const m of code.matchAll(/export\s+async\s+function\s+(\w+)\s*\(/g)) {
      add("ACTION", m[1], m.index, braces(closing(code, m.index + m[0].length - 1)));
    }
  }
  if (!nextRoute && !pagesApi) {
    for (const m of code.matchAll(RECEIVER)) {
      const open = code.indexOf("(", m.index);
      const body = code.slice(open, closing(code, open) + 1);
      add(m[2] === "all" ? "ANY" : m[2].toUpperCase(), m[4], m.index, body, !/=>|\bfunction\b/.test(body));
    }
  }
  return list;
}

// Text from the project is not trusted. Remove control characters and keep it short.
export const clean = (value, max = 160) => {
  const text = String(value).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ");
  return text.length > max ? `${text.slice(0, max)}...` : text;
};
