// Price checks are not threads (decision 0026, amended): the panel shows one in its own view, and the last few are kept here, apart from history,
// so a report can say which one it is about and the "Ask about this" action can start a thread from one. Pure: no Electron, so tests and the report share it.

import type { ComponentData } from "../engine/components";

/** How many are kept. */
export const MAX_PRICE_CHECKS = 20;

export interface PriceCheckRecord {
  id: string;
  /** When the check ended (epoch ms), and when it began: the report cuts the logs between the two. */
  at: number;
  startedAt: number;
  name: string;
  rarity: string;
  /** The item as copied, so a report can reproduce it. */
  itemText?: string;
  /** What the check is called where it is listed: "Price check: [Name]". */
  q: string;
  /** What the panel showed: the bold line, its detail and the card's marker. */
  text: string;
  components?: Record<string, ComponentData>;
  /** What the model is told the result was, when a thread is started from it. */
  context: string;
  /** What the trade lookup said (the outcome as the service gave it), when one ran. */
  outcome?: unknown;
  /** The message shown instead of a result. */
  error?: string;
}

/** The newest first, at most `max`. A check with the same id is replaced. */
export function addPriceCheck(list: readonly PriceCheckRecord[], rec: PriceCheckRecord, max = MAX_PRICE_CHECKS): PriceCheckRecord[] {
  return [rec, ...list.filter((r) => r.id !== rec.id)].sort((a, b) => b.at - a.at).slice(0, max);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Checks from the saved file's contents; anything malformed is dropped, not fatal. */
export function normalizePriceChecks(saved: unknown): PriceCheckRecord[] {
  const list = isObject(saved) && Array.isArray(saved.checks) ? saved.checks : [];
  const out: PriceCheckRecord[] = [];
  for (const r of list) {
    if (!isObject(r) || typeof r.id !== "string" || typeof r.name !== "string" || typeof r.text !== "string") continue;
    const at = typeof r.at === "number" ? r.at : 0;
    out.push({
      id: r.id,
      at,
      startedAt: typeof r.startedAt === "number" ? r.startedAt : at,
      name: r.name.slice(0, 160),
      rarity: typeof r.rarity === "string" ? r.rarity : "",
      ...(typeof r.itemText === "string" && r.itemText ? { itemText: r.itemText.slice(0, 8000) } : {}),
      q: typeof r.q === "string" ? r.q : `Price check: [${r.name}]`,
      text: r.text,
      ...(isObject(r.components) ? { components: r.components as Record<string, ComponentData> } : {}),
      context: typeof r.context === "string" ? r.context.slice(0, 12000) : "",
      ...(r.outcome !== undefined ? { outcome: r.outcome } : {}),
      ...(typeof r.error === "string" && r.error ? { error: r.error.slice(0, 500) } : {}),
    });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, MAX_PRICE_CHECKS);
}
