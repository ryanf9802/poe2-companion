// Prints what answers cost: averages by model, and totals. Reads the app's cost file (one line per answer, on this PC only).
// Usage: npm run costs [-- path/to/costs.jsonl]
import os from "node:os";
import path from "node:path";
import { averagesByModel, formatCostLine, formatMoney, summarizeRecent } from "../src/answer/cost";
import { COST_FILE, readCosts } from "../src/answer/costLog";

const appData = process.env.APPDATA ?? path.join(os.homedir(), ".config");
const file = process.argv[2] ?? path.join(appData, "poe2-companion", COST_FILE);
const records = await readCosts(file);

const money = (n: number | null): string => (n === null ? "unknown" : n < 0.01 ? `$${n.toFixed(4)}` : formatMoney(n));
const k = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)));

if (!records.length) {
  console.log(`No answers recorded in ${file}`);
} else {
  console.log(`${records.length} answers in ${file}\n`);
  console.log("model".padEnd(30), "answers".padStart(8), "avg cost".padStart(10), "total".padStart(9), "avg in".padStart(8), "avg out".padStart(8), "avg cached".padStart(11), "avg time".padStart(9), "lookups".padStart(8));
  for (const m of averagesByModel(records)) {
    const unpriced = m.unpriced ? `  (+${m.unpriced} unpriced)` : "";
    console.log(
      `${m.provider}/${m.model}`.padEnd(30),
      String(m.answers).padStart(8),
      money(m.avgCost).padStart(10),
      money(m.avgCost === null ? null : m.totalCost).padStart(9),
      k(m.avgInput).padStart(8),
      k(m.avgOutput).padStart(8),
      k(m.avgCacheRead).padStart(11),
      `${(m.avgMs / 1000).toFixed(1)} s`.padStart(9),
      m.avgLookups.toFixed(1).padStart(8) + unpriced,
    );
  }
  console.log(`\n${formatCostLine(summarizeRecent(records))}`);
}
