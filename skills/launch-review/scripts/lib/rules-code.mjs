// Access control, payments, injection, AI costs, error handling and slow queries in app code.
import { closing, lineAt } from "./source.mjs";

const AUTH = /\b(?:require|ensure|assert|check|verify|protect)[A-Z]\w*\(\s*(?:req|request|ctx|c|context|event|headers)\b|\b\w*(?:auth(?!or(?!i))|session|current_?user|requireuser|require_?login|login_required|viewer|guard|permission|signedin|signed_in)\w*\s*(?:\(|\)|,)|\bgetUser\b|\bgetClaims\b|\bjwt\.verify\b|\bjwtVerify\b|\b(?:req|request|ctx|locals|context|event\.locals)\.user\b|CRON_SECRET|x-api-key|\bDepends\(|requireUser/i;
const OWNER = /user_?id|owner|author_?id|account_?id|org(?:anization)?_?id|team_?id|tenant|workspace|created_?by|customer_?id|\bmember|\bcan[A-Z]\w+\(|authorize|isAdmin|role|user\.id/i;
const OPEN_PATH = /log-?in|log-?out|sign-?(in|up|out)|register|health|status|ping|callback|webhook|reset|forgot|verify|confirm|contact|newsletter|subscribe|waitlist|feedback|csrf|public|robots|sitemap|manifest|opengraph|\bog\b|auth/i;
const PERSONAL = /user|admin|order|customer|invoice|payment|message|profile|account|note|document|file|report/i;
const WRITES = /\bINSERT\s+INTO\b|\bUPDATE\s+["`\w.]+\s+SET\b|\bDELETE\s+FROM\b|\.(insert|insertOne|insertMany|update|updateOne|updateMany|upsert|delete|deleteOne|deleteMany|create|createMany|save|destroy|findByIdAndUpdate|findByIdAndDelete|findOneAndUpdate)\(/;
const READS = /\bSELECT\b[\s\S]*\bFROM\b|\.(findMany|findFirst|findUnique|findOne|findById|find|select|query)\(/;
const LIMITED = /[Rr]ate_?-?[Ll]imit|RATE_LIMIT|[Ll]imiter|[Tt]hrottle|[Ss]lowDown|[Qq]uota|[a-z]Limit\b(?!\s*:)|(?<!\.)\blimit\w*\(\s*(?:req|request|user|ip|key)/;
const AI = /api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|openrouter\.ai|\.(chat\.completions|responses|messages|images|embeddings)\.(create|stream|generate)\(|\b(generateText|streamText|generateObject|streamObject|generateImage)\(|\.generateContent(Stream)?\(/;
const AI_CAP = /max_tokens|max_output_tokens|max_completion_tokens|maxTokens|maxOutputTokens/;
const INPUT = String.raw`(?:req|request|ctx\.req|c\.req|event|context)\.(?:body|query|params|param\(|headers|cookies|nextUrl|url|args|form|json|GET|POST)|searchParams|formData|\bparams\.`;
const FROM_INPUT = new RegExp(INPUT);

export function code(project, add) {
  const globalAuth = file => new RegExp(String.raw`\.use\(\s*[^)]*(auth|requireUser|session|protect)`, "i").test(file.code);
  const middleware = project.code.find(f => /(^|\/)(middleware|proxy)\.[jt]s$/.test(f.path));
  const middlewareAuth = middleware && AUTH.test(middleware.code);
  const middlewareLimit = middleware && LIMITED.test(middleware.code);
  const rlsTables = project.facts.tables > 0;
  project.facts.leads = [];

  for (const e of project.endpoints) {
    const file = project.code.find(f => f.path === e.file);
    const body = e.body;
    const at = regex => { const i = body.search(regex); return { file: e.file, line: i < 0 ? e.line : lineAt(file.code, file.code.indexOf(body, Math.max(e.index - 1, 0)) + i) }; };
    const label = `${e.method} ${e.route}`;
    const auth = AUTH.test(body) || globalAuth(file);
    const owner = OWNER.test(body);
    const limited = LIMITED.test(body) || middlewareLimit || new RegExp(String.raw`\.use\(\s*[^)]*(limit|throttle)`, "i").test(file.code);
    const writes = WRITES.test(body);
    const reads = READS.test(body);
    const hasId = /:\w*id\b|\[\w*id\]|<\w*:?\w*id>|\{\w*id\}/i.test(e.route) || /params\.\w*id\b/i.test(body);
    const usesAi = AI.test(body);
    const webhook = /webhook/i.test(e.route) || /webhook/i.test(e.file);
    const viaRls = /supabase\w*\s*\.\s*from\(/i.test(body) && rlsTables && !/service_?role|sb_secret|supabaseAdmin|adminClient/i.test(file.code);
    project.facts.leads.push({ endpoint: label, file: e.file, line: e.line, signIn: e.opaque ? "handler is elsewhere" : auth ? "seen" : middlewareAuth ? "maybe in middleware" : "not seen", owner: e.opaque ? "handler is elsewhere" : owner ? "seen" : "not seen", limit: limited ? "seen" : "not seen", changesData: writes });
    if (e.opaque) continue;

    if (!auth && !webhook && !OPEN_PATH.test(e.route) && !usesAi && (writes || (reads && PERSONAL.test(e.route)))) add({
      rule: "no-sign-in-check", area: "access", severity: writes ? "blocker" : "serious", confidence: middlewareAuth || viaRls || !writes ? "check" : "likely", ...at(writes ? WRITES : READS), group: label,
      title: `${label} ${writes ? "changes data" : "returns data"} without a sign-in check`,
      risk: writes ? "Anyone who finds this address can change or delete data without an account." : "Anyone who finds this address may read personal data.",
      fix: "Check the signed-in user on the server at the start of this handler, and stop with status 401 if there is none.",
      verify: "Call the address without a cookie or token. The answer is 401 and nothing changes."
    });
    else if (auth && hasId && (writes || reads) && !owner) add({
      rule: "no-owner-check", area: "access", severity: "blocker", confidence: viaRls ? "check" : "likely", ...at(writes ? WRITES : READS), group: label,
      title: `${label} does not check who owns the record`,
      risk: "A signed-in user can change the number in the address and reach another user's data.",
      fix: "Add the signed-in user's id to the query, for example `where id = ? and user_id = ?`, and answer 404 when nothing matches.",
      verify: "Run test-user-access with two test users against the running app."
    });

    else if (auth && !hasId && !owner && reads && !writes && PERSONAL.test(e.route)) add({
      rule: "list-not-filtered", area: "access", severity: "serious", confidence: "check", ...at(READS), group: label,
      title: `${label} may return other people's records`,
      risk: "It checks that someone is signed in, but the script sees no filter for that person. One user could see everyone's data.",
      fix: "Filter by the signed-in user's id in the query.",
      verify: "Create a record as one test user. It is not in the second user's list."
    });

    if (usesAi) {
      if (!auth && !middlewareAuth || !limited) add({
        rule: "ai-cost-open", area: "costs", severity: auth ? "serious" : "blocker", confidence: "likely", ...at(AI), group: label,
        title: `${label} calls a paid AI service ${auth ? "with no limit per user" : limited ? "without a sign-in check" : "for anyone, with no limit"}`,
        risk: "A script can call this thousands of times in one night, and you pay for it.",
        fix: `${auth ? "" : "Require a signed-in user. "}Add a daily limit per user, and set a monthly spending limit at the AI provider.`,
        verify: "Call it more often than the limit allows. The answer is 429 and no more AI requests are made."
      });
      if (!AI_CAP.test(file.code)) add({
        rule: "ai-no-answer-limit", area: "costs", severity: "worth", confidence: "likely", ...at(AI), group: label,
        title: "The AI answer has no maximum length",
        risk: "One request can produce a very long and expensive answer.",
        fix: "Set the provider's maximum output tokens setting, and limit how much text a user can send.",
        verify: "Ask for a very long answer. It stops at the limit."
      });
    }
    if (/log-?in|sign-?in|sign-?up|register|forgot|reset|otp|magic/i.test(e.route) && !/^GET$/.test(e.method) && !limited && /password|email|code|otp/i.test(body)) add({
      rule: "sign-in-no-limit", area: "costs", severity: "worth", confidence: "likely", file: e.file, line: e.line, group: "sign-in-no-limit",
      title: `${label} has no limit on attempts`,
      risk: "A script can guess passwords, or create thousands of accounts and emails.",
      fix: "Limit attempts per email address and per network address, for example 10 per minute.",
      verify: "Send 20 wrong passwords in a row. Later attempts get status 429."
    });

    if (webhook && writes || webhook && /stripe|paddle|lemon|polar|checkout|payment/i.test(e.route + body)) {
      if (!/constructEvent|signature|verify\w*\(|createHmac|unmarshal|webhooks\.|svix|Webhook\(/i.test(body)) add({
        rule: "webhook-not-verified", area: "payments", severity: "blocker", confidence: "likely", file: e.file, line: e.line, group: label,
        title: `${label} trusts any message it gets`,
        risk: "Anyone can send a fake \"payment succeeded\" message and get the paid plan for free.",
        fix: "Check the signature with the provider's library and the raw request body before you read the message.",
        verify: "Send a made-up message with curl. The answer is 400 and no account changes."
      });
      else if (writes && !/event_?id|event\.id|processed|idempoten|on\s+conflict|upsert|duplicate/i.test(body)) add({
        rule: "webhook-repeats", area: "payments", severity: "worth", confidence: "check", file: e.file, line: e.line, group: label,
        title: `${label} may handle the same message twice`,
        risk: "Providers sometimes send a message more than once. A user could get credits twice.",
        fix: "Save each event id, and skip an id that you have already handled.",
        verify: "Send the same test event twice. The second one changes nothing."
      });
    }
    const body2 = body.replace(/\s+/g, " ");
    const price = /\b(unit_amount|amount|price|total)\s*:\s*(?:Number\(|parseInt\(|Math\.round\()?\s*(?:(?:req|request)\.body|body|input|data|payload)\.(\w*(?:price|amount|total|cost)\w*)/i.exec(body2);
    if (price && /checkout|payment|charge|line_items|unit_amount|paymentIntents/i.test(body2 + e.route)) add({
      rule: "price-from-browser", area: "payments", severity: "blocker", confidence: "likely", ...at(new RegExp(`${price[1]}\\s*:`)), group: label,
      title: `${label} uses the price that the browser sends`,
      risk: "A buyer can change the price to 1 cent before paying.",
      fix: "Send only a product or plan id from the browser. Look up the price on the server.",
      verify: "Change the price in the request. The checkout still shows the real price."
    });
    const mass = /\.(update|create|insert|upsert|set|findByIdAndUpdate)\(\s*(?:\{\s*(?:where[^}]*\}\s*,\s*)?data\s*:\s*)?(?:\w+\s*,\s*)?(?:\{\s*\.\.\.)?\s*(?:await\s+)?((?:req|request)\.(?:body|json\(\)))\s*[,)}]/.exec(body);
    if (mass) add({
      rule: "saves-whole-request", area: "access", severity: "serious", confidence: "likely", ...at(/(?:req|request)\.(?:body|json\(\))\s*[,)}]/), group: label,
      title: `${label} saves everything the browser sends`,
      risk: "A user can add fields such as `role: \"admin\"` or `plan: \"pro\"` to the request.",
      fix: "Pick the allowed fields by name before saving.",
      verify: "Send an extra field such as `role`. It is not saved."
    });
    const identity = /\b(?:req|request)\.(?:body|query)\.(user_?id|is_?admin|role)\b/i.exec(body);
    if (identity) add({
      rule: "trusts-sent-identity", area: "access", severity: "serious", confidence: "check", ...at(/\b(?:req|request)\.(?:body|query)\.(user_?id|is_?admin|role)\b/i), group: label,
      title: `${label} takes "${identity[1]}" from the request`,
      risk: "Users can send any value, and act as another user or as an admin.",
      fix: "Take the user and role from the signed-in session on the server.",
      verify: "Send another user's id. The server still uses the signed-in user."
    });
  }

  let emptyCatch;
  let fetchNoTimeout;
  let anyMonitor = [...project.deps].some(d => /sentry|bugsnag|rollbar|datadog|dd-trace|newrelic|opentelemetry|posthog|highlight|logtail|axiom|pino|winston|structlog|honeybadger/i.test(d));

  for (const file of project.code) {
    const { code } = file;
    const server = project.endpoints.some(e => e.file === file.path) || /(^|\/)(server|api|lib|utils|services?|actions|db)\b/i.test(file.path);
    const put = (index, finding) => add({ file: file.path, line: lineAt(code, index), ...finding });
    if (/JSON\.stringify\(\{\s*level|"level"\s*:\s*"error"/.test(code)) anyMonitor = true;

    // SQL text that is built from other values.
    const sqlCall = /\b(?:query|execute|prepare|exec|raw|\$queryRawUnsafe|\$executeRawUnsafe|all|get|run|text|unsafe)\(\s*(f?)(`|"|'|"""|''')(?=\s*(?:SELECT|INSERT|UPDATE|DELETE|WITH)\b)/gi;
    for (const m of code.matchAll(sqlCall)) {
      const open = code.indexOf("(", m.index);
      const args = code.slice(open + 1, closing(code, open));
      const values = m[2] === "`" ? [...args.matchAll(/\$\{([^}]*)\}/g)].map(x => x[1]) : m[1] ? [...args.matchAll(/\{([^}]*)\}/g)].map(x => x[1]) : /^\s*(["'])(?:(?!\1).)*\1\s*(?:\+|%\s*[(\w])/.test(args) ? [args.replace(/(["'])(?:(?!\1).)*\1/g, "")] : [];
      const risky = values.filter(v => !/\.map\(\s*\(?\w*\)?\s*=>\s*["'`]\??|^\s*[A-Z][A-Z0-9_]*\s*$|placeholders?|repeat\(/.test(v));
      if (!risky.length) continue;
      const direct = risky.some(v => FROM_INPUT.test(v)) || risky.some(v => { const n = /^\s*(\w+)\s*$/.exec(v)?.[1]; return n && new RegExp(`(?:const|let|var)\\s+(?:\\{[^}]*\\b${n}\\b[^}]*\\}|${n})\\s*=\\s*(?:await\\s+)?[^;\\n]*(?:${INPUT})`).test(code); });
      put(m.index, {
        rule: "sql-injection", area: "injection", severity: "blocker", confidence: direct ? "sure" : "check", group: direct ? "sql" : "sql-check",
        title: direct ? "User input is pasted into a database command" : "A database command is built from other values",
        risk: "Someone can type database code into a form or address, and read or delete everything.",
        fix: "Keep the command fixed and pass the values separately, for example `prepare(\"... where title like ?\").all(value)`.",
        verify: "Search for a single quote character ('). The app shows normal results and no error."
      });
    }
    if (file.lang === "js") {
      for (const m of code.matchAll(/\b(?:exec|execSync)\(\s*(?:`[^`]*\$\{([^}]*)\}|["'][^"']*["']\s*\+\s*([\w.]+))/g)) if (/child_process/.test(code)) put(m.index, {
        rule: "command-injection", area: "injection", severity: "blocker", confidence: FROM_INPUT.test(m[1] || m[2]) ? "sure" : "check",
        title: "A system command is built from other values", risk: "If a user can influence the value, they can run commands on your server.",
        fix: "Use `execFile` with a list of arguments, or a library that needs no system command.", verify: "Send a value with `; id` in it. It is treated as plain text."
      });
      for (const m of code.matchAll(/(?:^|[^.\w])eval\(\s*(?!["'`])/g)) put(m.index, {
        rule: "eval", area: "injection", severity: "serious", confidence: "check", title: "Text is run as code with eval",
        risk: "If a user can influence the text, they can run their own code.", fix: "Use `JSON.parse` for data, or a small list of allowed actions.", verify: "Search the project for `eval(`. There are no results."
      });
      for (const m of code.matchAll(/\.(?:innerHTML|outerHTML)\s*\+?=(?!=)\s*|insertAdjacentHTML\(\s*["'`]\w+["'`]\s*,\s*/g)) {
        const rest = code.slice(m.index + m[0].length);
        const end = rest[0] === "`" ? closing(rest, 0) + 1 : rest.search(/;|\n\s*\n|\n[ \t]*(?:const|let|var|document|\})/);
        const value = rest.slice(0, end < 0 ? 400 : end + 1);
        if (/sanitize|DOMPurify|escape/i.test(value) || !/\$\{|\+\s*\w|^\s*[A-Za-z_$][\w$.]*\s*[;(.]/.test(value) || /^\s*["'`][^$]*["'`]\s*;?$/.test(value)) continue;
        // Text that came from people or the network is a real risk. A page's own templates usually are not.
        const outside = /\bfetch\(|supabase|axios|location\.|\.value\b|localStorage/.test(code) && /(?<![A-Z_\]])\.(title|name|body|text|content|message|comment|description|bio|email|username|label|caption)\b/.test(value) && !/Object\.(entries|keys|values)\(\s*[A-Z][A-Z0-9_]*\s*\)|\b[A-Z][A-Z0-9_]{2,}\.map\(/.test(value);
        put(m.index, {
          rule: "page-injection", area: "injection", severity: outside ? "serious" : "worth", confidence: outside ? "likely" : "check", group: `page-injection-${outside}`, title: "Text is put into the page as HTML",
          risk: outside ? "A user can save a script as their name or note. It then runs in other people's browsers and can use their account." : "If a user can write any of this text, they can run a script in other people's browsers. Text that is fixed in the code is fine.",
          fix: "Use `textContent`, or clean the HTML with a library such as DOMPurify.", verify: "Save `<img src=x onerror=alert(1)>` as a title. It shows as plain text."
        });
      }
      for (const m of code.matchAll(/dangerouslySetInnerHTML=\{\{\s*__html:\s*([^}]+)\}|v-html="([^"]+)"|\{@html\s+([^}]+)\}/g)) {
        const value = m[1] || m[2] || m[3];
        if (/sanitize|purify|JSON\.stringify|escape|^\s*["'`][^$]*["'`]\s*$/i.test(value)) continue;
        put(m.index, {
          rule: "page-injection", area: "injection", severity: "serious", confidence: "check", group: "page-injection-check", title: "Text is put into the page as HTML",
          risk: "If a user can write this text, they can run a script in other people's browsers.",
          fix: "Show it as plain text, or clean the HTML with a library such as DOMPurify.", verify: "Save `<img src=x onerror=alert(1)>` in the field. It shows as plain text."
        });
      }
      for (const m of code.matchAll(/\b(?:readFile|readFileSync|createReadStream|sendFile|unlink|writeFile|writeFileSync)\(\s*([^;\n]*)/g)) if (FROM_INPUT.test(m[1])) put(m.index, {
        rule: "file-path-from-user", area: "injection", severity: "serious", confidence: "likely", title: "A file name comes from the request",
        risk: "Someone can use `../` to read or change other files on the server.", fix: "Look the name up in a fixed list, or check that the full path stays inside the folder.", verify: "Ask for `../package.json`. The answer is 404."
      });
      for (const m of code.matchAll(/\bfetch\(\s*([^,)\n]*)/g)) if (/(?:req|request)\.(?:body|query)|searchParams\.get/.test(m[1])) put(m.index, {
        rule: "server-opens-user-url", area: "injection", severity: "serious", confidence: "check", title: "The server opens an address that a user sends",
        risk: "Someone can make your server read private pages in your own network.", fix: "Allow only a fixed list of host names.", verify: "Send `http://127.0.0.1/`. The request is refused."
      });
      for (const m of code.matchAll(/createHash\(\s*["'](md5|sha1|sha256|sha512)["']\s*\)\s*\.update\(\s*[^)]*passw/gi)) put(m.index, {
        rule: "weak-password-storage", area: "access", severity: "serious", confidence: "sure", title: `Passwords are stored with ${m[1].toUpperCase()}`,
        risk: "If the database leaks, most passwords can be guessed within hours.", fix: "Use a hosted sign-in service, or `scrypt`, `argon2` or `bcrypt` with a different salt for each user.", verify: "Two users with the same password have different stored values."
      });
      if (/\bjwt\.decode\(|\bjwtDecode\(|\bdecodeJwt\(/.test(code) && !/jwt\.verify|jwtVerify/.test(code) && server) put(code.search(/\bjwt\.decode\(|\bjwtDecode\(|\bdecodeJwt\(/), {
        rule: "token-not-verified", area: "access", severity: "serious", confidence: "check", title: "A sign-in token is read but not verified",
        risk: "Anyone can write their own token and pretend to be another user.", fix: "Use the library's verify function with your key.", verify: "Change one letter in the token. The request is refused."
      });
      if (/supabase[\w.]*\.auth\.getSession\(/.test(code) && project.endpoints.some(e => e.file === file.path)) put(code.search(/\.auth\.getSession\(/), {
        rule: "session-not-verified", area: "access", severity: "serious", confidence: "check", title: "Server code trusts getSession()",
        risk: "It reads the sign-in cookie without checking it, and a cookie can be forged.", fix: "Use `supabase.auth.getClaims()` in server code.", verify: "Send a changed cookie. The request is refused."
      });
      for (const m of code.matchAll(/set-cookie["']?\s*[,:]\s*(`[^`]*`|"[^"]*")|\bcookies?(?:\(\))?\.set\(|res\.cookie\(/gi)) {
        const open = m[1] ? 0 : code.indexOf("(", m.index + m[0].length - 1);
        const text = m[1] || code.slice(open, closing(code, open) + 1);
        if (!/session|token|auth|sid|jwt/i.test(text) || /httponly/i.test(text) || /options|\.\.\.|max-age=0|maxAge:\s*0/i.test(text)) continue;
        put(m.index, {
          rule: "cookie-readable", area: "access", severity: "worth", confidence: "likely", title: "The sign-in cookie can be read by scripts",
          risk: "If a bad script gets into the page, it can steal the sign-in and use the account.", fix: "Set `HttpOnly`, `Secure` and `SameSite=Lax` on the cookie.", verify: "Type `document.cookie` in the browser console. The sign-in cookie is not shown."
        });
      }
      for (const m of code.matchAll(/localStorage\.setItem\(\s*["'`][^"'`]*(token|jwt|session)[^"'`]*["'`]/gi)) put(m.index, {
        rule: "token-in-localstorage", area: "access", severity: "worth", confidence: "likely", title: "The sign-in token is kept in localStorage",
        risk: "Any script on the page can read it and use the account.", fix: "Keep the session in an `HttpOnly` cookie.", verify: "After signing in, localStorage holds no token."
      });
      for (const m of code.matchAll(/rejectUnauthorized\s*:\s*false/g)) put(m.index, {
        rule: "tls-check-off", area: "access", severity: "serious", confidence: "check", title: "The check for a real server certificate is off",
        risk: "Someone on the network can read or change this traffic.", fix: "Remove the setting. If the server uses its own certificate, add that certificate instead.", verify: "The connection works without the setting."
      });
      for (const m of code.matchAll(/(?:json|send)\(\s*[^;]{0,120}?\b(?:err|error|e)\.stack\b/g)) put(m.index, {
        rule: "error-details-shown", area: "errors", severity: "worth", confidence: "sure", title: "Users see internal error details",
        risk: "The details show file names, library versions and sometimes data. They help an attacker and confuse a user.", fix: "Log the details on the server, and send a short message with an id.", verify: "Cause an error. The page shows a friendly message and no file names."
      });
      for (const m of code.matchAll(/catch\s*(?:\([^)]*\))?\s*\{\s*\}/g)) {
        const before = code.slice(Math.max(0, m.index - 600), m.index);
        if (server && /await\s/.test(before.slice(before.lastIndexOf("try"))) && !emptyCatch) emptyCatch = [m.index, file];
      }
      if (server && project.endpoints.some(e => e.file === file.path)) for (const m of code.matchAll(/\bfetch\(\s*["'`]https?:\/\//g)) {
        const open = code.indexOf("(", m.index);
        if (!/signal/.test(code.slice(open, closing(code, open))) && !fetchNoTimeout) fetchNoTimeout = [m.index, file];
      }

      // One database question per row (N+1).
      for (const m of code.matchAll(/\bfor\s*(?:await\s*)?\(|\.(?:map|forEach)\(\s*async\b/g)) {
        const open = code.indexOf("(", m.index);
        let end = closing(code, open);
        if (m[0].startsWith("for")) { const brace = /^\s*\{/.exec(code.slice(end + 1)); end = brace ? closing(code, end + brace[0].length) : code.indexOf(";", end); }
        const loop = code.slice(open, end + 1);
        const hit = /\b(?:prisma|db|supabase|pool|client|knex|sql)\b[\w.]*\s*\.(?:query|from|prepare|findMany|findFirst|findUnique|findOne|select|execute|count)\(/.exec(loop.slice(loop.indexOf("{") + 1));
        if (!hit || !server || /batch|chunk|migrat/i.test(loop.slice(0, 200))) continue;
        put(open + loop.indexOf("{") + 1 + hit.index, {
          rule: "query-in-loop", area: "growth", severity: "worth", confidence: "likely", group: "query-in-loop", title: "The database is asked once for every row in a list",
          risk: "A list with 500 rows makes 501 database requests, so the page gets slower as you grow.", fix: "Fetch the related rows in one query, with a join or with `where id in (...)`.", verify: "Turn on query logging and open the list. The number of queries stays the same when the list grows."
        });
      }
    }
    if (file.lang === "py" || file.lang === "js") {
      const inEndpoint = project.endpoints.filter(e => e.file === file.path);
      for (const e of inEndpoint) {
        const base = file.code.indexOf(e.body, Math.max(e.index - 1, 0));
        const lists = [
          ...[...e.body.matchAll(/(?:prepare|query|execute|all)\(\s*(["'`])\s*(SELECT\b(?:(?!\1)[\s\S])*)\1/gi)].filter(m => !/\blimit\b|\bcount\(|\bsum\(|\bmax\(|\bwhere\s+(?:\w+\.)?(?:id|email|slug|token|key)\s*=|\w*_id\s*=|\bwhere\b[^)]*\bid\s*=|select\s+1\b/i.test(m[2]) && !/^\s*\)\s*\.get\(/.test(e.body.slice(m.index + m[0].length))),
          ...[...e.body.matchAll(/\.findMany\(/g)].filter(m => { const o = m.index + m[0].length - 1; return !/\b(take|limit|first)\b/.test(e.body.slice(o, closing(e.body, o))); }),
          ...[...e.body.matchAll(/supabase\w*\s*\.\s*from\([^)]*\)\s*\.\s*select\([^)]*\)[^;]*/gi)].filter(m => !/\.(limit|range|single|maybeSingle)\(|\.eq\(\s*["']id["']|head:\s*true/.test(m[0]) && !/\.(insert|update|upsert)\(/.test(m[0]))
        ];
        for (const m of lists) add({
          rule: "list-without-limit", area: "growth", severity: "worth", confidence: "likely", file: file.path, line: lineAt(file.code, base + m.index), group: "list-without-limit",
          title: "A list returns every row", risk: "It works with 50 rows. With 50,000, the page is slow, uses a lot of memory and costs more.",
          fix: "Return 20 to 50 rows at a time, with a limit and a \"next page\" value.", verify: "Add 1,000 test rows. The answer still has only one page of rows."
        });
      }
    }
    if (file.lang === "py") for (const m of code.matchAll(/\bdebug\s*=\s*True\b|^DEBUG\s*=\s*True\b/gm)) put(m.index, {
      rule: "debug-on", area: "errors", severity: "serious", confidence: "check", title: "Debug mode is on",
      risk: "Error pages show your code and settings, and some let a visitor run code.", fix: "Read the value from the environment, with off as the default.", verify: "Cause an error on the test site. No code is shown."
    });
    if (/cors\(\s*\)|Access-Control-Allow-Origin["']?\s*[,:]\s*["']\*/.test(code) && /credentials["']?\s*[:,]\s*["']?true/i.test(code)) put(code.search(/cors\(|Access-Control-Allow-Origin/), {
      rule: "open-cors", area: "access", severity: "worth", confidence: "check", title: "Other websites may call this app as your user",
      risk: "A bad website could use the visitor's sign-in.", fix: "Allow only your own web addresses.", verify: "Call the app from another address. The browser blocks it."
    });
  }
  if (emptyCatch) add({
    rule: "errors-hidden", area: "errors", severity: "small", confidence: "check", file: emptyCatch[1].path, line: lineAt(emptyCatch[1].code, emptyCatch[0]),
    title: "An error is caught and then ignored", risk: "Something fails, nobody is told, and the user thinks it worked.", fix: "Log the error, and tell the user if their action did not work.", verify: "Make the call fail. The log shows it."
  });
  if (fetchNoTimeout) add({
    rule: "call-without-time-limit", area: "errors", severity: "small", confidence: "likely", file: fetchNoTimeout[1].path, line: lineAt(fetchNoTimeout[1].code, fetchNoTimeout[0]),
    title: "A call to another service has no time limit", risk: "If that service hangs, your users wait, and your server fills up with open requests.", fix: "Add `signal: AbortSignal.timeout(10_000)` and handle the error.", verify: "Point it at an address that never answers. The user gets a message within the time limit."
  });
  if (project.endpoints.length && !anyMonitor) {
    const e = project.endpoints[0];
    add({
      rule: "no-error-alerts", area: "monitoring", severity: "worth", confidence: "likely", file: e.file, line: 1,
      title: "Nothing in the code reports errors to you", risk: "The app can be broken for days before a user tells you.",
      fix: "Add an error tracking service, or write errors as structured logs and set an alert at your host.", verify: "Cause a test error. You get an email or message within a few minutes."
    });
  }
}
