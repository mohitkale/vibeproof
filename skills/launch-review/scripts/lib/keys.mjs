// Copied from shared/keys.mjs by scripts/sync-shared.mjs. Edit that file, not this one.
// Key formats that the providers document. A value is never kept or printed.
const KEYS = [
  ["Stripe or Clerk live secret key", /\b[sr]k_live_[A-Za-z0-9]{16,}/g, "blocker"],
  ["Stripe or Clerk test secret key", /\b[sr]k_test_[A-Za-z0-9]{16,}/g, "worth"],
  ["Stripe webhook secret", /\bwhsec_[A-Za-z0-9+/=]{20,}/g, "serious"],
  ["OpenAI API key", /\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}|\bsk-[A-Za-z0-9]{32,}/g, "blocker"],
  ["Anthropic API key", /\bsk-ant-[A-Za-z0-9_-]{20,}/g, "blocker"],
  ["OpenRouter API key", /\bsk-or-v1-[A-Za-z0-9]{32,}/g, "blocker"],
  ["Groq API key", /\bgsk_[A-Za-z0-9]{40,}/g, "blocker"],
  ["xAI API key", /\bxai-[A-Za-z0-9]{60,}/g, "blocker"],
  ["Perplexity API key", /\bpplx-[A-Za-z0-9]{40,}/g, "blocker"],
  ["Hugging Face token", /\bhf_[A-Za-z0-9]{30,}/g, "blocker"],
  ["Replicate token", /\br8_[A-Za-z0-9]{30,}/g, "blocker"],
  ["Supabase secret key", /\bsb_secret_[A-Za-z0-9_-]{16,}/g, "blocker"],
  ["AWS access key", /\b(?:AKIA|ASIA)[A-Z2-7]{16}\b/g, "blocker"],
  ["Google sign-in client secret", /\bGOCSPX-[A-Za-z0-9_-]{24,}/g, "blocker"],
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/g, "blocker"],
  ["npm token", /\bnpm_[A-Za-z0-9]{36}\b/g, "blocker"],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{20,}/g, "blocker"],
  ["SendGrid API key", /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g, "blocker"],
  ["Resend API key", /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/g, "blocker"],
  ["private key", /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY(?: BLOCK)?-----(?:\\r|\\n|\s)*[A-Za-z0-9+/=]{40,}/g, "blocker"]
];
export const FAKE = /example|placeholder|your[-_ ]?|change[-_ ]?me|replace|xxxx|dummy|redacted|\.\.\.|<[^>]*>|(.)\1{5,}|123456|abcdef|process\.env|\$\{/i;
export const GOOGLE_KEY = /\bAIza[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/g;
const GOOGLE_AI = /generativelanguage|GoogleGenAI|GoogleGenerativeAI|google\/genai|google\/generative-ai|google\.generativeai|gemini/i;
const FIREBASE = /authDomain|firebaseapp\.com|messagingSenderId|storageBucket|initializeApp/;

// Lists the kind, place and level of each key in a text. It never returns the value.
export function findKeys(text) {
  const found = [];
  for (const [kind, regex, severity] of KEYS) {
    for (const m of text.matchAll(regex)) if (!FAKE.test(m[0])) found.push({ kind, index: m.index, severity, sure: true });
  }
  for (const m of text.matchAll(/\beyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g)) {
    try {
      const body = JSON.parse(Buffer.from(m[1], "base64url"));
      if (body.role === "service_role") found.push({ kind: "Supabase service_role key", index: m.index, severity: "blocker", sure: true });
    } catch { /* not a readable token */ }
  }
  // Google uses one format for public keys (Firebase, Maps) and for paid AI keys. The code around it tells which.
  for (const m of text.matchAll(GOOGLE_KEY)) {
    if (FAKE.test(m[0])) continue;
    const near = text.slice(Math.max(0, m.index - 400), m.index + 400);
    if (FIREBASE.test(near)) continue;
    if (GOOGLE_AI.test(near)) found.push({ kind: "Google AI (Gemini) key", index: m.index, severity: "blocker", sure: true });
    else if (!/maps\.googleapis|google\.maps|\bmaps?\b|maps?_?api/i.test(near)) found.push({ kind: "Google API key", index: m.index, severity: "serious", sure: false });
  }
  return found.sort((a, b) => a.index - b.index);
}
