import type { BaseItem, GameData, ModDef } from "./types";

/** Text with every number and range replaced by "#", lowercased, for matching item lines to mods. */
export function templateOf(text: string): string {
  return text
    .replace(/\(\s*-?\d+(?:\.\d+)?\s*[-–]\s*-?\d+(?:\.\d+)?\s*\)/g, "#")
    .replace(/\d+(?:\.\d+)?/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** For each "#" in a mod text, the [min, max] it shows. */
export function textSlots(text: string): Array<[number, number]> {
  const slots: Array<[number, number]> = [];
  const re = /\(\s*(-?\d+(?:\.\d+)?)\s*[-–]\s*(-?\d+(?:\.\d+)?)\s*\)|(\d+(?:\.\d+)?)/g;
  for (const m of text.matchAll(re)) {
    if (m[1] !== undefined) slots.push([Number(m[1]), Number(m[2])]);
    else slots.push([Number(m[3]), Number(m[3])]);
  }
  return slots;
}

/** Weight of a mod on an item with these tags: the first listed tag the item has decides it. */
export function weightFor(mod: ModDef, tags: Set<string>): number {
  for (const [tag, weight] of mod.weights) {
    if (tags.has(tag)) return weight;
  }
  return 0;
}

export class GameDataIndex {
  readonly data: GameData;
  private readonly basesByName = new Map<string, BaseItem>();
  private readonly baseNamesLongestFirst: string[];
  private readonly eligibleCache = new Map<string, ModDef[]>();
  private readonly modsById = new Map<string, ModDef>();

  constructor(data: GameData) {
    this.data = data;
    for (const m of data.mods) this.modsById.set(m.id, m);
    for (const b of data.bases) this.basesByName.set(b.name.toLowerCase(), b);
    this.baseNamesLongestFirst = [...this.basesByName.keys()].sort((a, b) => b.length - a.length);
  }

  /** Find the base from the copied base line. Magic items include affix words around the base name. */
  findBase(baseLine: string): BaseItem | undefined {
    const line = baseLine.toLowerCase().replace(/^superior /, "").trim();
    const exact = this.basesByName.get(line);
    if (exact) return exact;
    for (const name of this.baseNamesLongestFirst) {
      if (containsWord(line, name)) return this.basesByName.get(name);
    }
    return undefined;
  }

  mod(id: string): ModDef | undefined {
    return this.modsById.get(id);
  }

  /** Mods that can roll on this base (any item level). */
  eligibleMods(base: BaseItem): ModDef[] {
    const cached = this.eligibleCache.get(base.name);
    if (cached) return cached;
    const tags = new Set(base.tags);
    const mods = this.data.mods.filter((m) => weightFor(m, tags) > 0);
    this.eligibleCache.set(base.name, mods);
    return mods;
  }
}

function containsWord(haystack: string, needle: string): boolean {
  const i = haystack.indexOf(needle);
  if (i < 0) return false;
  const before = i === 0 || haystack[i - 1] === " ";
  const end = i + needle.length;
  const after = end === haystack.length || haystack[end] === " ";
  return before && after;
}
