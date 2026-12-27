import crypto from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(crypto.scrypt);

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString("hex")}:${(await scrypt(password, salt, 32)).toString("hex")}`;
}

export async function passwordMatches(password, stored) {
  const [salt, key] = (stored || "").split(":");
  if (!key) return false;
  return crypto.timingSafeEqual(await scrypt(password, Buffer.from(salt, "hex"), 32), Buffer.from(key, "hex"));
}

// Counts in memory. With more than one server, keep the counts in a shared store.
export function rateLimit({ max, seconds, key }) {
  const hits = new Map();
  return (req, res) => {
    const now = Date.now();
    const id = key(req);
    const recent = (hits.get(id) || []).filter(time => now - time < seconds * 1000);
    if (hits.size > 10_000) hits.clear();
    hits.set(id, [...recent, now]);
    if (recent.length >= max) {
      res.setHeader("retry-after", String(seconds));
      res.json(429, { error: "Too many requests. Try again later." });
    }
  };
}

// Stripe signs "<time>.<raw body>". See https://docs.stripe.com/webhooks#verify-manually
export function verifyStripeSignature(rawBody, header, secret) {
  const parts = Object.fromEntries((header || "").split(",").map(part => part.split("=")));
  if (!secret || !parts.t || !parts.v1 || Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${parts.t}.${rawBody}`).digest();
  const given = Buffer.from(parts.v1, "hex");
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
