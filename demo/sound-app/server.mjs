import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRouter } from "./lib/router.mjs";
import { openDatabase } from "./lib/db.mjs";
import { hashPassword, passwordMatches, rateLimit, verifyStripeSignature } from "./lib/security.mjs";

const PAGE_SIZE = 20;
const PRICES = { pro: 900 };
const WEEK = 7 * 24 * 60 * 60;
const db = openDatabase();
const sessions = new Map();
const secureCookie = process.env.NODE_ENV === "production" ? "; Secure" : "";

const log = (level, message, details) => console.log(JSON.stringify({ level, message, ...details }));

const app = createRouter({
  publicDir: fileURLToPath(new URL("./public", import.meta.url)),
  onError(error, req, res) {
    const id = crypto.randomUUID();
    log("error", "request failed", { id, path: req.url, detail: error.stack });
    res.json(error.status || 500, { error: "Something went wrong. Please try again.", id });
  }
});

const signInLimit = rateLimit({ max: 10, seconds: 60, key: req => `${req.socket.remoteAddress}:${req.body.email}` });
const aiLimit = rateLimit({ max: 20, seconds: 24 * 60 * 60, key: req => req.user.id });

function requireUser(req, res) {
  const session = sessions.get(req.cookies.session);
  if (!session || session.expires < Date.now()) return res.json(401, { error: "Sign in first" });
  req.user = session.user;
}

const isText = (value, max) => typeof value === "string" && value.length > 0 && value.length <= max;

function requireNote(req, res) {
  if (!isText(req.body.title, 200) || !isText(req.body.body, 10_000)) res.json(400, { error: "Add a title and a text" });
}

app.get("/api/health", (req, res) => res.json(200, { ok: Boolean(db.prepare("SELECT 1").get()) }));

app.post("/api/signup", signInLimit, async (req, res) => {
  const { email, password } = req.body;
  if (!isText(email, 200) || !isText(password, 200) || password.length < 10) {
    return res.json(400, { error: "Use an email address and a password of 10 characters or more" });
  }
  const stored = await hashPassword(password);
  db.prepare("INSERT INTO users (email, password) VALUES (?, ?) ON CONFLICT (email) DO NOTHING").run(email, stored);
  res.json(202, { message: "If the address is new, the account is ready. Sign in now." });
});

app.post("/api/login", signInLimit, async (req, res) => {
  const { email, password } = req.body;
  if (!isText(email, 200) || !isText(password, 200)) return res.json(400, { error: "Email and password are needed" });
  const user = db.prepare("SELECT id, password FROM users WHERE email = ?").get(email);
  if (!(await passwordMatches(password, user?.password))) return res.json(401, { error: "Wrong email or password" });
  const id = crypto.randomBytes(32).toString("hex");
  sessions.set(id, { user: { id: user.id }, expires: Date.now() + WEEK * 1000 });
  res.setHeader("set-cookie", `session=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${WEEK}${secureCookie}`);
  res.json(200, { id: user.id });
});

app.get("/api/notes", requireUser, (req, res) => {
  const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
  const notes = db.prepare(`
    SELECT notes.id, title, group_concat(tags.name) AS tags
    FROM notes LEFT JOIN tags ON tags.note_id = notes.id
    WHERE user_id = ? AND notes.id < ?
    GROUP BY notes.id ORDER BY notes.id DESC LIMIT ?`).all(req.user.id, before, PAGE_SIZE);
  res.json(200, { notes, next: notes.length === PAGE_SIZE ? notes.at(-1).id : null });
});

app.post("/api/notes", requireUser, requireNote, (req, res) => {
  const { title, body } = req.body;
  const { lastInsertRowid } = db.prepare("INSERT INTO notes (user_id, title, body) VALUES (?, ?, ?)").run(req.user.id, title, body);
  res.json(201, { id: Number(lastInsertRowid) });
});

app.get("/api/notes/:id", requireUser, (req, res) => {
  const note = db.prepare("SELECT id, title, body FROM notes WHERE id = ? AND user_id = ?").get(req.params.id, req.user.id);
  if (!note) return res.json(404, { error: "Not found" });
  res.json(200, note);
});

app.patch("/api/notes/:id", requireUser, requireNote, (req, res) => {
  const { title, body } = req.body;
  const { changes } = db.prepare("UPDATE notes SET title = ?, body = ? WHERE id = ? AND user_id = ?").run(title, body, req.params.id, req.user.id);
  res.json(changes ? 200 : 404, { ok: Boolean(changes) });
});

app.delete("/api/notes/:id", requireUser, (req, res) => {
  const { changes } = db.prepare("DELETE FROM notes WHERE id = ? AND user_id = ?").run(req.params.id, req.user.id);
  res.json(changes ? 200 : 404, { ok: Boolean(changes) });
});

app.get("/api/search", requireUser, (req, res) => {
  const text = `%${String(req.query.q || "").slice(0, 100)}%`;
  res.json(200, db.prepare("SELECT id, title FROM notes WHERE user_id = ? AND title LIKE ? LIMIT 20").all(req.user.id, text));
});

app.post("/api/ai/summary", requireUser, aiLimit, async (req, res) => {
  if (!isText(req.body.text, 10_000)) return res.json(400, { error: "Add a text of up to 10,000 characters" });
  if (!process.env.OPENAI_API_KEY) return res.json(200, { summary: "(demo) No AI key is set." });
  const answer = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    signal: AbortSignal.timeout(30_000),
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({ model: process.env.AI_MODEL, input: req.body.text, max_output_tokens: 300 })
  });
  if (!answer.ok) throw new Error(`AI provider answered ${answer.status}`);
  res.json(200, await answer.json());
});

app.post("/api/checkout", requireUser, (req, res) => {
  const amount = Object.hasOwn(PRICES, req.body.plan) && PRICES[req.body.plan];
  if (!amount) return res.json(400, { error: "Unknown plan" });
  res.json(200, { line_items: [{ price_data: { currency: "usd", unit_amount: amount }, quantity: 1 }] });
});

app.post("/api/webhooks/stripe", (req, res) => {
  if (!verifyStripeSignature(req.rawBody, req.headers["stripe-signature"], process.env.STRIPE_WEBHOOK_SECRET)) {
    return res.json(400, { error: "Bad signature" });
  }
  const event = req.body;
  db.exec("BEGIN");
  try {
    const { changes } = db.prepare("INSERT INTO webhook_events (id) VALUES (?) ON CONFLICT DO NOTHING").run(event.id);
    if (changes && event.type === "checkout.session.completed") {
      db.prepare("UPDATE users SET plan = 'pro' WHERE id = ?").run(event.data.object.client_reference_id);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  res.json(200, { received: true });
});

const port = Number(process.env.PORT || 4200);
app.server.listen(port, "127.0.0.1", () => log("info", `Sound demo: http://localhost:${app.server.address().port}`));
