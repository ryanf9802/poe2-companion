import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { CostRecord } from "./cost";

// The cost file: one JSON line per answer, on this PC only. See cost.ts for what a line holds.

export const COST_FILE = "costs.jsonl";

export async function appendCost(file: string, record: CostRecord): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await appendFile(file, `${JSON.stringify(record)}\n`);
}

/** Every record in the file. Lines that don't parse are skipped, so one bad write never hides the rest. */
export async function readCosts(file: string): Promise<CostRecord[]> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return [];
  }
  const out: CostRecord[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as CostRecord;
      if (typeof r.t === "string" && typeof r.model === "string") out.push(r);
    } catch {
      /* skip */
    }
  }
  return out;
}
