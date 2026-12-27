import test from "node:test";
import assert from "node:assert/strict";
import { rulesFor, project } from "./helpers.mjs";
import { review } from "../skills/launch-review/scripts/review.mjs";

const pkg = (dependencies = {}) => ({ name: "app", dependencies });
const only = (list, regex) => list.filter(r => regex.test(r));
// Built from parts, so secret scanners do not stop at this file.
const key = (...parts) => parts.join("");

test("secrets: finds provider keys and never prints them", async t => {
  const values = { stripe: key("sk_", "live_", "4eC39HqLyjWDarjtT1zdp7dc"), claude: key("sk-", "ant-", "api03-Zt5bQx81LmPwR7kVnC2y"), supabase: key("sb_", "secret_", "N7UND0UgjKTVK9Qz2Lw8Xp"), github: key("gh", "p_", "Zk4Qw8Er2Ty6Ui1Op5As9Df3Gh7Jk0Lz4Xc") };
  const jwt = `${Buffer.from('{"alg":"HS256"}').toString("base64url")}.${Buffer.from('{"iss":"supabase","role":"service_role"}').toString("base64url")}.${"Qw3Er5Ty7Ui9"}`;
  const dir = project(t, { "package.json": pkg(), "src/a.ts": Object.entries(values).map(([k, v]) => `export const ${k} = "${v}";`).join("\n"), "src/b.ts": `const c = createClient(url, "${jwt}");`, "src/db.ts": `const url = "postgres://admin:${key("Hq7", "Lm2Zx9")}@db.acme-host.com:5432/app";` });
  const result = await review(dir);
  const found = result.findings.filter(f => f.rule === "secret-in-code");
  assert.equal(found.length, 6);
  const text = JSON.stringify(result);
  for (const value of [...Object.values(values), jwt, "HqLyjW", "Lm2Zx9"]) assert.ok(!text.includes(value));
});

test("secrets: quiet on examples, public keys and environment variables", async t => {
  const anon = `${Buffer.from('{"alg":"HS256"}').toString("base64url")}.${Buffer.from('{"iss":"supabase","role":"anon"}').toString("base64url")}.Qw3Er5Ty7Ui9`;
  assert.deepEqual(await rulesFor(t, {
    "package.json": pkg(), ".gitignore": ".env*\n", ".env": `API_SECRET=${key("Hq7Lm2", "Zx9Pw4")}`, ".env.example": "OPENAI_API_KEY=sk-proj-your-key-goes-here-1234567890\nNEXT_PUBLIC_SUPABASE_ANON_KEY=",
    "src/a.ts": `const url = "postgres://postgres:postgres@localhost:5432/app";\nconst secret = process.env.API_SECRET;\nconst anon = "${anon}";\nconst apiKey = "AIzaSyExampleExampleExample";\nconst passwordLabel = { password: "Enter-your-password" };`
  }), []);
});

test("secrets: public prefix, browser AI key and ignored files", async t => {
  const found = await rulesFor(t, { "package.json": pkg(), "src/a.ts": "const k = process.env.NEXT_PUBLIC_OPENAI_API_KEY;\nconst ai = new OpenAI({ apiKey: k, dangerouslyAllowBrowser: true });", ".env": `DB_PASSWORD=${key("Hq7Lm2", "Zx9Pw4")}` });
  assert.deepEqual(new Set(found), new Set(["secret-sent-to-browser", "ai-key-in-browser", "env-not-ignored"]));
});

