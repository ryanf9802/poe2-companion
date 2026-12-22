import type { ModelInfo, Usage } from "./types";

/**
 * Estimated US dollars for one set of tokens, or null when a token price needed for it isn't known. Searches are priced only when
 * their price is known; without one the figure covers tokens alone, and `searchesUnpriced` says so (never a made-up price).
 */
export function costOf(usage: Usage, model: Pick<ModelInfo, "inputPerM" | "outputPerM" | "cacheReadPerM" | "cacheWritePerM" | "searchPerK">): number | null {
  const parts: Array<[number, number | null]> = [
    [usage.input, model.inputPerM],
    [usage.output, model.outputPerM],
    [usage.cacheRead, model.cacheReadPerM],
    [usage.cacheWrite, model.cacheWritePerM],
  ];
  let total = 0;
  for (const [tokens, price] of parts) {
    if (tokens <= 0) continue;
    if (price === null) return null;
    total += (tokens * price) / 1_000_000;
  }
  if (usage.searches > 0 && model.searchPerK !== null) total += (usage.searches * model.searchPerK) / 1000;
  return total;
}

/** True when the usage includes searches whose price isn't known, so the cost leaves them out. */
export const searchesUnpriced = (usage: Usage, model: Pick<ModelInfo, "searchPerK">): boolean => usage.searches > 0 && model.searchPerK === null;

/** One line of the cost file per answer. It never holds the question or the answer. */
export interface CostRecord {
  /** ISO time the answer finished. */
  t: string;
  provider: string;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  searches: number;
  /** Wiki and exchange lookups the model made. */
  lookups: number;
  /** Model calls. */
  rounds: number;
  ms: number;
  /** An item was in the question's context. */
  item: boolean;
  /** Dollars, or null when the price is unknown. */
  cost: number | null;
  /** The answer failed after these tokens were spent. */
  failed?: boolean;
  /** Model calls that stalled and were asked again (the aborted tries' tokens aren't known and aren't in the numbers above). */
  stalls?: number;
  /** The cost leaves out the searches: their price isn't confirmed. */
  searchesUnpriced?: boolean;
}

export function makeRecord(o: { model: ModelInfo; usage: Usage; lookups: number; rounds: number; ms: number; item: boolean; failed?: boolean; stalls?: number; now?: Date }): CostRecord {
  return {
    t: (o.now ?? new Date()).toISOString(),
    provider: o.model.provider,
    model: o.model.id,
    input: o.usage.input,
    output: o.usage.output,
    cacheRead: o.usage.cacheRead,
    cacheWrite: o.usage.cacheWrite,
    searches: o.usage.searches,
    lookups: o.lookups,
    rounds: o.rounds,
    ms: Math.round(o.ms),
    item: o.item,
    cost: costOf(o.usage, o.model),
    ...(o.failed ? { failed: true } : {}),
    ...(o.stalls ? { stalls: o.stalls } : {}),
    ...(searchesUnpriced(o.usage, o.model) ? { searchesUnpriced: true } : {}),
  };
}

export interface CostTotal {
  answers: number;
  /** Sum of the answers whose cost is known. */
  cost: number;
  /** Answers with an unknown cost, not in `cost`. */
  unpriced: number;
  /** Some answers in it used web searches that have no confirmed price, so `cost` leaves those out. */
  searchesUnpriced: boolean;
}

function total(records: CostRecord[]): CostTotal {
  let cost = 0;
  let unpriced = 0;
  for (const r of records) {
    if (r.cost === null) unpriced++;
    else cost += r.cost;
  }
  return { answers: records.length, cost, unpriced, searchesUnpriced: records.some((r) => r.searchesUnpriced) };
}

const startOfLocalDay = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Today (local calendar day) and the last 30 days. */
export function summarizeRecent(records: CostRecord[], now: Date = new Date()): { today: CostTotal; last30: CostTotal } {
  const dayStart = startOfLocalDay(now);
  const from30 = now.getTime() - 30 * 86_400_000;
  const time = (r: CostRecord): number => Date.parse(r.t);
  return {
    today: total(records.filter((r) => time(r) >= dayStart)),
    last30: total(records.filter((r) => time(r) >= from30 && time(r) <= now.getTime())),
  };
}

export const formatMoney = (n: number): string => (n >= 10 ? `$${n.toFixed(2)}` : n >= 0.01 ? `$${n.toFixed(2)}` : n === 0 ? "$0.00" : "<$0.01");

function formatTotal(t: CostTotal): string {
  if (!t.answers) return "$0.00";
  if (t.unpriced === t.answers) return "cost unknown";
  return `${formatMoney(t.cost)}${t.unpriced ? ` + ${t.unpriced} unpriced` : ""}`;
}

/** The quiet line in Settings. */
export function formatCostLine(s: ReturnType<typeof summarizeRecent>): string {
  return `Spent today ${formatTotal(s.today)} · last 30 days ${formatTotal(s.last30)}${s.last30.searchesUnpriced ? " (web searches not included)" : ""}`;
}

export interface ModelAverages {
  provider: string;
  model: string;
  answers: number;
  /** Mean over the answers with a known cost; null when none. */
  avgCost: number | null;
  totalCost: number;
  unpriced: number;
  avgInput: number;
  avgOutput: number;
  avgCacheRead: number;
  avgMs: number;
  avgLookups: number;
}

/** Averages by provider and model, most-used first. */
export function averagesByModel(records: CostRecord[]): ModelAverages[] {
  const groups = new Map<string, CostRecord[]>();
  for (const r of records) {
    const key = `${r.provider}\u0000${r.model}`;
    const list = groups.get(key);
    if (list) list.push(r);
    else groups.set(key, [r]);
  }
  const mean = (list: CostRecord[], pick: (r: CostRecord) => number): number => list.reduce((s, r) => s + pick(r), 0) / list.length;
  return [...groups.values()]
    .map((list): ModelAverages => {
      const priced = list.filter((r) => r.cost !== null);
      return {
        provider: list[0]!.provider,
        model: list[0]!.model,
        answers: list.length,
        avgCost: priced.length ? priced.reduce((s, r) => s + r.cost!, 0) / priced.length : null,
        totalCost: priced.reduce((s, r) => s + r.cost!, 0),
        unpriced: list.length - priced.length,
        avgInput: mean(list, (r) => r.input),
        avgOutput: mean(list, (r) => r.output),
        avgCacheRead: mean(list, (r) => r.cacheRead),
        avgMs: mean(list, (r) => r.ms),
        avgLookups: mean(list, (r) => r.lookups),
      };
    })
    .sort((a, b) => b.answers - a.answers);
}
