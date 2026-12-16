import { templateOf, textSlots, weightFor, type GameDataIndex } from "../data/gamedata";
import type { BaseItem, ModDef } from "../data/types";

// The stats that can roll on one item category, built from the mod data only (decision 0025).
// A tier is a mod that rolls on the base's tags (weight above 0, the first matching tag deciding) and has a single number.

export interface CatalogTier {
  mod: ModDef;
  min: number;
  max: number;
  /** T1 is the best roll on this base, counted over every level. */
  tier: number;
  /** The mod level the player's level can meet. */
  wearable: boolean;
}

export interface StatEntry {
  /** What to type in the Market: "+# to maximum Life". */
  text: string;
  /** Lowercased with # for numbers: how lines of items are matched. */
  key: string;
  /** The ladder this stat is bought from, best first. */
  tiers: CatalogTier[];
  /** Only hybrid mods roll this line. */
  hybridOnly: boolean;
}

export interface Catalog {
  entries: StatEntry[];
  /** Entries a character of this level can't roll yet. */
  tooHigh: StatEntry[];
  /** Lines with two numbers ("Adds # to # Lightning Damage") that roll here too. They have no single minimum, so they can't be a row. */
  twoNumbers: string[];
}

/** The mod text with its number or range replaced by #, in the case the game writes it. */
export function displayText(line: string): string {
  return line
    .replace(/\(\s*-?\d+(?:\.\d+)?\s*[-–]\s*-?\d+(?:\.\d+)?\s*\)/g, "#")
    .replace(/\d+(?:\.\d+)?/g, "#")
    .replace(/\s+/g, " ")
    .trim();
}

/** Sets of tags a base of this category can have, optionally only the ones the character can wear. */
export function tagSets(bases: BaseItem[]): Array<Set<string>> {
  const seen = new Map<string, Set<string>>();
  for (const b of bases) seen.set([...b.tags].sort().join(","), new Set(b.tags));
  return [...seen.values()];
}

export function buildCatalog(index: GameDataIndex, bases: BaseItem[], level: number | undefined): Catalog {
  const sets = tagSets(bases);
  const byKey = new Map<string, { text: string; lines: Array<{ mod: ModDef; min: number; max: number; hybrid: boolean }> }>();
  const two = new Set<string>();
  for (const mod of index.data.mods) {
    if (mod.domain !== "item") continue;
    if (!sets.some((tags) => weightFor(mod, tags) > 0)) continue;
    const lines = mod.text.split("\n").map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      const slots = textSlots(line);
      if (slots.length > 1 && (level === undefined || mod.requiredLevel <= level)) two.add(displayText(line));
      if (slots.length !== 1) continue;
      const key = templateOf(line);
      const entry = byKey.get(key) ?? { text: displayText(line), lines: [] };
      entry.lines.push({ mod, min: slots[0]![0], max: slots[0]![1], hybrid: lines.length > 1 });
      byKey.set(key, entry);
    }
  }
  const entries: StatEntry[] = [];
  const tooHigh: StatEntry[] = [];
  for (const [key, e] of byKey) {
    const plain = e.lines.filter((l) => !l.hybrid);
    const pool = plain.length ? plain : e.lines;
    // One ladder per kind of modifier: the one with the most tiers is the stat's own.
    const groups = new Map<string, typeof pool>();
    for (const l of pool) groups.set(`${l.mod.type}/${l.mod.generation}`, [...(groups.get(`${l.mod.type}/${l.mod.generation}`) ?? []), l]);
    const best = [...groups.values()].sort((a, b) => b.length - a.length)[0]!;
    const sorted = [...best].sort((a, b) => b.max - a.max || b.min - a.min);
    const tiers = sorted.map((l, i): CatalogTier => ({ mod: l.mod, min: l.min, max: l.max, tier: i + 1, wearable: level === undefined || l.mod.requiredLevel <= level }));
    const entry: StatEntry = { text: e.text, key, tiers, hybridOnly: !plain.length };
    (tiers.some((t) => t.wearable) ? entries : tooHigh).push(entry);
  }
  const byText = (a: StatEntry, b: StatEntry): number => a.text.localeCompare(b.text);
  return { entries: entries.sort(byText), tooHigh: tooHigh.sort(byText), twoNumbers: [...two].sort() };
}

// ---------- matching what the model names ----------

const WORDS: Record<string, string> = { res: "resistance", resist: "resistance", resists: "resistances", hp: "life", ms: "movement", es: "energy", ar: "armour", ev: "evasion" };

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[#%+()]/g, " ")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => WORDS[w] ?? w);
}

export type Resolved = { entry: StatEntry } | { candidates: StatEntry[] };

/** Does this line have every word of the name? */
export function namesLine(name: string, line: string): boolean {
  const wanted = tokens(name);
  const have = tokens(line);
  return wanted.length > 0 && wanted.every((w) => have.some((h) => h === w || (w.length >= 3 && h.startsWith(w))));
}

/** The entry a stat name points at, or the entries that fit equally well. Every word of the name must be in the stat's text (a word may be the start of one). */
export function resolveStat(name: string, entries: StatEntry[]): Resolved {
  const wanted = tokens(name);
  if (!wanted.length) return { candidates: [] };
  const exact = entries.find((e) => templateOf(e.text) === templateOf(name) || e.key === templateOf(name));
  if (exact) return { entry: exact };
  const scored: Array<{ e: StatEntry; extra: number }> = [];
  for (const e of entries) {
    const have = tokens(e.text);
    if (!wanted.every((w) => have.some((h) => h === w || (w.length >= 3 && h.startsWith(w))))) continue;
    scored.push({ e, extra: have.length - wanted.length });
  }
  if (!scored.length) return { candidates: [] };
  scored.sort((a, b) => a.extra - b.extra);
  const top = scored.filter((s) => s.extra === scored[0]!.extra);
  return top.length === 1 ? { entry: top[0]!.e } : { candidates: scored.slice(0, 6).map((s) => s.e) };
}
