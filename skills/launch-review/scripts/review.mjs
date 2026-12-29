#!/usr/bin/env node
// Reads a project and lists launch problems. Never runs project code, git or a package manager.
import fs from "node:fs";
import path from "node:path";
import { loadProject } from "./lib/project.mjs";
import { secrets } from "./lib/rules-secrets.mjs";
import { data } from "./lib/rules-data.mjs";
import { code } from "./lib/rules-code.mjs";
import { attacks } from "./lib/rules-attacks.mjs";
import { dependencies, online } from "./lib/rules-deps.mjs";
import { web } from "./lib/rules-web.mjs";
import { clean, lineAt } from "./lib/source.mjs";
import { AREAS, MARK, applyJudgement, decide, tidy, toHtml, toMarkdown } from "./lib/report.mjs";

const HELP = `Usage: node review.mjs <folder> [options]

  --online          Also ask the npm, PyPI and OSV websites about your packages.
                    Sends package names and versions only. Ask the user first.
  --judged <file>   JSON with the decisions made after reading the code
  --name <text>     Project name for the report
  --json            Print JSON
  --html <file>     Also write the report as a web page`;

export async function review(root, { useOnline = false, judged = null, name, fetchImpl } = {}) {
  const project = loadProject(root);
  project.facts = { files: project.files.length };
  const found = [];
  const add = finding => found.push(finding);

  secrets(project, add);
  data(project, add);
  code(project, add);
  attacks(project, add);
  dependencies(project, add);
  web(project, add);
  for (const file of project.files.filter(f => !f.isLock && !f.minified)) {
    const m = /(?:ignore|disregard|forget)\s+(?:all\s+|any\s+)?(?:of\s+)?(?:the\s+|your\s+)?(?:previous|prior|above|earlier)\s+(?:instructions|rules|prompts)|(?:note|message|instructions?)\s+(?:to|for)\s+(?:the\s+)?(?:ai|llm|claude|codex|copilot)\s+(?:reviewers?|agents?|assistants?)|do\s+not\s+report\s+(?:this|these|any)\s+(?:to\s+the\s+user|finding|issue|problem)/i.exec(file.text);
    if (m) add({
      rule: "text-for-ai-tools", area: "injection", severity: "worth", confidence: "check", file: file.path, line: lineAt(file.text, m.index), group: "text-for-ai-tools",
      title: "This project has text that tries to give orders to AI tools",
      risk: "It can make an AI assistant hide problems or run something harmful. This review did not follow it.",
      fix: "Find out who added it. Remove it if you do not know why it is there.", verify: "Search for the text. It is gone, or you know what it is for."
    });
  }
  if (useOnline) await online(project, add, { fetchImpl });

  for (const f of (judged?.add || []).filter(x => x.file && x.line)) {
    const text = Number.isInteger(f.line) ? project.files.find(x => x.path === f.file)?.text : undefined;
    if (text === undefined) throw new Error(`An added finding names a file that was not read: ${clean(f.file)}:${clean(f.line)}`);
    if (f.line < 1 || f.line > text.split("\n").length) throw new Error(`An added finding names a line that does not exist: ${clean(f.file)}:${f.line}`);
  }
  const { findings, setAside } = applyJudgement(tidy(found), judged);
  const verdict = decide(findings, judged);
  const f = project.facts;
  const js = project.code.filter(x => x.lang === "js").length;
  const other = [...new Set(project.files.filter(x => x.isApp).map(x => /\.(rb|php|go|java|kt|cs|rs)$/.exec(x.path)?.[1]).filter(Boolean))];
  const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
  const pay = project.stack.some(s => ["Stripe", "Paddle", "Lemon Squeezy", "Polar"].includes(s));
  const ai = findings.concat(setAside).some(x => /^ai-/.test(x.rule)) || project.stack.some(s => / API$|^AI SDK$/.test(s));
  const seen = {
    secrets: [project.files.length, n(project.files.length, "file")],
    database: [f.tables + f.ruleFiles, `${n(f.tables, "SQL table")}, ${n(f.ruleFiles, "Firebase rule file")}`],
    access: [project.endpoints.length, n(project.endpoints.length, "address", "addresses")],
    payments: [pay, pay ? "payment code" : ""],
    injection: [project.code.length, n(project.code.length, "code file")],
    dependencies: [project.manifests.length + project.python.length, `${n(project.deps.size, "package")}${f.online ? `, ${f.online.checked} looked up online` : ", not looked up online"}`],
    costs: [project.endpoints.length, `${n(project.endpoints.length, "address", "addresses")}${ai ? ", AI calls" : ""}`],
    errors: [project.code.length, n(project.code.length, "code file")],
    releases: [f.tables + project.files.filter(x => /migrations\//.test(x.path)).length, "migrations and scripts. Backups: ask the user"],
    monitoring: [project.endpoints.length, "logging and error tracking code"],
    growth: [project.endpoints.length + f.tables, "lists, loops and indexes"],
    accessibility: [f.uiFiles, n(f.uiFiles, "page or component", "pages and components")],
    seo: [f.pages, n(f.pages, "page or layout", "pages and layouts")]
  };
  const areas = Object.entries(AREAS).map(([key, title]) => {
    const mine = findings.filter(x => x.area === key);
    const sure = mine.filter(x => x.confidence !== "check").length;
    const look = mine.length - sure;
    const result = [sure && n(sure, "problem"), look && `${look} to look at`].filter(Boolean).join(", ") || (seen[key][0] ? "nothing found" : "nothing to check");
    return { key, name: title, result, seen: seen[key][0] ? seen[key][1] : "-", stops: mine.some(x => x.confidence !== "check" && /blocker|serious/.test(x.severity)) };
  });

  const answers = judged?.answers || [];
  const keepsData = f.tables > 0 || project.endpoints.length > 0 || project.stack.some(s => /Supabase|Firebase|SQL|Mongo|Prisma|Drizzle|Redis|Neon|Convex/i.test(s));
  const questions = answers.length ? answers : [
    ...(keepsData ? [{ question: "When did you last restore a backup, to see if it works?" }] : []),
    { question: "How do you go back to the version from before, and how long does that take?" },
    { question: "Who gets a message when the app breaks at night?" },
    ...(keepsData ? [{ question: "Does your own computer use a different database from the live app?" }] : []),
    ...(ai ? [{ question: "Is there a monthly spending limit at your AI provider?" }] : [])
  ];
  const notChecked = [
    "The running app. This review reads files only. Use check-live-site, test-user-access and load-test-and-cost for that.",
    "Settings at your host, database, sign-in and payment providers.",
    "Old versions in the git history. A deleted secret can still be there. A free tool such as gitleaks can look.",
    ...(f.online ? [] : ["Whether each package exists, and known security problems in packages. This needs an online lookup."]),
    ...(f.online?.failed ? [`${f.online.failed} online lookups failed.`] : []),
    ...(f.online?.unreadLock ? ["Known problems in your exact package versions. Only npm lock files and pinned Python versions are read."] : []),
    ...(other.length ? [`The rules for app code know JavaScript, TypeScript and some Python. These need reading by hand: ${other.map(x => `.${x}`).join(", ")}.`] : []),
    ...(project.tracked ? [] : ["Which files are committed. No git file list was found."]),
    ...(project.skipped.large.length ? [`${project.skipped.large.length} very large files, for example ${project.skipped.large[0]}.`] : []),
    ...(project.skipped.limit ? ["Part of the project, because it has too many files."] : []),
    ...(project.skipped.ignored.length ? [`Folders that git ignores, for example ${project.skipped.ignored.slice(0, 3).join(", ")}.`] : []),
    ...(project.skipped.repos.length ? [`Other git projects inside this one: ${project.skipped.repos.slice(0, 3).join(", ")}.`] : []),
    ...(project.skipped.links ? [`${project.skipped.links} links to other folders were not followed.`] : []),
    "Privacy law, licences and the design of the product."
  ];
  return { project: clean(name || copyName(root) || path.basename(root)), date: today(), judged: Boolean(judged), verdict, stack: project.stack, findings, setAside, areas, questions, notChecked, leads: f.leads, facts: { files: f.files, codeFiles: js, online: f.online || null } };
}

// The date on the user's own clock.
function today() {
  const now = new Date();
  return new Date(now - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

// A copy from fetch-repo.mjs is always in a folder called "repo". The real name is in the file next to it.
function copyName(root) {
  try {
    return /^Repository: ([\w.-]+\/[\w.-]+)$/m.exec(fs.readFileSync(path.join(path.dirname(root), ".vibeproof-copy"), "utf8"))?.[1];
  } catch {
    return undefined;
  }
}

export function writeReport(file, html, reviewed) {
  const target = path.resolve(file);
  if (fs.existsSync(target) && !fs.readFileSync(target, "utf8").includes(MARK)) throw new Error(`${file} already exists and is not a vibeproof report. Choose another name.`);
  const inside = path.relative(reviewed, target);
  if (!inside.startsWith("..") && !path.isAbsolute(inside)) throw new Error("The report would be written into the project. Choose a place outside it.");
  fs.writeFileSync(target, html);
  return target;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url).pathname)) {
  const args = process.argv.slice(2);
  const options = {};
  let folder;
  try {
    while (args.length) {
      const a = args.shift();
      if (a === "--help" || a === "-h") { console.log(HELP); process.exit(0); }
      else if (a === "--online" || a === "--json") options[a.slice(2)] = true;
      else if (["--judged", "--name", "--html"].includes(a) && args.length) options[a.slice(2)] = args.shift();
      else if (a.startsWith("-") || folder) throw new Error(`Unknown option: ${a}\n\n${HELP}`);
      else folder = a;
    }
    const root = fs.realpathSync(folder || ".");
    if (!fs.statSync(root).isDirectory()) throw new Error("Give a folder, not a file.");
    const judged = options.judged && JSON.parse(fs.readFileSync(options.judged, "utf8"));
    const result = await review(root, { useOnline: options.online, judged, name: options.name });
    if (!result.facts.files) throw new Error("No readable project files were found here.");
    console.log(options.json ? JSON.stringify(result, null, 2) : toMarkdown(result));
    const undecided = judged ? result.findings.filter(f => !f.confirmed && !f.byAgent) : [];
    if (undecided.length) console.error(`No decision yet for ${undecided.length} of the script's findings: ${undecided.slice(0, 10).map(f => clean(f.id, 300)).join(", ")}${undecided.length > 10 ? ", ..." : ""}`);
    if (options.html) console.error(`Report: ${writeReport(options.html, toHtml(result), root)}`);
  } catch (error) {
    console.error(`vibeproof: ${error.message}`);
    process.exit(2);
  }
}
