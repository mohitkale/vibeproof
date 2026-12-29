// Broken on purpose. Every problem in this file is listed in ../planted.json.
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRouter } from "./lib/router.mjs";
import { openDatabase } from "./lib/db.mjs";

const JWT_SECRET = "pQ8rT5wZ2xC7vN4mK9jH3gF6";
const db = openDatabase();
const sessions = new Map();

const app = createRouter({
  publicDir: fileURLToPath(new URL("./public", import.meta.url)),
  onError: (error, req, res) => res.json(500, { error: error.message, stack: error.stack })
});

function requireUser(req, res) {
  req.user = sessions.get(req.cookies.session);
  if (!req.user) res.json(401, { error: "Sign in first" });
}

const hash = password => crypto.createHash("md5").update(password).digest("hex");

app.post("/api/signup", (req, res) => {
  const { email, password } = req.body;
  const { lastInsertRowid } = db.prepare("INSERT INTO users (email, password) VALUES (?, ?)").run(email, hash(password));
  res.json(201, { id: Number(lastInsertRowid) });
});

app.post("/api/login", (req, res) => {
  const { email, password } = req.body;
  const user = db.prepare("SELECT * FROM users WHERE email = ? AND password = ?").get(email, hash(password));
  if (!user) return res.json(401, { error: "Wrong email or password" });
  const id = crypto.createHmac("sha256", JWT_SECRET).update(`${user.id}:${Date.now()}`).digest("hex");
  sessions.set(id, user);
  res.setHeader("set-cookie", `session=${id}; Path=/`);
  res.json(200, { id: user.id });
});

app.get("/api/notes", requireUser, (req, res) => {
  const notes = db.prepare("SELECT * FROM notes ORDER BY id DESC").all();
  for (const note of notes) {
    note.tags = db.prepare("SELECT name FROM tags WHERE note_id = ?").all(note.id);
  }
  res.json(200, notes);
});

app.post("/api/notes", requireUser, (req, res) => {
  const { title, body } = req.body;
  const { lastInsertRowid } = db.prepare("INSERT INTO notes (user_id, title, body) VALUES (?, ?, ?)").run(req.user.id, title, body);
  res.json(201, { id: Number(lastInsertRowid) });
});

app.get("/api/notes/:id", requireUser, (req, res) => {
  const note = db.prepare("SELECT * FROM notes WHERE id = ?").get(req.params.id);
  if (!note) return res.json(404, { error: "Not found" });
  res.json(200, note);
});

app.patch("/api/notes/:id", requireUser, (req, res) => {
  db.prepare("UPDATE notes SET title = ?, body = ? WHERE id = ?").run(req.body.title, req.body.body, req.params.id);
  res.json(200, { ok: true });
});

app.delete("/api/notes/:id", (req, res) => {
  db.prepare("DELETE FROM notes WHERE id = ?").run(req.params.id);
  res.json(200, { ok: true });
});

app.get("/api/search", requireUser, (req, res) => {
  const rows = db.prepare(`SELECT id, title FROM notes WHERE user_id = ${req.user.id} AND title LIKE '%${req.query.q}%' LIMIT 20`).all();
  res.json(200, rows);
});

app.post("/api/ai/summary", async (req, res) => {
  if (!process.env.OPENAI_API_KEY) return res.json(200, { summary: "(demo) No AI key is set." });
  const answer = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({ model: process.env.AI_MODEL, input: req.body.text })
  });
  res.json(200, await answer.json());
});

app.post("/api/checkout", requireUser, async (req, res) => {
  res.json(200, { line_items: [{ price_data: { currency: "usd", unit_amount: req.body.price }, quantity: 1 }] });
});

app.post("/api/webhooks/stripe", (req, res) => {
  const event = req.body;
  if (event.type === "checkout.session.completed") {
    db.prepare("UPDATE users SET plan = 'pro' WHERE id = ?").run(event.data.object.client_reference_id);
  }
  res.json(200, { received: true });
});

app.get("/search", (req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  res.end(`<h1>Results for ${req.query.q}</h1>`);
});

app.get("/go", (req, res) => {
  res.writeHead(302, { location: req.query.next });
  res.end();
});

const port = Number(process.env.PORT || 4100);
app.server.listen(port, "127.0.0.1", () => console.log(`Broken demo: http://localhost:${app.server.address().port}`));
