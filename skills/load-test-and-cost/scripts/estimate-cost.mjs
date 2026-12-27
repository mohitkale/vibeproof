#!/usr/bin/env node
// Turns written assumptions and dated prices into a monthly cost for three sizes.
//   node estimate-cost.mjs costs.json [--json]
import fs from "node:fs";

const FROM = { measured: "measured", user: "the user said", guess: "a guess" };

export function estimate(input, today = new Date()) {
  const need = (ok, text) => { if (!ok) throw new Error(text); };
  const sizes = input.sizes || [100, 1000, 10000];
  need(input.assumptions && Object.keys(input.assumptions).length, "List the assumptions.");
  for (const [name, a] of Object.entries(input.assumptions)) need(Number.isFinite(a.value) && a.value >= 0 && FROM[a.from] && a.means, `The assumption "${name}" needs a value, "means", and "from" (measured, user or guess).`);
  need(Array.isArray(input.prices) && input.prices.length, "List the prices.");
  const stale = [];
  for (const p of input.prices) {
    need(p.name && /^https:\/\//.test(p.source || "") && /^\d{4}-\d\d-\d\d$/.test(p.checked || ""), `The price "${p.name || "?"}" needs a name, a source link and the date you checked it.`);
    need(p.monthly !== undefined || (Number.isFinite(p.price) && Number.isFinite(p.per) && p.per > 0 && Array.isArray(p.uses) && p.uses.length), `The price "${p.name}" needs "monthly", or "price", "per" and "uses".`);
    for (const key of p.uses || []) need(input.assumptions[key], `The price "${p.name}" uses an unknown assumption: ${key}`);
    if (today - Date.parse(p.checked) > 30 * 86400_000) stale.push(p.name);
  }
  const rows = input.prices.map(p => ({
    name: p.name, source: p.source, checked: p.checked,
    costs: sizes.map(users => {
      if (p.monthly !== undefined) return p.monthly;
      const amount = users * p.uses.reduce((product, key) => product * input.assumptions[key].value, 1);
      return (Math.max(0, amount - (p.included || 0)) / p.per) * p.price;
    })
  }));
  const credit = input.credit || 0;
  return { sizes, rows, totals: sizes.map((_, i) => rows.reduce((sum, r) => sum + r.costs[i], 0) - Math.min(credit, rows.filter(r => (input.creditFor || []).includes(r.name)).reduce((sum, r) => sum + r.costs[i], 0))), credit, creditFor: input.creditFor || [], assumptions: input.assumptions, stale, guesses: Object.values(input.assumptions).filter(a => a.from === "guess").length };
}

export function toMarkdown(r) {
  const money = n => `$${n < 10 && n > 0 ? n.toFixed(2) : Math.round(n).toLocaleString("en-US")}`;
  return ["## Estimated cost per month", "", `| Item | ${r.sizes.map(s => `${s.toLocaleString("en-US")} users`).join(" | ")} | Price from |`, `| --- | ${r.sizes.map(() => "---:").join(" | ")} | --- |`,
    ...r.rows.map(x => `| ${x.name} | ${x.costs.map(money).join(" | ")} | [${new URL(x.source).hostname}](${x.source}), ${x.checked} |`),
    ...(r.credit ? [`| Included credit, up to ${money(r.credit)} | ${r.sizes.map((_, i) => `-${money(Math.min(r.credit, r.rows.filter(x => r.creditFor.includes(x.name)).reduce((s, x) => s + x.costs[i], 0)))}`).join(" | ")} | |`] : []),
    `| **Total** | ${r.totals.map(t => `**${money(t)}**`).join(" | ")} | |`, "", "## What this assumes", "", "| Assumption | Value | Where it comes from |", "| --- | ---: | --- |",
    ...Object.values(r.assumptions).map(a => `| ${a.means} | ${a.value.toLocaleString("en-US", { maximumFractionDigits: 6 })} | ${FROM[a.from]} |`), "",
    `${r.guesses} of ${Object.keys(r.assumptions).length} assumptions are guesses. Taxes, extra team seats and discounts are not included.`,
    ...(r.stale.length ? [`These prices are older than 30 days, so check them again: ${r.stale.join(", ")}.`] : [])].join("\n");
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url).pathname)) {
  try {
    const [file, format] = process.argv.slice(2);
    if (!file) throw new Error("Use: estimate-cost.mjs costs.json");
    const result = estimate(JSON.parse(fs.readFileSync(file, "utf8")));
    console.log(format === "--json" ? JSON.stringify(result, null, 2) : toMarkdown(result));
  } catch (error) {
    console.error(`vibeproof: ${error.message}`);
    process.exitCode = 2;
  }
}
