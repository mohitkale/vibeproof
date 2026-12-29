import test from "node:test";
import assert from "node:assert/strict";
import { rulesFor } from "./helpers.mjs";

const key = (...parts) => parts.join("");
const pkg = (dependencies = {}) => ({ name: "app", dependencies });
// Every case is [name, files, rules that must be found]. An empty list means that nothing of this kind may be reported.
const table = (title, rules, cases) => {
  for (const [name, files, want] of cases) test(`${title}: ${name}`, async t => {
    const found = await rulesFor(t, { "package.json": pkg({ mongoose: "9.0.0", express: "5.0.0" }), ...(typeof files === "string" ? { "server.js": files } : files) });
    assert.deepEqual([...new Set(found.filter(r => rules.includes(r)))].sort(), [...want].sort());
  });
};

table("text shown as HTML", ["input-in-page", "page-injection"], [
  ["Express answer", "app.get('/s', (req, res) => { res.send(`<p>${req.query.q}</p>`); });", ["input-in-page"]],
  ["with a status and a plus sign", "app.get('/s', (req, res) => { res.status(400).send('<p>No ' + req.query.q + '</p>'); });", ["input-in-page"]],
  ["through a variable", "app.get('/s', (req, res) => { const { q } = req.query;\n  res.send(`<p>${q}</p>`); });", ["input-in-page"]],
  ["Response with HTML", { "app/s/route.ts": "export async function GET(request) { const q = request.nextUrl.searchParams.get('q');\n return new Response(`<p>${q}</p>`, { headers: { 'content-type': 'text/html' } }); }" }, ["input-in-page"]],
  ["escaped, JSON and own text are fine", "app.get('/s', (req, res) => { res.send(`<p>${escapeHtml(req.query.q)}</p>`); res.json({ q: req.query.q }); res.send(`<p>${TITLE}</p>`); res.send(`Hello ${req.query.q}`); });", []],
  // Seen in a real project: the request only chooses between two fixed texts.
  ["a choice between fixed texts", "http.createServer((req, res) => { const path = new URL(req.url, 'http://localhost').pathname;\n res.end(`<p>${path === '/' ? '' : 'Practice'}</p>`); });\napp.get('/s', (req, res) => { const { q } = req.query;\n res.send(`<p>${q === 'a' ? 'A' : 'B'}</p>`); });", []],
  ["a choice that shows the text", "app.get('/s', (req, res) => { res.send(`<p>${req.query.q ? req.query.q : 'Nothing'}</p>`); });", ["input-in-page"]],
  ["the address in the browser", { "src/a.js": "document.write('<p>' + location.hash + '</p>');" }, ["page-injection"]],
  ["Flask", { "app.py": "@app.route('/s')\ndef s():\n    q = request.args.get('q')\n    return f'<p>{q}</p>'\n" }, ["input-in-page"]],
  ["Flask template text", { "app.py": "@app.route('/s')\ndef s():\n    return render_template_string('<p>' + request.args['q'] + '</p>')\n" }, ["input-in-page"]],
  ["Flask with a template file or escape", { "app.py": "@app.route('/s')\ndef s():\n    q = escape(request.args.get('q'))\n    return f'<p>{q}</p>'\n\n@app.route('/t')\ndef t():\n    return render_template('t.html', q=request.args.get('q'))\n" }, []],
  ["template files", { "views/a.ejs": "<p><%- note.title %></p>", "views/b.hbs": "<p>{{{ title }}}</p>", "templates/c.html": "<p>{{ note.title | safe }}</p>" }, ["page-injection"]],
  ["template files that escape", { "views/a.ejs": "<%- include('head') %><p><%= note.title %></p>", "views/b.hbs": "<p>{{ title }}</p>", "templates/c.html": "<p>{{ note.title }}</p>" }, []]
]);

