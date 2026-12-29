// A very small web framework, so the demo runs without installing anything.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".txt": "text/plain", ".xml": "application/xml", ".svg": "image/svg+xml" };

export function createRouter({ publicDir, onError }) {
  const routes = [];
  const add = method => (pattern, ...handlers) => {
    const names = [];
    const source = pattern.replace(/:(\w+)/g, (_, name) => (names.push(name), "([^/]+)"));
    routes.push({ method, names, regex: new RegExp(`^${source}$`), handlers });
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    res.setHeader("content-security-policy", "default-src 'self'; frame-ancestors 'self'");
    res.setHeader("x-content-type-options", "nosniff");
    res.json = (status, value) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    try {
      for (const route of routes) {
        const match = route.method === req.method && route.regex.exec(url.pathname);
        if (!match) continue;
        req.params = Object.fromEntries(route.names.map((name, i) => [name, decodeURIComponent(match[i + 1])]));
        req.query = Object.fromEntries(url.searchParams);
        req.cookies = Object.fromEntries((req.headers.cookie || "").split("; ").filter(Boolean).map(c => c.split("=")));
        req.rawBody = await readBody(req);
        const isJson = (req.headers["content-type"] || "").startsWith("application/json");
        req.body = isJson && req.rawBody.length ? JSON.parse(req.rawBody) : {};
        for (const handler of route.handlers) {
          await handler(req, res);
          if (res.writableEnded) return;
        }
        return;
      }
      if (req.method === "GET" && sendFile(publicDir, url.pathname, res)) return;
      res.json(404, { error: "Not found" });
    } catch (error) {
      if (!res.headersSent) onError(error, req, res);
      else res.end();
    }
  });

  return { get: add("GET"), post: add("POST"), patch: add("PATCH"), delete: add("DELETE"), server };
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 100_000) throw Object.assign(new Error("Request is too large"), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function sendFile(dir, pathname, res) {
  const name = pathname === "/" ? "index.html" : pathname.slice(1);
  // Only names from the folder listing are served, so "../" cannot leave the folder.
  if (!fs.readdirSync(dir).includes(name)) return false;
  res.writeHead(200, { "content-type": TYPES[path.extname(name)] || "application/octet-stream" });
  res.end(fs.readFileSync(path.join(dir, name)));
  return true;
}
