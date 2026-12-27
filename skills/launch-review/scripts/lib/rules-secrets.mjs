import { lineAt } from "./source.mjs";

// Prefixes that the providers document. The value itself is never kept or printed.
const KEYS = [
  ["Stripe live secret key", /\b[sr]k_live_[A-Za-z0-9]{16,}/g, "blocker"],
  ["Stripe test secret key", /\b[sr]k_test_[A-Za-z0-9]{16,}/g, "worth"],
  ["Stripe webhook secret", /\bwhsec_[A-Za-z0-9+/=]{20,}/g, "serious"],
  ["OpenAI API key", /\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}|\bsk-[A-Za-z0-9]{32,}/g, "blocker"],
  ["Anthropic API key", /\bsk-ant-[A-Za-z0-9_-]{20,}/g, "blocker"],
  ["Supabase secret key", /\bsb_secret_[A-Za-z0-9_-]{16,}/g, "blocker"],
  ["AWS access key", /\b(?:AKIA|ASIA)[A-Z2-7]{16}\b/g, "blocker"],
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/g, "blocker"],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{20,}/g, "blocker"],
  ["SendGrid API key", /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g, "blocker"],
  ["Resend API key", /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/g, "blocker"],
  ["private key", /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY(?: BLOCK)?-----\s*[A-Za-z0-9+/=]{40,}/g, "blocker"]
];
const FAKE = /example|placeholder|your[-_ ]?|change[-_ ]?me|replace|xxxx|dummy|redacted|\.\.\.|<[^>]*>|(.)\1{5,}|123456|abcdef|process\.env|\$\{/i;
const NAMED = /\b([A-Za-z_]*(?:secret|passwd|password|api_?key|apikey|private_?key|auth_?token|access_?token|service_?role(?:_?key)?))["']?\s*[:=]\s*(["'`])([^"'`\s]{12,})\2/gi;
const PUBLIC = /\b((?:NEXT_PUBLIC|VITE|EXPO_PUBLIC|REACT_APP|NUXT_PUBLIC|PUBLIC|GATSBY)_[A-Z0-9_]*(?:SECRET|SERVICE_ROLE|PRIVATE_KEY|PASSWORD|OPENAI_(?:API_)?KEY|ANTHROPIC_(?:API_)?KEY|DATABASE_URL)[A-Z0-9_]*)\b/g;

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
    for (const [kind, regex, severity] of KEYS) {
      for (const m of file.text.matchAll(regex)) if (!FAKE.test(m[0])) report(m.index, kind, file.isApp ? severity : "serious", file.isApp ? "sure" : "check");
    }
    for (const m of file.text.matchAll(/\beyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g)) {
      let role = "";
      try { role = JSON.parse(Buffer.from(m[1], "base64url")).role; } catch { /* not a readable token */ }
      if (role === "service_role") report(m.index, "Supabase service_role key", "blocker", "sure");
    }
    for (const m of file.text.matchAll(/\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s"'`/]+:([^@\s"'`]+)@([^/\s"'`:]+)/g)) {
      if (!FAKE.test(m[0]) && !/^(localhost|127\.|db$|postgres$|host)/.test(m[2]) && !/^(postgres|password|pass|root)$/i.test(m[1])) report(m.index, "database password", "blocker");
    }
    if (file.isApp && (file.lang === "js" || file.lang === "py")) {
      for (const m of file.code.matchAll(NAMED)) {
        if (mixed(m[3]) && !FAKE.test(m[3]) && !/[/.:]{1}\w+[/.:]/.test(m[3])) report(m.index, `value for "${m[1]}"`, "blocker");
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
    const direct = file.isApp && /dangerouslyAllowBrowser\s*:\s*true/.exec(file.code);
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