table("NoSQL", ["nosql-injection"], [
  ["values from the request", "app.post('/login', async (req, res) => { const u = await User.findOne({ email: req.body.email, password: req.body.password }); });", ["nosql-injection"]],
  ["short form", "app.post('/login', async (req, res) => { const { email, code } = req.body;\n const u = await User.findOne({ email, code }); });", ["nosql-injection"]],
  ["whole query", "app.get('/u', async (req, res) => { res.json(await User.find(req.query)); });", ["nosql-injection"]],
  ["checked with zod or String", "app.post('/a', async (req, res) => { const u = await User.findOne({ email: String(req.body.email) }); });", []],
  ["checked by a schema", "const Body = z.object({ email: z.string() });\napp.post('/a', async (req, res) => { const { email } = Body.parse(req.body);\n await User.findOne({ email }); });", []],
  ["array search is not a database", "app.post('/a', (req, res) => { const id = 4;\n list.find({ id }); });", []],
  ["no MongoDB in the project", { "package.json": pkg({ express: "5.0.0" }), "server.js": "app.post('/a', (req, res) => { store.find({ id: req.body.id }); });" }, []]
]);

table("redirects", ["open-redirect"], [
  ["Express", "app.get('/go', (req, res) => { res.redirect(req.query.next); });", ["open-redirect"]],
  ["with a status", "app.get('/go', (req, res) => { res.redirect(302, req.query.next); });", ["open-redirect"]],
  ["Next.js", { "app/go/route.ts": "export async function GET(request) { const next = request.nextUrl.searchParams.get('next');\n return NextResponse.redirect(new URL(next, request.url)); }" }, ["open-redirect"]],
  ["Flask", { "app.py": "@app.route('/go')\ndef go():\n    return redirect(request.args.get('next'))\n" }, ["open-redirect"]],
  ["own paths", "app.get('/go', (req, res) => { res.redirect('/home'); res.redirect(`/orders/${req.params.id}`); res.redirect(session.url); });", []],
  ["checked first", "app.get('/go', (req, res) => { const next = req.query.next;\n if (!next.startsWith('/') || next.startsWith('//')) return res.redirect('/');\n res.redirect(next); });", []],
  // Seen in real projects: a false alarm, and a crash.
  ["a changed copy of the own address", { "middleware.ts": "export function middleware(request) { const { pathname } = request.nextUrl;\n const url = request.nextUrl.clone();\n url.pathname = '/sign-in';\n url.searchParams.set('next', pathname);\n return NextResponse.redirect(url); }" }, []],
  ["own origin first", { "app/cb/route.ts": "export async function GET(request) { const { searchParams, origin } = new URL(request.url);\n const next = searchParams.get('next') ?? '/';\n return NextResponse.redirect(`${origin}${next}`); }" }, []],
  ["own address", { "middleware.ts": "export function middleware(request) { return NextResponse.redirect(new URL('/sign-in', request.url)); }", "app/go/route.ts": "export async function GET(request) { return NextResponse.redirect(new URL(request.nextUrl.pathname, request.url)); }" }, []]
]);

table("uploads", ["upload-no-limit", "upload-name-trusted"], [
  ["no limit and the user's file name", "const up = multer({ storage: multer.diskStorage({ filename: (req, file, cb) => cb(null, file.originalname) }) });", ["upload-no-limit", "upload-name-trusted"]],
  ["limit and own name", "const up = multer({ limits: { fileSize: 1e6 }, storage: multer.memoryStorage() });\nfs.writeFile(path.join(dir, crypto.randomUUID()), file.buffer);", []]
]);

