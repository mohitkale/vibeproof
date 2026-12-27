// Copied from shared/robots.mjs by scripts/sync-shared.mjs. Edit that file, not this one.
// Reads robots.txt the way Google documents it: most specific group, then longest matching rule.
export function parseRobots(text) {
  const groups = [];
  const sitemaps = [];
  let current = null;
  let open = false;
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*([\w-]+)\s*:\s*(.*?)\s*$/.exec(raw.replace(/#.*/, ""));
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key === "sitemap") sitemaps.push(m[2]);
    else if (key === "user-agent") {
      if (!open) groups.push((current = { agents: [], rules: [] }));
      current.agents.push(m[2].toLowerCase());
      open = true;
    } else if ((key === "allow" || key === "disallow") && current) {
      open = false;
      if (m[2]) current.rules.push({ allow: key === "allow", path: m[2] });
    } else open = false;
  }
  return { groups, sitemaps };
}

export function isAllowed(robots, agent, path) {
  const name = agent.toLowerCase();
  const own = robots.groups.filter(g => g.agents.includes(name));
  const groups = own.length ? own : robots.groups.filter(g => g.agents.includes("*"));
  let best = null;
  for (const rule of groups.flatMap(g => g.rules)) {
    const source = rule.path.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*").replace(/\$(?!$)/g, "\\$");
    if (!new RegExp(`^${source}`).test(path)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
  }
  return !best || best.allow;
}
