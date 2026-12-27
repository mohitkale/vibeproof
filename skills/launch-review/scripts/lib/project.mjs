// Loads a project and works out what it is built with.
import path from "node:path";
import { collect, trackedFiles } from "./files.mjs";
import { findEndpoints, maskComments, lineAt } from "./source.mjs";

const LANG = [[/\.([cm]?[jt]sx?|vue|svelte|astro)$/, "js"], [/\.html?$/, "html"], [/\.sql$/, "sql"], [/\.py$/, "py"], [/\.prisma$|\.rules$/, "slash"], [/\.(ya?ml|toml|sh)$|(^|\/)(Dockerfile|\.env)[^/]*$/, "hash"]];
const MASK = { js: "js", html: "html", sql: "sql", py: "hash", slash: "js", hash: "hash" };
export const NOT_APP = /(^|\/)(tests?|__tests__|__mocks__|mocks|e2e|cypress|playwright|spec|specs|fixtures|examples?|docs?|scripts|seeds?|stories|bench|benchmarks)\/|\.(test|spec|stories|config)\.[cm]?[jt]sx?$|(^|\/)(seed|test_\w+|conftest)\.\w+$/i;

const STACK = {
  "Next.js": ["next"], React: ["react"], Vue: ["vue"], Nuxt: ["nuxt"], Svelte: ["svelte", "@sveltejs/kit"], Astro: ["astro"], Vite: ["vite"], Remix: ["@remix-run/react"], "React Native": ["react-native", "expo"],
  Express: ["express"], Fastify: ["fastify"], Hono: ["hono"], NestJS: ["@nestjs/core"], Django: ["django"], Flask: ["flask"], FastAPI: ["fastapi"],
  Supabase: ["@supabase/supabase-js", "@supabase/ssr", "supabase"], Firebase: ["firebase", "firebase-admin"], Prisma: ["prisma", "@prisma/client"], Drizzle: ["drizzle-orm"], PostgreSQL: ["pg", "postgres", "psycopg2", "psycopg2-binary", "psycopg"], MongoDB: ["mongodb", "mongoose", "pymongo"], MySQL: ["mysql2"],
  Stripe: ["stripe", "@stripe/stripe-js"], Paddle: ["@paddle/paddle-node-sdk"], "Lemon Squeezy": ["@lemonsqueezy/lemonsqueezy.js"], Polar: ["@polar-sh/sdk"],
  "OpenAI API": ["openai", "@ai-sdk/openai"], "Claude API": ["@anthropic-ai/sdk", "@ai-sdk/anthropic", "anthropic"], "Gemini API": ["@google/genai", "@ai-sdk/google"], "AI SDK": ["ai"],
  Clerk: ["@clerk/nextjs", "@clerk/clerk-react"], "Auth.js": ["next-auth", "@auth/core"], "Better Auth": ["better-auth"]
};

export function loadProject(root) {
  const tracked = trackedFiles(root);
  const { files, skipped } = collect(root, tracked);
  for (const file of files) {
    file.lang = (LANG.find(([regex]) => regex.test(file.path)) || [])[1] || "text";
    file.isApp = !NOT_APP.test(file.path);
    file.minified = !file.isLock && file.text.length > 5000 && file.text.length / file.text.split("\n").length > 400;
    file.code = file.minified || file.isLock || !MASK[file.lang] ? file.text : maskComments(file.text, MASK[file.lang]);
  }
  const find = regex => files.filter(f => regex.test(f.path));
  const manifests = find(/(^|\/)package\.json$/).map(file => {
    try { return { file, dir: path.posix.dirname(file.path), json: JSON.parse(file.text) }; } catch { return null; }
  }).filter(m => m && m.json && typeof m.json === "object");
  const python = find(/(^|\/)requirements[^/]*\.txt$/).flatMap(file => [...file.text.matchAll(/^\s*([A-Za-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*(==\s*[\w.]+)?/gm)].map(m => ({ name: m[1], version: m[2]?.replace(/[=\s]/g, ""), file, line: lineAt(file.text, m.index + m[0].indexOf(m[1])) })));
  const deps = new Set(python.map(p => p.name.toLowerCase()));
  for (const { json } of manifests) for (const key of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) for (const name of Object.keys(json[key] || {})) deps.add(name);

  const project = { root, files, skipped, find, manifests, python, deps, tracked };
  const code = files.filter(f => f.isApp && (f.lang === "js" || f.lang === "py") && !f.minified);
  project.code = code;
  project.endpoints = code.flatMap(findEndpoints);
  const uses = regex => code.some(f => regex.test(f.code));
  const stack = Object.entries(STACK).filter(([, names]) => names.some(n => deps.has(n))).map(([name]) => name);
  const also = (name, yes) => { if (yes && !stack.includes(name)) stack.push(name); };
  also("Supabase", find(/(^|\/)supabase\/(migrations\/|config\.toml)/).length);
  also("Firebase", find(/(^|\/)(firestore|storage)\.rules$|(^|\/)firebase\.json$/).length);
  also("Stripe", uses(/api\.stripe\.com|stripe-signature|webhooks\/stripe/i));
  also("OpenAI API", uses(/api\.openai\.com/));
  also("Claude API", uses(/api\.anthropic\.com/));
  also("SQLite", uses(/node:sqlite|better-sqlite3/));
  also("Vercel", find(/(^|\/)vercel\.json$/).length);
  also("Netlify", find(/(^|\/)netlify\.toml$/).length);
  also("Cloudflare", find(/(^|\/)wrangler\.(toml|jsonc?)$/).length);
  also("Docker", find(/(^|\/)Dockerfile[^/]*$/).length);
  also("Node.js", !stack.length && code.some(f => f.lang === "js"));
  project.stack = stack;
  project.has = name => stack.includes(name);
  return project;
}
