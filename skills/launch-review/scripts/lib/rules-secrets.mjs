import { lineAt } from "./source.mjs";
import { FAKE, GOOGLE_KEY, findKeys } from "./keys.mjs";

const NAMED = /\b([A-Za-z_]*(?:secret|passwd|password|api_?key|apikey|private_?key|auth_?token|access_?token|service_?role(?:_?key)?))["']?\s*[:=]\s*(["'`])([^"'`\s]{12,})\2/gi;
const PREFIX = "(?:NEXT_PUBLIC|VITE|EXPO_PUBLIC|REACT_APP|NUXT_PUBLIC|PUBLIC|GATSBY|VUE_APP)";
// Services whose keys must stay on the server. Maps, Firebase, analytics and "publishable" keys are made to be public.
const PRIVATE_SERVICE = "OPENAI|ANTHROPIC|CLAUDE|GEMINI|GENAI|GOOGLE_AI|GOOGLE_GENERATIVE_AI|GROQ|GROK|XAI|MISTRAL|COHERE|DEEPSEEK|OPENROUTER|PERPLEXITY|REPLICATE|HUGGING_?FACE|HF|ELEVEN_?LABS|TOGETHER|FIREWORKS|AI|LLM|RESEND|SENDGRID|MAILGUN|POSTMARK|BREVO|TWILIO|GITHUB|NOTION|AIRTABLE";
const PUBLIC = new RegExp(String.raw`\b(${PREFIX}_(?:[A-Z0-9_]*(?:SECRET|SERVICE_ROLE|PRIVATE_KEY|PASSWORD|DATABASE_URL)[A-Z0-9_]*|(?:[A-Z0-9]+_)*(?:${PRIVATE_SERVICE})_(?:[A-Z0-9]+_)*(?:KEY|TOKEN)))\b`, "g");

const mixed = value => /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value);

export function secrets(project, add) {
  const envFile = f => /(^|\/)\.env[^/]*$/.test(f.path);
  const envSample = f => /\.(example|sample|template|dist)$|(^|\/)\.env\.(example|sample|template)/.test(f.path);

  for (const file of project.files) {
    if (file.isLock || (envFile(file) && !envSample(file))) continue;
    const seen = new Set();
    const report = (index, kind, severity, confidence = "likely") => {
      const line = lineAt(file.text, index);
      if (seen.has(line)) return;
      seen.add(line);
      add({
        rule: "secret-in-code", area: "secrets", severity, confidence, file: file.path, line,
        title: `A ${kind} is written in the project`,
        risk: "Anyone who can see this code can use the key: read your data, spend your money or act as your app. If it was ever pushed, treat it as stolen.",
        fix: "Create a new key at the provider and turn off the old one. Keep the new one only in the host's environment settings, and read it from there.",
        verify: "The old key no longer works at the provider, and a new review does not list this line."
      });
    };
    for (const k of findKeys(file.text)) report(k.index, k.kind, file.isApp || k.severity === "worth" ? k.severity : "serious", file.isApp && k.sure ? "sure" : "check");
    for (const m of file.text.matchAll(/\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s"'`/]+:([^@\s"'`]+)@([^/\s"'`:]+)/g)) {
      if (!FAKE.test(m[0]) && !/^(localhost|127\.|db$|postgres$|host)/.test(m[2]) && !/^(postgres|password|pass|root)$/i.test(m[1])) report(m.index, "database password", "blocker");
    }
    if (file.isApp && (file.lang === "js" || file.lang === "py")) {
      for (const m of file.code.matchAll(NAMED)) {
        if (mixed(m[3]) && !FAKE.test(m[3]) && !m[3].match(GOOGLE_KEY) && !/[/.:]{1}\w+[/.:]/.test(m[3])) report(m.index, `value for "${m[1]}"`, "blocker");
      }
    }
    if (file.isApp || envSample(file)) {
      for (const m of file.code.matchAll(PUBLIC)) {
        if (/PUBLISHABLE|ANON/.test(m[1])) continue;
        add({
          rule: "secret-sent-to-browser", area: "secrets", severity: "blocker", confidence: "likely", file: file.path, line: lineAt(file.code, m.index), group: m[1],
          title: `${m[1]} is copied into the browser code`,
          risk: "Settings with this prefix are built into the page. Every visitor can read the secret with the browser's developer tools.",
          fix: "Create a new key, remove the public prefix, and use the key only in server code. The browser calls your server, not the provider.",
          verify: "Build the app and search the built files for the setting name and the start of the key. Nothing should appear."
        });
      }
    }
    // Code that runs in the visitor's browser: marked "use client", or served as it is from a public folder.
    const inBrowser = file.isApp && file.lang === "js" && (/^\s*["']use client["']/.test(file.code) || (/(^|\/)(public|static|www)\//.test(file.path) && !/(^|\/)api\//.test(file.path)));
    const direct = file.isApp && (/dangerouslyAllowBrowser\s*:\s*true/.exec(file.code) || (inBrowser && /https:\/\/(?:api\.(?:openai|anthropic|groq|mistral|deepseek|perplexity|x)\.(?:com|ai)|generativelanguage\.googleapis\.com|openrouter\.ai)\//.exec(file.code)));
    if (direct) add({
      rule: "ai-key-in-browser", area: "secrets", severity: "blocker", confidence: "likely", file: file.path, line: lineAt(file.code, direct.index),
      title: "The AI provider is called from the browser with your key",
      risk: "Every visitor can copy the key and spend your money.",
      fix: "Move this call into a server route that needs a signed-in user, then create a new key.",
      verify: "Open the network tab, use the feature, and check that no request goes to the AI provider."
    });
  }

  const ignore = project.find(/(^|\/)\.gitignore$/).map(f => f.text).join("\n");
  for (const file of project.files.filter(f => envFile(f) && !envSample(f))) {
    const values = [...file.text.matchAll(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*["']?([^\s"'#]+)/gim)].filter(m => /SECRET|KEY|TOKEN|PASS|DATABASE_URL|DSN/i.test(m[1]) && !/PUBLIC|PUBLISHABLE|ANON/i.test(m[1]) && !FAKE.test(m[2]));
    if (!values.length) continue;
    const line = lineAt(file.text, values[0].index + values[0][0].indexOf(values[0][1]));
    if (project.tracked?.has(file.path)) add({
      rule: "env-committed", area: "secrets", severity: "blocker", confidence: "sure", file: file.path, line,
      title: `The settings file ${file.path} is committed to git`,
      risk: "Everyone with access to the repository has these secrets, and they stay in the git history after you delete the file.",
      fix: "Create new values for every secret in this file. Then run `git rm --cached` on it and add `.env` to `.gitignore`.",
      verify: "`git ls-files` no longer lists the file, and the old values no longer work."
    });
    else if (!/^\s*(\*\*\/)?\/?\.env(\*|\.\*|\.local|\s*$)/m.test(ignore)) add({
      rule: "env-not-ignored", area: "secrets", severity: "serious", confidence: "sure", file: file.path, line,
      title: "The settings file with secrets is not in .gitignore",
      risk: "The next `git add .` puts your secrets into the repository.",
      fix: "Add `.env` and `.env.*` to `.gitignore`, and keep an `.env.example` without values.",
      verify: "`git status` does not list the file."
    });
  }
}
