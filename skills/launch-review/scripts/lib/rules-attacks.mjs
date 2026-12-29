// Common web attacks that need more than one line of context: input shown as HTML, NoSQL, redirects, uploads, cookies and CSRF.
import { closing, lineAt } from "./source.mjs";
import { FROM_INPUT } from "./rules-code.mjs";

const FROM_PY = /\brequest\.(?:args|form|values|json|data|cookies|headers|GET|POST|query_params|path_params)\b/;
const SAFE = /escape|sanitiz|purify|encodeURI|Number\(|parseInt\(|parseFloat\(|\bint\(|JSON\.stringify|\.has\(|\.includes\(/i;
const SIGN_IN = /session|token|auth|\bsid\b|jwt/i;
const reg = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The address of the site itself (origin, path) is not visitor text: browsers encode it. Its search part is.
const tainted = (text, lang) => (lang === "py" ? FROM_PY.test(text) : FROM_INPUT.test(text.replace(/\b(?:req|request)!?\.(?:nextUrl|url|originalUrl)\b/g, "")));

// If the last value that a name got came from the request, returns the code from there to the place that uses it. Otherwise null.
function filledFromInput(code, name, index, lang) {
  if (!name) return null;
  const before = code.slice(Math.max(0, index - 3000), index);
  const n = reg(name);
  const regex = lang === "py" ? new RegExp(String.raw`^[ \t]*${n}\s*=(?!=)\s*([^\n]*)`, "gm") : new RegExp(String.raw`(?:const|let|var)\s+(?:\{[^}]*\b${n}\b[^}]*\}|${n})\s*=\s*([^;\n]*)`, "g");
  const last = [...before.matchAll(regex)].at(-1);
  return last && tainted(last[1], lang) && !SAFE.test(last[1]) ? before.slice(last.index) : null;
}

export function attacks(project, add) {
  const mongo = project.has("MongoDB");
  for (const file of project.code) {
    const { code, lang } = file;
    const put = (index, finding) => add({ file: file.path, line: lineAt(code, index), ...finding });
    const argsAt = index => { const open = code.indexOf("(", index); return open < 0 ? "" : code.slice(open + 1, closing(code, open)); };
    // "direct" is the request itself, "named" is a variable that was filled from it.
    const source = (whole, index) => {
      // In `a === "/" ? "" : b`, only the answers reach the page.
      const value = /\s\?[\s\S]*:/.test(whole) ? whole.slice(whole.search(/\s\?/) + 2) : whole;
      if (SAFE.test(value)) return null;
      if (tainted(value, lang)) return "direct";
      const name = /^\s*(?:new\s+URL\(\s*)?([A-Za-z_$][\w$]*)\b(?!\s*\()/.exec(value)?.[1];
      return name && filledFromInput(code, name, index, lang) !== null ? "named" : null;
    };

    if (lang === "js") {
      // The server puts request text into the page (reflected XSS).
      for (const m of code.matchAll(/\b(?:res|response|reply|c|ctx)\s*(?:\.status\([^)]*\)\s*)?\.(?:send|end|write|html|type\([^)]*\)\.send)\(|\bnew\s+Response\(/g)) {
        const args = argsAt(m.index + m[0].length - 1);
        if (!/<[a-z!][^>]*>/i.test(args) || (/^new/.test(m[0]) && !/text\/html/i.test(args))) continue;
        const values = [...args.matchAll(/\$\{([^{}]*)\}/g)].map(x => x[1]).concat([...args.matchAll(/["'`]\s*\+\s*([\w.$[\]]+)/g)].map(x => x[1]));
        const kind = values.map(v => source(v, m.index)).find(Boolean);
        if (kind) put(m.index, {
          rule: "input-in-page", area: "injection", severity: "serious", confidence: kind === "direct" ? "sure" : "likely", title: "The server puts request text into the page as HTML",
          risk: "Someone can send your user a link with a script in it. It then runs on your site and can use their account.",
          fix: "Escape the text first, or let a template or React component show it.", verify: "Open the address with `<img src=x onerror=alert(1)>` as the value. It shows as plain text."
        });
      }
      for (const m of code.matchAll(/\bdocument\.write(?:ln)?\(|\$\([^)]*\)\.(?:html|append|prepend)\(/g)) {
        const args = argsAt(m.index + m[0].length - 1);
        if (/location\.|document\.(?:referrer|URL)|searchParams|URLSearchParams/.test(args) && !SAFE.test(args)) put(m.index, {
          rule: "page-injection", area: "injection", severity: "serious", confidence: "likely", group: "page-injection-address", title: "Text from the address is put into the page as HTML",
          risk: "Someone can send your user a link with a script in it. It then runs on your site and can use their account.",
          fix: "Use `textContent`, or clean the HTML with a library such as DOMPurify.", verify: "Open the address with `<img src=x onerror=alert(1)>` as the value. It shows as plain text."
        });
      }
      // NoSQL: an object such as {"$ne": null} instead of a text.
      const checked = /mongo-?sanitize|sanitizeFilter|\bz\.(?:object|string)|\bJoi\b|\byup\b|\bvalibot\b|\.safeParse\(|typeof\s+(?:req|request|\w+)\b/.test(code);
      if (mongo && !checked) for (const m of code.matchAll(/\.(?:find|findOne|findOneAndUpdate|findOneAndDelete|updateOne|updateMany|deleteOne|deleteMany|countDocuments|exists)\(/g)) {
        const filter = argsAt(m.index + m[0].length - 1);
        const first = /^\s*\{/.test(filter) ? filter.slice(0, closing(filter, filter.indexOf("{")) + 1) : filter.split(",")[0];
        const bare = /:\s*(?:req|request)\.(?:body|query)(?:\.\w+|\[[^\]]+\])\s*[,}]/.test(first) || /^\s*(?:req|request)\.(?:body|query)\b/.test(first);
        const named = [...first.matchAll(/[{,]\s*(?:\w+\s*:\s*)?([A-Za-z_]\w*)\s*(?=[,}])/g)].some(x => { const text = filledFromInput(code, x[1], m.index, lang); return text !== null && /(?:req|request)\.(?:body|query)|\.json\(/.test(text); });
        if (bare || named) put(m.index, {
          rule: "nosql-injection", area: "injection", severity: "serious", confidence: "likely", group: "nosql-injection", title: "A database search uses request values without checking that they are text",
          risk: "Someone can send `{\"$ne\": null}` instead of a password or an id, and match a record that is not theirs.",
          fix: "Check that each value is text, for example with zod or `String(value)`. In Mongoose, also turn on `sanitizeFilter`.", verify: "Send `{\"$ne\": null}` as the value. The answer is 400."
        });
      }
      for (const m of code.matchAll(/["']?\$where["']?\s*:/g)) if (mongo) put(m.index, {
        rule: "nosql-injection", area: "injection", severity: "serious", confidence: "check", group: "nosql-where", title: "A database search runs JavaScript with $where",
        risk: "If a user can influence the text, they can run code in your database.", fix: "Use normal operators such as `$gt` or `$in`.", verify: "Search the project for `$where`. There are no results."
      });
      // Redirects to an address from the request.
      for (const m of code.matchAll(/\b(?:res|response|reply|c|ctx|NextResponse|Response)\.redirect\(|(?<![.\w])redirect\(|\blocation["']?\s*:\s*(?=[^,}\n]*(?:req|request|searchParams|params|next|returnTo|redirect|url)\b)/g)) {
        const isHeader = m[0].endsWith(":") || !m[0].endsWith("(");
        const raw = isHeader ? /^[^,}\n]*/.exec(code.slice(m.index + m[0].length))[0] : argsAt(m.index + m[0].length - 1);
        if (isHeader && !/writeHead|headers|status/i.test(code.slice(Math.max(0, m.index - 120), m.index))) continue;
        const value = raw.replace(/^\s*\d{3}\s*,\s*/, "");
        // Only when the address starts with the input. `/orders/${id}` stays on the site.
        const start = /^\s*(?:new\s+URL\(\s*)?(?:`\$\{([^}]*)\}|([^`"'][^,]*))/.exec(value);
        const target = start?.[1] || start?.[2];
        const kind = target && source(target, m.index);
        if (!kind || /^\s*(?:new\s+URL\(\s*)?(?:req|request)\.headers\b/.test(value) || /allowed|safe/i.test(value)) continue;
        const name = /^\s*(?:new\s+URL\(\s*)?([A-Za-z_$][\w$]*)/.exec(target)?.[1];
        if (kind === "named" && /startsWith\(|\.origin\b|\.host(?:name)?\b|allowed|safe|test\(/i.test(filledFromInput(code, name, m.index, lang) || "")) continue;
        put(m.index, {
          rule: "open-redirect", area: "injection", severity: "worth", confidence: "likely", group: "open-redirect", title: "The app sends visitors to any address in the link",
          risk: "Someone can send a link that starts with your name and ends on a fake sign-in page.",
          fix: "Accept only paths on your own site: the value starts with `/` and not with `//` or `/\\`.", verify: "Use `https://example.com` as the value. The visitor stays on your site."
        });
      }
      // Uploads.
      for (const m of code.matchAll(/\bmulter\(/g)) {
        const options = argsAt(m.index);
        if (!/limits|\blimit\b/.test(options) && !/^\s*[A-Za-z_]\w*\s*$/.test(options)) put(m.index, {
          rule: "upload-no-limit", area: "costs", severity: "worth", confidence: "likely", group: "upload-no-limit", title: "Uploads have no size limit",
          risk: "A few very large files can fill the disk or the memory, and the app stops for everyone.", fix: "Set `limits: { fileSize: 5_000_000 }`, and accept only the file types you need.", verify: "Upload a file that is too large. The answer is 413."
        });
      }
      for (const m of code.matchAll(/\b(?:writeFile|writeFileSync|createWriteStream|rename)\(|\bfilename\s*:\s*(?:function\s*)?\(/g)) {
        const text = m[0].startsWith("filename") ? code.slice(m.index, m.index + 300) : argsAt(m.index + m[0].length - 1).split(/,(?![^(]*\))/)[0];
        if (/\boriginalname\b|\bfile\.name\b/.test(text) && !/randomUUID|nanoid|uuid|sanitiz|basename|replace\(|extname/i.test(text)) put(m.index, {
          rule: "upload-name-trusted", area: "injection", severity: "serious", confidence: "check", group: "upload-name-trusted", title: "An upload is saved under the name that the user gave it",
          risk: "A name such as `../server.js` or `page.html` can replace a file or put a script on your site.", fix: "Make a new random name, and take the file type from a fixed list.", verify: "Upload a file called `../test.txt`. It is saved under a random name in the upload folder."
        });
      }
      cookies(code, put);
    }

    if (lang === "py") {
      for (const m of code.matchAll(/\b(?:os\.(?:system|popen)|subprocess\.(?:run|call|Popen|check_output|check_call))\(/g)) {
        const args = argsAt(m.index + m[0].length - 1);
        const built = /^\s*f["'][^"']*\{|^\s*["'][^"']*["']\s*(?:%|\+|\.format\()/.test(args);
        if (built && (m[0].startsWith("os") || /shell\s*=\s*True/.test(args))) put(m.index, {
          rule: "command-injection", area: "injection", severity: "blocker", confidence: FROM_PY.test(args) ? "sure" : "check", title: "A system command is built from other values",
          risk: "If a user can influence the value, they can run commands on your server.", fix: "Use `subprocess.run([\"tool\", value])` with a list, and no `shell=True`.", verify: "Send a value with `; id` in it. It is treated as plain text."
        });
      }
      for (const m of code.matchAll(/\brender_template_string\(|\bMarkup\(|\bmark_safe\(|\bHTMLResponse\(|\bHttpResponse\(|\breturn\s+(?=f["'][^"'\n]*<)/g)) {
        const args = m[0].startsWith("return") ? /^[^\n]*/.exec(code.slice(m.index + m[0].length))[0] : argsAt(m.index + m[0].length - 1);
        const values = [...args.matchAll(/\{([^{}]*)\}/g)].map(x => x[1]).concat(args);
        const kind = values.map(v => source(v, m.index)).find(Boolean);
        if (kind && (/<[a-z!]/i.test(args) || !/Response|return/.test(m[0]))) put(m.index, {
          rule: "input-in-page", area: "injection", severity: "serious", confidence: kind === "direct" ? "sure" : "likely", title: "The server puts request text into the page as HTML",
          risk: "Someone can send your user a link with a script in it. It then runs on your site and can use their account.",
          fix: "Pass the text to a template file, which escapes it, or use `escape()`.", verify: "Open the address with `<img src=x onerror=alert(1)>` as the value. It shows as plain text."
        });
      }
      for (const m of code.matchAll(/\b(?:redirect|RedirectResponse|HttpResponseRedirect)\(/g)) {
        const args = argsAt(m.index + m[0].length - 1);
        const kind = source(args, m.index);
        if (!kind || /url_for/.test(args)) continue;
        const name = /^\s*(\w+)/.exec(args)?.[1];
        if (kind === "named" && /startswith\(|url_has_allowed|is_safe|netloc|allowed/i.test(filledFromInput(code, name, m.index, lang) || "")) continue;
        put(m.index, {
          rule: "open-redirect", area: "injection", severity: "worth", confidence: "likely", group: "open-redirect", title: "The app sends visitors to any address in the link",
          risk: "Someone can send a link that starts with your name and ends on a fake sign-in page.",
          fix: "Accept only paths on your own site: the value starts with `/` and not with `//`.", verify: "Use `https://example.com` as the value. The visitor stays on your site."
        });
      }
      for (const m of code.matchAll(/\.set_cookie\(/g)) {
        const args = argsAt(m.index);
        if (SIGN_IN.test(args) && !/csrf|\*\*/i.test(args) && !/httponly\s*=\s*(?!False)/i.test(args)) put(m.index, readable);
        else if (SIGN_IN.test(args) && !/csrf|\*\*/i.test(args) && !/secure\s*=\s*(?!False)/i.test(args)) put(m.index, insecure);
      }
      for (const m of code.matchAll(/\bSESSION_COOKIE_(HTTPONLY|SECURE)["'\]\s]*=\s*False\b/g)) put(m.index, m[1] === "SECURE" ? insecure : readable);
      for (const m of code.matchAll(/^[ \t]*@csrf_exempt\b[^\n]*\n(?:[ \t]*@[^\n]*\n)*[ \t]*(?:async\s+)?def\s+(\w+)/gm)) if (!/webhook|callback|stripe|hook/i.test(m[1])) put(m.index, forged);
    }
  }

  // Template files that show a value without escaping it.
  for (const file of project.files.filter(f => f.isApp && !f.minified && /\.(ejs|hbs|handlebars|njk|jinja2?|html?)$/.test(f.path))) {
    const raw = /\.ejs$/.test(file.path) ? /<%-\s*(?!include\b)([^%]+)%>/g : /\.(hbs|handlebars)$/.test(file.path) ? /\{\{\{\s*([^}]+)\}\}\}/g : /\{\{\s*([^}]+\|\s*safe)\s*\}\}|\{%\s*autoescape\s+(?:off|false)\s*%\}/g;
    for (const m of file.code.matchAll(raw)) if (!/sanitiz|purify|escape\(|json|\bbody\b\s*$|include\(/i.test(m[1] || "")) add({
      rule: "page-injection", area: "injection", severity: "serious", confidence: "check", group: "page-injection-template", file: file.path, line: lineAt(file.code, m.index), title: "A template shows a value as HTML",
      risk: "If a user can write this text, they can run a script in other people's browsers.", fix: "Use the normal form that escapes text, or clean the HTML first.", verify: "Save `<img src=x onerror=alert(1)>` in the field. It shows as plain text."
    });
  }
}

const readable = {
  rule: "cookie-readable", area: "access", severity: "worth", confidence: "likely", title: "The sign-in cookie can be read by scripts",
  risk: "If a bad script gets into the page, it can steal the sign-in and use the account.", fix: "Set `HttpOnly`, `Secure` and `SameSite=Lax` on the cookie.", verify: "Type `document.cookie` in the browser console. The sign-in cookie is not shown."
};
const insecure = {
  rule: "cookie-not-secure", area: "access", severity: "worth", confidence: "likely", group: "cookie-not-secure", title: "The sign-in cookie may be sent without https",
  risk: "On an open wifi network, someone can copy the sign-in from a page that was opened with http.", fix: "Set `Secure` on the cookie in the live app. It can stay off on localhost.", verify: "Look at the cookie in the live site's developer tools. \"Secure\" is ticked."
};
const forged = {
  rule: "forged-requests", area: "access", severity: "worth", confidence: "check", group: "forged-requests", title: "Other websites may send requests as your user",
  risk: "A bad page can make a signed-in visitor's browser change or delete their data (CSRF).", fix: "Use `SameSite=Lax` on the sign-in cookie. If you need `None`, check the `Origin` header or a CSRF token on every change.", verify: "Send the request from another address with the cookie. It is refused."
};

function cookies(code, put) {
  for (const m of code.matchAll(/set-cookie["']?\s*[,:]\s*(`[^`]*`|"[^"]*")|\bcookies?(?:\(\)\)?)?\.set\(|res\.cookie\(|\bsetCookie\(/gi)) {
    const open = m[1] ? 0 : code.indexOf("(", m.index + m[0].length - 1);
    const text = m[1] || code.slice(open, closing(code, open) + 1);
    if (!SIGN_IN.test(text) || /csrf|xsrf/i.test(text) || /options|\.\.\.|max-age=0|maxAge:\s*0/i.test(text)) continue;
    if (!/httponly/i.test(text) || /httponly\s*:\s*false/i.test(text)) put(m.index, readable);
    else if (!/secure/i.test(text) || /\bsecure\s*:\s*false/i.test(text)) put(m.index, insecure);
    if (/samesite\s*[=:]\s*["']?none/i.test(text)) put(m.index, forged);
  }
  // express-session, iron-session and similar: the sign-in cookie is set up in one place.
  for (const m of code.matchAll(/\bcookie(?:Options)?\s*:\s*\{/g)) {
    const text = code.slice(m.index, closing(code, code.indexOf("{", m.index)) + 1);
    if (/httponly\s*:\s*false/i.test(text)) put(m.index, readable);
    else if (/\bsecure\s*:\s*false/i.test(text)) put(m.index, insecure);
    if (/samesite\s*:\s*["']none/i.test(text)) put(m.index, forged);
  }
  for (const m of code.matchAll(/document\.cookie\s*=\s*([^;\n]*)/g)) if (SIGN_IN.test(m[1]) && !/csrf|xsrf|max-age=0|expires=Thu/i.test(m[1])) put(m.index, readable);
}
