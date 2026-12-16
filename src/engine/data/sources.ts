import type { GameData } from "./types";

// What the item data says about where a thing comes from today (decision 0022): the weapon bases whose implicit modifier mentions a word
// ("Bleed"), and how many random modifiers give a chance of it. The game tables don't hold item data, so the loader derives this from
// data/game-data.json and hands it to the tables, whose lookup of an ailment says where it can still come from.

export interface ImplicitSource {
  /** The implicit's text, e.g. "(15-25)% chance to inflict Bleeding on Hit". */
  text: string;
  /** Item classes of the bases that have it. */
  classes: string[];
  bases: string[];
}

export interface TableExtras {
  implicits: ImplicitSource[];
  /** How many random modifiers (prefixes, suffixes, desecrated) have a stat that is a chance to inflict Bleeding. */
  bleedChanceMods: number;
}

export function extrasFromGameData(data: GameData): TableExtras {
  const byText = new Map<string, { classes: Set<string>; bases: string[] }>();
  for (const base of data.bases) {
    for (const id of base.implicits ?? []) {
      const text = data.implicits[id];
      if (!text || !/bleed/i.test(text)) continue;
      const entry = byText.get(text) ?? { classes: new Set<string>(), bases: [] };
      entry.classes.add(base.itemClass);
      entry.bases.push(base.name);
      byText.set(text, entry);
    }
  }
  const bleedChanceMods = data.mods.filter((m) => m.stats.some((s) => /bleed/i.test(s.id) && /chance/i.test(s.id))).length;
  return { implicits: [...byText].map(([text, e]) => ({ text, classes: [...e.classes], bases: e.bases })), bleedChanceMods };
}
