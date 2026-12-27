import { DatabaseSync } from "node:sqlite";

export function openDatabase() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'free');
    CREATE TABLE notes (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users (id), title TEXT NOT NULL, body TEXT NOT NULL);
    CREATE INDEX notes_user ON notes (user_id, id);
    CREATE TABLE tags (id INTEGER PRIMARY KEY, note_id INTEGER NOT NULL REFERENCES notes (id) ON DELETE CASCADE, name TEXT NOT NULL);
    CREATE INDEX tags_note ON tags (note_id);
    CREATE TABLE webhook_events (id TEXT PRIMARY KEY);
  `);
  db.prepare("INSERT INTO users (id, email, password) VALUES (1, 'sample@example.test', 'no-login')").run();
  const note = db.prepare("INSERT INTO notes (user_id, title, body) VALUES (1, ?, ?)");
  const tag = db.prepare("INSERT INTO tags (note_id, name) VALUES (?, 'demo')");
  for (let i = 1; i <= 800; i++) {
    note.run(`Sample note ${i}`, "Sample text for the load test.");
    tag.run(i);
  }
  return db;
}
