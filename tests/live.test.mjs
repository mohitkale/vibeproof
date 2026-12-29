import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { startDemo } from "./helpers.mjs";
import { check, checkOwner, toText } from "../skills/check-live-site/scripts/site-check.mjs";

const key = (...parts) => parts.join("");
async function serve(t, handler) {
  const seen = [];
  const server = http.createServer((req, res) => { seen.push(req); handler(req, res); });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  return { url: `http://localhost:${server.address().port}`, seen };
}
const send = (res, body, type = "text/html", headers = {}, status = 200) => { res.writeHead(status, { "content-type": type, ...headers }); res.end(body); };

test("a leaky site: finds each problem and never prints a value", async t => {
  const groq = key("gs", "k_", "Zk4Qw8Er2Ty6Ui1Op5As9Df3Gh7Jk0Lz4XcVb2Nm8Qa5Wsx7Ed");
  const claude = key("sk-", "ant-", "api03-Zt5bQx81LmPwR7kVnC2y");
  const { url, seen } = await serve(t, (req, res) => {
    const cors = req.headers.origin ? { "access-control-allow-origin": req.headers.origin, "access-control-allow-credentials": "true" } : {};
    if (req.url === "/") return send(res, '<html><script src="/assets/main.js"></script><script src="https://cdn.example/x.js"></script>', "text/html", { "set-cookie": ["session=abc-private-value; Path=/; SameSite=None", "theme=dark"], "x-powered-by": "Express", ...cors });
    if (req.url === "/assets/main.js") return send(res, `const k="${groq}";import("./chunk-a.js");\n//# sourceMappingURL=main.js.map`, "text/javascript");
    if (req.url === "/assets/chunk-a.js") return send(res, `x;\nconst c="${claude}"`, "text/javascript");
    if (req.url === "/assets/main.js.map") return send(res, '{"version":3,"sources":["a.ts"]}', "application/json");
    if (req.url === "/.env") return send(res, "DB_PASSWORD=very-private", "text/plain");
    if (req.url === "/.git/HEAD") return send(res, "ref: refs/heads/main\n", "text/plain");
    send(res, "Error: no\n    at handler (/srv/app/server.js:10:5)", "text/plain", {}, 500);
  });
  const result = await check(url);
  assert.deepEqual(new Set(result.problems.map(p => p.rule)), new Set(["key-in-browser", "file-public", "open-cors", "cookie-readable", "forged-requests", "header-csp", "header-frames", "header-nosniff", "header-software", "source-map", "error-details-shown"]));
  assert.equal(result.problems.filter(p => p.rule === "key-in-browser").length, 2);
  assert.equal(result.problems.filter(p => p.rule === "file-public").length, 2);
  assert.ok(result.problems.some(p => p.where.endsWith("chunk-a.js, line 2")));
  const out = toText(result) + JSON.stringify(result);
  for (const secret of [groq, claude, "very-private", "abc-private-value"]) assert.ok(!out.includes(secret));
  assert.deepEqual(result.elsewhere, ["cdn.example"]);
  assert.ok(seen.every(r => r.method === "GET" && !r.headers.cookie), "it only reads");
});

test("a careful site: stays quiet, also when every address gives the start page", async t => {
  const { url } = await serve(t, (req, res) => (req.url.startsWith("/app.js")
    ? send(res, `const firebaseConfig={apiKey:"${key("AI", "zaSyD3kQ9vRt7LmXw2Bn8HfJc5PzGy4TsUeKo")}",authDomain:"a.firebaseapp.com"};const pk="${key("pk_", "live_", "4eC39HqLyjWDarjtT1zdp7dc")}"`, "text/javascript")
    : send(res, '<!doctype html><script src="/app.js"></script>', "text/html", { "content-security-policy": "default-src 'self'; frame-ancestors 'self'", "x-content-type-options": "nosniff", "set-cookie": "session=x; HttpOnly; Secure; SameSite=Lax" })));
  assert.deepEqual((await check(url)).problems, []);
});

test("only the user's own site, and never on to another one", async t => {
  assert.throws(() => checkOwner("https://shop.example"), /Is shop\.example your own site/);
  assert.throws(() => checkOwner("https://shop.example", "other.example"), /your own site/);
  for (const bad of ["file:///etc/passwd", "shop", "https://a:b@shop.example"]) assert.throws(() => checkOwner(bad, "shop.example"));
  assert.equal(checkOwner("https://shop.example/x", "shop.example").hostname, "shop.example");
  const { url } = await serve(t, (req, res) => send(res, "", "text/html", { location: "https://other.example/" }, 302));
  await assert.rejects(check(url), /sends visitors to other\.example/);
});

test("it stops after a fixed number of files", async t => {
  const { url, seen } = await serve(t, (req, res) => { const n = Number(/(\d+)/.exec(req.url)?.[1] || 0); return req.url === "/" || n ? send(res, n ? `import("./f${n + 1}.js")` : '<script src="/f1.js"></script>', n ? "text/javascript" : "text/html") : send(res, "", "text/plain", {}, 404); });
  const result = await check(url);
  assert.equal(result.files, 40);
  assert.ok(result.more && seen.length < 60);
});

test("both demo apps", async t => {
  const [bad, good] = await Promise.all([startDemo(t, "broken-app"), startDemo(t, "sound-app")]);
  const [a, b] = await Promise.all([check(bad), check(good)]);
  assert.ok(a.problems.length && a.problems.every(p => /header/.test(p.rule)), JSON.stringify(a.problems.map(p => p.rule)));
  assert.deepEqual(b.problems.map(p => p.rule), []);
});
