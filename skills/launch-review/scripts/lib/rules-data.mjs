// Open databases, risky migrations and slow growth. Reads SQL, Firebase rules and Prisma schemas.
import { lineAt } from "./source.mjs";

export function statements(file) {
  const list = [];
  const regex = /'(?:[^']|'')*'|(\$\w*\$)[\s\S]*?\1|"[^"]*"|;/g;
  let start = 0;
  const push = end => {
    const text = file.code.slice(start, end);
    if (text.trim()) list.push({ sql: text.trim(), index: start + text.search(/\S/), file });
    start = end + 1;
  };
  for (const m of file.code.matchAll(regex)) if (m[0] === ";") push(m.index);
  push(file.code.length);
  return list;
}

const name = raw => raw.replace(/"/g, "").toLowerCase().replace(/^public\./, "");
const TABLE = String.raw`((?:"?\w+"?\.)?"?\w+"?)`;
const re = (source, flags = "i") => new RegExp(source.replace(/TABLE/g, TABLE).replace(/ /g, "\\s+"), flags);
const CREATE = re("^create (?:unlogged )?table (?:if not exists )?TABLE\\s*\\(");
const RLS = re("^alter table (?:if exists )?(?:only )?TABLE (enable|force|disable) row level security");
const POLICY = re("^create policy (\"[^\"]+\"|\\w+) on TABLE");

export function data(project, add) {
  const sqlFiles = project.files.filter(f => f.lang === "sql" && !/(^|\/)(tests?|fixtures|seeds?)\//.test(f.path) && !/seed/i.test(f.path));
  const all = sqlFiles.flatMap(statements);
  const where = s => ({ file: s.file.path, line: lineAt(s.file.text, s.index) });
  const supabase = project.has("Supabase") || all.some(s => /auth\.uid\(\)/i.test(s.sql));
  const tables = new Map();
  const indexed = new Set();
  const foreign = [];

  for (const s of all) {
    let m;
    if ((m = CREATE.exec(s.sql))) {
      const table = name(m[1]);
      tables.set(table, { at: s, rls: false });
      const body = s.sql.slice(s.sql.indexOf("(") + 1);
      let depth = 0, part = "";
      const parts = [];
      for (const c of body) {
        if (c === "(") depth++;
        if (c === ")") { depth--; if (depth < 0) break; }
        if (c === "," && !depth) { parts.push(part); part = ""; } else part += c;
      }
      parts.push(part);
      let offset = s.sql.indexOf("(") + 1;
      for (const text of parts) {
        const column = text.trim();
        const index = s.index + offset + text.search(/\S|$/);
        offset += text.length + 1;
        const list = /^(?:constraint\s+\S+\s+)?(?:primary\s+key|unique)\s*\(\s*"?(\w+)/i.exec(column);
        if (list) { indexed.add(`${table}.${list[1].toLowerCase()}`); continue; }
        const key = /^(?:constraint\s+\S+\s+)?foreign\s+key\s*\(\s*"?(\w+)/i.exec(column);
        if (key) { foreign.push({ table, column: key[1].toLowerCase(), file: s.file, index }); continue; }
        const col = /^"?(\w+)"?/.exec(column)?.[1].toLowerCase();
        if (/\bprimary\s+key\b|\bunique\b/i.test(column)) indexed.add(`${table}.${col}`);
        if (/\breferences\b/i.test(column)) foreign.push({ table, column: col, file: s.file, index });
      }
    } else if ((m = RLS.exec(s.sql))) {
      const table = tables.get(name(m[1]));
      if (table && m[2].toLowerCase() !== "force") { table.rls = m[2].toLowerCase() === "enable"; if (!table.rls) table.at = s; }
    } else if ((m = re("^drop table (?:if exists )?TABLE").exec(s.sql))) {
      tables.delete(name(m[1]));
      // SQLite tools copy a table, drop the old one and rename the copy. That loses nothing.
      if (all.some(o => o.file === s.file && o.index > s.index && new RegExp(`\\brename\\s+to\\s+"?${name(m[1]).replace(/^.*\./, "")}"?$`, "i").test(o.sql))) continue;
      if (!sqlFiles.some(f => f === s.file && re(`create table (?:if not exists )?${m[1].replace(/[."]/g, "\\$&")}`).test(f.code))) destructive(s, "deletes a table");
    } else if ((m = re("^create (?:unique )?index (?:concurrently )?(?:if not exists )?(?:\\S+ )?on (?:only )?TABLE\\s*(?:using \\w+\\s*)?\\(\\s*\"?(\\w+)").exec(s.sql))) {
      indexed.add(`${name(m[1])}.${m[2].toLowerCase()}`);
    } else if (/^alter\s+table[\s\S]*\bdrop\s+column\b/i.test(s.sql)) destructive(s, "deletes a column");
    else if (/^truncate\b/i.test(s.sql) || (/^delete\s+from\b/i.test(s.sql) && !/\bwhere\b/i.test(s.sql))) destructive(s, "deletes every row of a table");
    else if ((m = re("^alter table (?:only )?TABLE add (?:constraint \\S+ )?(?:primary key|unique)\\s*\\(\\s*\"?(\\w+)").exec(s.sql))) indexed.add(`${name(m[1])}.${m[2].toLowerCase()}`);

    if (supabase && (m = POLICY.exec(s.sql))) policy(s, name(m[2]));
    if (supabase && (m = re("^create (?:or replace )?view (?:if not exists )?TABLE").exec(s.sql)) && !/security_invoker\s*=\s*(true|on)/i.test(s.sql) && !/\./.test(name(m[1]))) add({
      rule: "view-skips-rls", area: "database", severity: "serious", confidence: "check", ...where(s),
      title: `The view "${name(m[1])}" skips row level security`,
      risk: "A view runs with its owner's rights, so it can show rows that the table's own rules hide.",
      fix: "Add `with (security_invoker = true)` to the view, or move it to a schema that the API does not expose.",
      verify: "Query the view as a normal signed-in user. Only that user's rows come back."
    });
  }

  function destructive(s, what) {
    add({
      rule: "destructive-migration", area: "releases", severity: "worth", confidence: "sure", ...where(s), group: "destructive",
      title: `A migration ${what}`,
      risk: "Once this runs on the live database, that data is gone. Going back to the old app version does not bring it back.",
      fix: "Take a backup and test restoring it first. Release the code that no longer needs the data, and delete the data in a later release.",
      verify: "A copy of the live database still works with both the old and the new app version after the migration."
    });
  }

  function policy(s, table) {
    const action = (/\bfor\s+(select|insert|update|delete|all)\b/i.exec(s.sql)?.[1] || "all").toLowerCase();
    if (/\bto\s+service_role\b/i.test(s.sql)) return;
    const open = /\b(?:using|with\s+check)\s*\(\s*\(*\s*true\s*\)/i.test(s.sql);
    const anyUser = /\b(?:using|with\s+check)\s*\(\s*\(*\s*(?:select\s+)?auth\.(?:uid\(\)\s*\)?\s*is\s+not\s+null|role\(\)\s*\)?\s*=\s*'authenticated')\s*\)/i.test(s.sql);
    if (/user_metadata/i.test(s.sql)) add({
      rule: "policy-trusts-user-metadata", area: "database", severity: "blocker", confidence: "likely", ...where(s),
      title: `A rule on "${table}" trusts data that users can edit`,
      risk: "Users can change their own user_metadata, so anyone can give themselves the role this rule looks for.",
      fix: "Keep roles in app_metadata or in a table that users cannot change.",
      verify: "Change user_metadata as a test user. That user gets no extra access."
    });
    if (!open && !anyUser) return;
    if (action === "select") {
      add({
        rule: "policy-public-read", area: "database", severity: "worth", confidence: "check", ...where(s),
        title: `${open ? "Everyone" : "Every signed-in user"} can read all rows in "${table}"`,
        risk: "This is right for public content such as published posts. It is a leak for anything personal.",
        fix: "If the data is personal, compare the owner column with `(select auth.uid())`.",
        verify: "Read the table as a second test user. Only rows meant for that user come back."
      });
    } else add({
      rule: "policy-open-write", area: "database", severity: "blocker", confidence: "sure", ...where(s),
      title: `${open ? "Anyone allowed by this rule" : "Any signed-in user"} can ${action === "all" ? "read and change" : action} every row in "${table}"`,
      risk: "The rule does not check who owns the row. One user can change another user's data.",
      fix: "Compare the owner column with `(select auth.uid())` in both `using` and `with check`.",
      verify: "Use test-user-access with two test users. The second user cannot change the first user's row."
    });
  }

  if (supabase) for (const [table, { rls, at }] of tables) {
    if (rls || table.includes(".")) continue;
    add({
      rule: "supabase-rls-off", area: "database", severity: "blocker", confidence: "likely", ...where(at),
      title: `The table "${table}" has no row level security`,
      risk: "The key in your web page can be used to read and change every row in this table, unless its access was removed in another way.",
      fix: `Run \`alter table public.${table} enable row level security;\` and add a rule for each action that users need.`,
      verify: "In the Supabase dashboard, open Advisors and run the security check. The table is no longer listed."
    });
  }

  for (const f of foreign) {
    if (indexed.has(`${f.table}.${f.column}`)) continue;
    add({
      rule: "missing-index", area: "growth", severity: "worth", confidence: "likely", file: f.file.path, line: lineAt(f.file.text, f.index), group: "missing-index",
      title: `The link column "${f.table}.${f.column}" has no index`,
      risk: "It is fast with 100 rows and slow with 100,000, because the database reads the whole table each time.",
      fix: `Add \`create index on ${f.table} (${f.column});\` in a new migration.`,
      verify: "Run `explain` on the query. It shows an index scan and not a sequential scan on a large table."
    });
  }

  for (const file of project.files.filter(f => f.isApp && f.path.endsWith(".prisma"))) {
    if (!/provider\s*=\s*"(postgresql|cockroachdb|sqlite)"/.test(file.code)) continue;
    for (const model of file.code.matchAll(/\bmodel\s+(\w+)\s*\{([\s\S]*?)\n\}/g)) {
      const body = model[2];
      for (const m of body.matchAll(/@relation\([^)]*fields:\s*\[\s*(\w+)/g)) {
        const column = m[1];
        const own = new RegExp(`^\\s*${column}\\s.*@(id|unique)\\b`, "m").test(body);
        if (own || new RegExp(`@@(index|unique|id)\\(\\s*(?:fields:\\s*)?\\[\\s*${column}\\b`).test(body)) continue;
        add({
          rule: "missing-index", area: "growth", severity: "worth", confidence: "likely", file: file.path, line: lineAt(file.code, model.index + model[0].indexOf(body) + m.index), group: "missing-index",
          title: `The link column "${model[1]}.${column}" has no index`,
          risk: "It is fast with 100 rows and slow with 100,000, because the database reads the whole table each time.",
          fix: `Add \`@@index([${column}])\` to the model and create a migration.`,
          verify: "Run `explain` on the query. It shows an index scan on a large table."
        });
      }
    }
  }

  const rules = project.find(/\.rules$/);
  for (const file of rules) {
    for (const m of file.code.matchAll(/\ballow\s+([\w\s,]+?)\s*(?::\s*if\s+([^;]+))?;/g)) {
      const condition = (m[2] || "true").replace(/\s+/g, " ").trim();
      const open = /^\(?true\)?$/.test(condition);
      const testMode = /^request\.time\s*</.test(condition);
      const anyUser = /^request\.auth(\.uid)?\s*!=\s*null$/.test(condition);
      if (!open && !testMode && !anyUser) continue;
      const writes = /write|create|update|delete/.test(m[1]);
      add({
        rule: "firebase-open-rules", area: "database", severity: writes ? "blocker" : anyUser || open ? "serious" : "blocker", confidence: writes || testMode ? "sure" : "check", file: file.path, line: lineAt(file.code, m.index),
        title: `${anyUser ? "Any signed-in user" : "Anyone on the internet"} can ${m[1].trim().replace(/\s*,\s*/g, " and ")} here`,
        risk: testMode ? "These are test rules with an end date. Until then everything is open, and after it the app stops working." : "The rule does not check who owns the data, so a stranger can read, change or delete it.",
        fix: "Compare `request.auth.uid` with the owner in the path or the document.",
        verify: "Try it in the Firebase rules simulator as a second user. The request is denied."
      });
    }
  }
  for (const file of project.find(/(^|\/)database\.rules\.json$/)) {
    for (const m of file.text.matchAll(/"\.(read|write)"\s*:\s*(true|"true"|"auth != null")/g)) add({
      rule: "firebase-open-rules", area: "database", severity: "blocker", confidence: m[1] === "write" ? "sure" : "check", file: file.path, line: lineAt(file.text, m.index),
      title: `${/auth/.test(m[2]) ? "Any signed-in user" : "Anyone on the internet"} can ${m[1]} this part of the database`,
      risk: "The rule does not check who owns the data.",
      fix: "Compare `auth.uid` with the owner in the path.",
      verify: "Try it in the Firebase rules simulator as a second user. The request is denied."
    });
  }

  for (const { file, json } of project.manifests) {
    for (const [key, script] of Object.entries(json.scripts || {})) {
      if (typeof script !== "string" || !/accept-data-loss|migrate\s+reset|--force-reset/.test(script) || !/build|deploy|start|release|postinstall/.test(key)) continue;
      add({
        rule: "release-can-delete-data", area: "releases", severity: "blocker", confidence: "sure", file: file.path, line: lineAt(file.text, Math.max(file.text.indexOf(`"${key}"`), 0)),
        title: `The "${key}" script can delete live data`,
        risk: "Each release changes the database without asking. A renamed column can wipe that column for every user.",
        fix: "Use saved migrations, for example `prisma migrate deploy`, and run them as their own step.",
        verify: "Run the script against a copy of the database with data in it. The data is still there."
      });
    }
  }
  const prisma = project.find(/schema\.prisma$/)[0];
  if (prisma && !project.find(/migrations\/.*\.sql$/).length) add({
    rule: "no-migrations", area: "releases", severity: "worth", confidence: "check", file: prisma.path, line: 1,
    title: "There are no saved database migrations",
    risk: "Nobody can see how the live database got its shape, or repeat it safely.",
    fix: "Create a first migration with `prisma migrate dev`, commit it, and use `prisma migrate deploy` for releases.",
    verify: "A new empty database gets the right tables from the migrations alone."
  });
  project.facts.tables = tables.size;
  project.facts.ruleFiles = rules.length;
}