table("sign-in cookies", ["cookie-readable", "cookie-not-secure", "forged-requests"], [
  ["nothing set", "res.cookie('session', id);", ["cookie-readable"]],
  ["switched off on purpose", "res.cookie('session', id, { httpOnly: false, secure: true });", ["cookie-readable"]],
  ["no Secure", "res.cookie('session', id, { httpOnly: true, sameSite: 'lax' });", ["cookie-not-secure"]],
  ["open to other sites", "res.cookie('session', id, { httpOnly: true, secure: true, sameSite: 'none' });", ["forged-requests"]],
  ["Next.js", { "app/api/login/route.ts": "export async function POST() { (await cookies()).set('session', id, { httpOnly: true }); }" }, ["cookie-not-secure"]],
  ["express-session", "app.use(session({ secret: process.env.S, cookie: { secure: false } }));", ["cookie-not-secure"]],
  ["set in the browser", { "src/a.js": "document.cookie = `token=${token}`;" }, ["cookie-readable"]],
  ["Flask", { "app.py": "resp.set_cookie('session', sid)\n" }, ["cookie-readable"]],
  ["Django", { "settings.py": "SESSION_COOKIE_SECURE = False\n", "views.py": "@csrf_exempt\ndef change_email(request):\n    pass\n" }, ["cookie-not-secure", "forged-requests"]],
  ["good ones, other cookies and webhooks", { "a.js": "res.cookie('session', id, { httpOnly: true, secure: isLive, sameSite: 'lax' });\nres.cookie('theme', 'dark');\nres.cookie('csrfToken', t);\nres.cookie('session', '', { maxAge: 0 });\ndocument.cookie = 'theme=dark';", "app.py": "resp.set_cookie('session', sid, httponly=True, secure=True)\n\n@csrf_exempt\ndef stripe_webhook(request):\n    pass\n" }, []]
]);

table("commands in Python", ["command-injection"], [
  ["text in a shell", { "app.py": "import os, subprocess\nos.system(f'convert {request.args[\"f\"]}')\nsubprocess.run(f'ls {name}', shell=True)\n" }, ["command-injection"]],
  ["a list", { "app.py": "import subprocess\nsubprocess.run(['ls', name])\nsubprocess.run(f'ls {name}'.split())\n" }, []]
]);

const google = key("AI", "zaSyD3kQ9vRt7LmXw2Bn8HfJc5PzGy4TsUeKo");
table("keys", ["secret-in-code", "secret-sent-to-browser", "ai-key-in-browser"], [
  ["Firebase and Maps keys are public by design", { "src/a.ts": `export const firebaseConfig = { apiKey: "${google}", authDomain: "shop.firebaseapp.com", projectId: "shop" };`, "src/map.ts": `const src = "https://maps.googleapis.com/maps/api/js?key=${google}";` }, []],
  ["the same format for Gemini is not", { "src/a.ts": `const ai = new GoogleGenAI({ apiKey: "${google}" });` }, ["secret-in-code"]],
  ["newer AI providers", { "src/a.ts": `const a = "${key("gs", "k_", "Zk4Qw8Er2Ty6Ui1Op5As9Df3Gh7Jk0Lz4XcVb2Nm8Qa5Wsx7Ed")}";`, "src/b.ts": `const b = "${key("h", "f_", "Zk4Qw8Er2Ty6Ui1Op5As9Df3Gh7Jk0Lz")}";` }, ["secret-in-code"]],
  ["Google service account file", { "service.json": JSON.stringify({ private_key: `${key("-----BEGIN ", "PRIVATE KEY-----")}\n${"MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQ"}\n` }) }, ["secret-in-code"]],
  ...["NEXT_PUBLIC_GEMINI_API_KEY", "VITE_GOOGLE_AI_KEY", "VITE_RESEND_API_KEY", "NEXT_PUBLIC_GROQ_API_KEY", "VITE_AI_API_KEY", "EXPO_PUBLIC_OPENAI_KEY"].map(n => [n, { "src/a.ts": `const k = process.env.${n};` }, ["secret-sent-to-browser"]]),
  ["public settings", { "src/a.ts": ["NEXT_PUBLIC_GOOGLE_MAPS_API_KEY", "NEXT_PUBLIC_FIREBASE_API_KEY", "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "NEXT_PUBLIC_POSTHOG_KEY", "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "NEXT_PUBLIC_AI_ENABLED", "VITE_API_URL"].map(n => `use(process.env.${n});`).join("\n") }, []],
  ["AI service called from the page", { "src/chat.tsx": "\"use client\";\nawait fetch('https://api.groq.com/openai/v1/chat/completions', { headers: { authorization: `Bearer ${k}` } });" }, ["ai-key-in-browser"]],
  ["AI service called from the server", { "app/api/chat/route.ts": "await fetch('https://api.groq.com/openai/v1/chat/completions');" }, []]
]);
