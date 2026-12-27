import { DatabaseSync } from "node:sqlite";

// In memory, so every start is clean. The planted slow part: no indexes, and thousands of rows.
export function openDatabase() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, password TEXT, plan TEXT DEFAULT 'free');
    CREATE TABLE notes (id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT, body TEXT);
    CREATE TABLE tags (id INTEGER PRIMARY KEY, note_id INTEGER, name TEXT);
  `);
  const note = db.prepare("INSERT INTO notes (user_id, title, body) VALUES (1, ?, ?)");
  const tag = db.prepare("INSERT INTO tags (note_id, name) VALUES (?, 'demo')");
  for (let i = 1; i <= 800; i++) {
    note.run(`Sample note ${i}`, "Sample text for the load test.");
    tag.run(i);
  }
  return db;
}