const guarded = {
  "package.json": pkg({ next: "16.0.0", "@supabase/ssr": "1.0.0", stripe: "20.0.0", "@sentry/nextjs": "10.0.0" }), "package-lock.json": { lockfileVersion: 3, packages: {} },
  "app/layout.tsx": "export const metadata = { title: 'Orders', description: 'All your orders in one place.' };\nexport default function L({ children }) { return <html lang=\"en\"><body>{children}</body></html>; }", "app/sitemap.ts": "export default () => [];",
  "supabase/migrations/1.sql": "create table orders (id uuid primary key, user_id uuid not null references auth.users);\ncreate index on orders (user_id);\nalter table orders enable row level security;\ncreate policy own on orders using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);"
};
test("sound Next.js, Supabase and Stripe code stays quiet", async t => {
  assert.deepEqual(await rulesFor(t, {
    ...guarded,
    "app/api/orders/route.ts": `import { createClient } from "@/lib/supabase/server";
export async function GET() {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims) return new Response("Sign in", { status: 401 });
  const { data } = await supabase.from("orders").select("id, total").eq("user_id", claims.claims.sub).order("id").limit(20);
  return Response.json(data);
}`,
    "app/api/orders/[id]/route.ts": `export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  await db.order.deleteMany({ where: { id, userId: user.id } });
  return new Response(null, { status: 204 });
}`,
    "app/api/webhooks/stripe/route.ts": `import Stripe from "stripe";
export async function POST(req: Request) {
  let event;
  try { event = stripe.webhooks.constructEvent(await req.text(), req.headers.get("stripe-signature")!, process.env.STRIPE_WEBHOOK_SECRET!); }
  catch { return new Response("Bad signature", { status: 400 }); }
  await db.event.upsert({ where: { id: event.id }, create: { id: event.id }, update: {} });
  return Response.json({ ok: true });
}`,
    "app/article.tsx": `// Don't use dangerouslySetInnerHTML={{ __html: body }} here
export const Data = ({ data }) => <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />;
export const Pic = props => <><img {...props} /><img src="/a.png" alt="" /><label>Name <input name="n" /></label><Label className="x"><input type="checkbox" /> Yes</Label><input type="hidden" name="x" /><button onClick={() => a > b}>Go</button></>;`
  }), []);
});

test("open Next.js, Supabase and Stripe code is reported", async t => {
  const found = await rulesFor(t, {
    ...guarded,
    "app/api/orders/route.ts": "export async function POST(req: Request) {\n  await db.order.create({ data: await req.json() });\n  return Response.json({ ok: true });\n}\nexport async function GET() {\n  const user = await requireUser();\n  return Response.json(await db.order.findMany({ where: { userId: user.id } }));\n}",
    "app/api/orders/[id]/route.ts": "export async function DELETE(req, { params }) {\n  await requireUser();\n  const { id } = await params;\n  await db.order.delete({ where: { id } });\n}",
    "app/api/webhooks/stripe/route.ts": "export async function POST(req: Request) {\n  const event = await req.json();\n  await db.user.update({ where: { id: event.data.object.client_reference_id }, data: { plan: 'pro' } });\n}",
    "app/api/chat/route.ts": "export async function POST(req: Request) {\n  const { messages } = await req.json();\n  return streamText({ model, messages }).toTextStreamResponse();\n}",
    "supabase/migrations/2.sql": "create table public.messages (id uuid primary key, body text);\ncreate policy p on orders for insert to authenticated with check (auth.uid() is not null);"
  });
  for (const rule of ["no-sign-in-check", "saves-whole-request", "list-without-limit", "no-owner-check", "webhook-not-verified", "ai-cost-open", "supabase-rls-off", "policy-open-write"]) assert.ok(found.includes(rule), `${rule} in ${found}`);
});

test("database commands: input is reported, fixed parts are not", async t => {
  const sql = async body => only(await rulesFor(t, { "package.json": pkg(), "src/db.ts": body }), /sql/);
  assert.deepEqual(await sql('const { q } = req.query;\npool.query(`SELECT * FROM a WHERE n = \'${q}\'`);'), ["sql-injection"]);
  assert.deepEqual(await sql('db.query("SELECT * FROM a WHERE n = \'" + req.body.name + "\'");'), ["sql-injection"]);
  assert.deepEqual(await sql('db.query(`SELECT * FROM a WHERE id IN (${ids.map(() => "?").join(",")})`, ids);\ndb.query(`SELECT * FROM ${TABLE} LIMIT 1`);\nsql`SELECT * FROM a WHERE id = ${id}`;\n// db.query(`SELECT ${req.query.q}`)'), []);
  assert.deepEqual(only(await rulesFor(t, { "app.py": '@app.get("/items")\ndef items(q):\n    cur.execute(f"SELECT * FROM items WHERE name = \'{request.args[\'q\']}\'")\n' }), /sql/), ["sql-injection"]);
});

test("Firebase rules", async t => {
  const fire = async rule => only(await rulesFor(t, { "firestore.rules": `service cloud.firestore { match /x/{id} { ${rule} } }` }), /firebase/);
  assert.deepEqual(await fire("allow read, write: if true;"), ["firebase-open-rules"]);
  assert.deepEqual(await fire("allow write: if request.auth != null;"), ["firebase-open-rules"]);
  assert.deepEqual(await fire("allow read, write: if request.time < timestamp.date(2027, 1, 1);"), ["firebase-open-rules"]);
  assert.deepEqual(await fire("// allow read: if true;\n allow read, write: if request.auth.uid == id;"), []);
});

test("Prisma: links need an index, and a SQLite table copy is not data loss", async t => {
  const schema = extra => `datasource db {\n  provider = "postgresql"\n}\nmodel Post {\n  id String @id\n  userId String\n  user User @relation(fields: [userId], references: [id])\n${extra}\n}`;
  const files = extra => ({ "package.json": pkg(), "prisma/schema.prisma": schema(extra), "prisma/migrations/1/migration.sql": 'CREATE TABLE "new_Post" ("id" TEXT PRIMARY KEY);\nDROP TABLE "Post";\nALTER TABLE "new_Post" RENAME TO "Post";' });
  assert.ok((await rulesFor(t, files(""))).includes("missing-index"));
  assert.deepEqual(only(await rulesFor(t, files("  @@index([userId])")), /index|migration/), []);
});

// False alarms seen in real projects. Each one must stay fixed.
test("own guard functions count as a sign-in check", async t => {
  const route = "export async function POST(request: Request) {\n  requireWeb(request);\n  await store.save(await request.json());\n}\nexport async function GET(req) { authorizeRead(req); return Response.json(await db.user.findMany({ take: 5 })); }";
  assert.deepEqual(only(await rulesFor(t, { "package.json": pkg({ next: "16.0.0" }), "app/api/users/route.ts": route }), /sign-in|owner/), []);
});
test("own templates, hidden upload fields and ignored folders stay quiet", async t => {
  const files = { "package.json": pkg(), ".gitignore": "captures/\n*.local.ts\n!keep.local.ts\n", "captures/x.ts": "eval(code)", "a.local.ts": "eval(code)", "src/a.ts": "const VENUES = {};\nfetch('/x');\nel.innerHTML = `<select aria-label=\"Venue\">${Object.entries(VENUES).map(([id, v]) => `<option>${v.name}</option>`)}</select>`;", "src/b.tsx": "export default () => <input ref={r} type=\"file\" className=\"hidden\" onChange={x} />;" };
  const result = await review(project(t, files));
  assert.deepEqual(result.findings.filter(f => f.confidence !== "check").map(f => f.rule), []);
  assert.ok(result.notChecked.some(line => line.includes("captures")));
  assert.ok(!result.findings.some(f => f.rule === "eval"));
  assert.ok((await rulesFor(t, { ...files, "keep.local.ts": "eval(code)" })).includes("eval"));
});

test("undeclared packages are reported once, known names are not", async t => {
  const result = await review(project(t, { "package.json": pkg({ react: "19.0.0" }), "tsconfig.json": '{ "compilerOptions": { "paths": { "~lib/*": ["./src/*"], "ui": ["./src/ui"] } } }', "src/a.ts": 'import fs from "node:fs";\nimport path from "path";\nimport React from "react";\nimport x from "ui";\nimport y from "@/b";\nimport type { Z } from "types-only";\nimport { fast } from "react-super-fast-cache";\nimport again from "react-super-fast-cache/more";' }));
  assert.deepEqual(result.findings.filter(f => f.rule === "package-not-listed").map(f => /"([^"]+)"/.exec(f.title)[1]), ["react-super-fast-cache"]);
});

test("online lookup reports missing, new and vulnerable packages, and sends only names", async t => {
  const sent = [];
  const fetchImpl = async (url, options = {}) => {
    sent.push(`${url} ${options.body || ""}`);
    if (/querybatch/.test(url)) return Response.json({ results: JSON.parse(options.body).queries.map(q => (q.package.name === "old-lib" ? { vulns: [{ id: "GHSA-1" }] } : {})) });
    if (/vulns\//.test(url)) return Response.json({ database_specific: { severity: "CRITICAL" } });
    if (/made-up/.test(url)) return new Response("", { status: 404 });
    return Response.json({ time: { created: /brand-new/.test(url) ? new Date().toISOString() : "2015-01-01" } });
  };
  const files = { "package.json": pkg({ "old-lib": "1.0.0", "made-up": "1.0.0", "brand-new": "1.0.0", local: "file:../secret-project" }), "package-lock.json": { lockfileVersion: 3, packages: { "": {}, "node_modules/old-lib": { version: "1.0.0" } } }, "src/a.js": "const privateThing = 1;" };
  const found = await rulesFor(t, files, { useOnline: true, fetchImpl });
  for (const rule of ["package-does-not-exist", "very-new-package", "known-vulnerability"]) assert.ok(found.includes(rule), rule);
  assert.ok(!sent.join().match(/secret-project|privateThing|vp-test/));
});
