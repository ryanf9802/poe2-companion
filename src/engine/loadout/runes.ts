import { templateOf } from "../data/gamedata";
import type { ParsedItem } from "../item/types";
import type { Slot } from "./slots";

// Runes in a set of items (#106): how many are socketed (equal lines merge into one: two Lesser Iron Runes read "28% increased Physical
// Damage"), what could be socketed instead, and which are low enough to upgrade. All from the augments table, never from numbers kept here.

export type RuneCategory = "Armour" | "Martial Weapon" | "Wand or Staff";

export interface RuneEffect {
  rune: string;
  /** Level the rune needs; 0 for the Lesser ones, which need none. */
  level: number;
  /** The effect on this kind of item, as the game words it. */
  text: string;
  template: string;
  /** The number of an effect with one number; undefined for "Adds 4 to 6 Fire Damage". */
  value?: number;
  /**
   * A Perfect rune is only made by using a Masterwork Rune on a Greater rune that is already socketed (the wiki's Rune page): it is never
   * something to buy and swap in, so it is left out of every suggestion.
   */
  perfect: boolean;
}

export type RuneTable = Record<RuneCategory, RuneEffect[]>;

interface AugmentRow {
  name: string;
  type: string;
  requiredLevel: number | null;
  effects: string | null;
}

/** The runes of the augments table that act on armour, martial weapons or wands and staves, with their effect on each. */
export function runeTableFrom(rows: readonly AugmentRow[]): RuneTable {
  const table: RuneTable = { Armour: [], "Martial Weapon": [], "Wand or Staff": [] };
  for (const r of rows) {
    if (r.type !== "Rune" || !r.effects) continue;
    for (const part of r.effects.split(" | ")) {
      const m = /^(Armour|Martial Weapon|Wand or Staff): (.*?)(?: \(bonded:.*\))?$/.exec(part);
      if (!m) continue;
      const text = m[2]!;
      const numbers = text.match(/\d+(?:\.\d+)?/g) ?? [];
      table[m[1] as RuneCategory].push({ rune: r.name, level: r.requiredLevel ?? 0, text, template: templateOf(text), perfect: /^Perfect /.test(r.name), ...(numbers.length === 1 ? { value: Number(numbers[0]) } : {}) });
    }
  }
  return table;
}

/** Which table of rune effects a worn piece takes, or undefined for pieces runes aren't suggested for (sceptres, shields). */
export function categoryOf(slot: Slot, item: ParsedItem): RuneCategory | undefined {
  if (slot === "helmet" || slot === "bodyArmour" || slot === "gloves" || slot === "boots") return "Armour";
  if (slot !== "weapon") return undefined;
  const c = item.itemClass;
  if (/^(Wands?|Staves|Staffs?)$/i.test(c)) return "Wand or Staff";
  if (/sceptre/i.test(c)) return undefined;
  return "Martial Weapon";
}

export interface Fill {
  /** Runes the lines add up to, when every line could be explained. */
  filled?: number;
  /** Each line with the runes it is made of, for the lines that could be explained one way only. */
  lines: Array<{ line: string; count?: number; rune?: string; each?: number; template: string }>;
}

const sumsTo = (values: number[], target: number, count: number): boolean => {
  if (count === 0) return target === 0;
  return values.some((v) => v <= target && sumsTo(values, target - v, count - 1));
};

/**
 * How many runes the rune lines of a piece are made of. Equal lines merge ("+28% to ..." from two 14% runes), so a line's value is
 * a sum of the values runes of that kind give. A count is only given when it is the same for every way the sum can be made.
 */
export function fillOf(item: ParsedItem, category: RuneCategory, table: RuneTable, sockets: number): Fill {
  const lines: Fill["lines"] = [];
  let filled = 0;
  let certain = true;
  for (const m of item.mods.filter((x) => x.kind === "rune")) {
    for (const line of [m.text, ...(m.extraLines ?? [])]) {
      const template = templateOf(line);
      const value = Number(/[\d.]+/.exec(line)?.[0]);
      const family = table[category].filter((e) => e.template === template && e.value !== undefined);
      const values = [...new Set(family.map((e) => e.value!))];
      const counts = [1, 2, 3, 4, 5, 6].slice(0, Math.max(1, sockets || 6)).filter((k) => sumsTo(values, value, k));
      if (!family.length || !counts.length || counts.length > 1) {
        certain = false;
        lines.push({ line, template });
        continue;
      }
      const count = counts[0]!;
      filled += count;
      const each = count === 1 ? value : value / count;
      const single = values.length && sumsTo([each], value, count) && values.includes(each) ? family.find((e) => e.value === each) : undefined;
      lines.push({ line, count, template, ...(single ? { rune: single.rune, each } : {}) });
    }
  }
  return { lines, ...(certain ? { filled } : {}) };
}

/** A rune of the same kind as a socketed one that is better and that the character can use: the best the level allows. */
export function upgradeFor(line: { template: string; each?: number }, category: RuneCategory, table: RuneTable, level: number | undefined): RuneEffect | undefined {
  if (line.each === undefined) return undefined;
  const better = table[category].filter((e) => !e.perfect && e.template === line.template && e.value !== undefined && e.value > line.each! && (level === undefined || e.level <= level));
  return better.sort((a, b) => b.value! - a.value!)[0];
}

const element = /to (Fire|Cold|Lightning) Resistance$/i;

/**
 * The rune to suggest for an empty or new socket: on armour the best single-element resistance rune for the element furthest short;
 * on a martial weapon or a wand or staff the best rune whose effect matches the build's damage. `short` lists elements, worst first.
 */
export function runeFor(category: RuneCategory, table: RuneTable, level: number | undefined, o: { short: string[]; damage: string[] }): RuneEffect | undefined {
  const usable = table[category].filter((e) => !e.perfect && (level === undefined || e.level <= level));
  const best = (list: RuneEffect[]): RuneEffect | undefined => list.sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || b.level - a.level)[0];
  if (category === "Armour") {
    for (const e of o.short) {
      const found = best(usable.filter((r) => element.test(r.text) && new RegExp(`to ${e} Resistance$`, "i").test(r.text) && !/^(Legacy|Rune of the Prism)/.test(r.rune)));
      if (found) return found;
    }
    return undefined;
  }
  const want = o.damage.map((d) => new RegExp(d === "physical" ? "Physical Damage" : d === "spell" ? "Spell Damage" : `${d}`, "i"));
  for (const re of want) {
    const found = best(usable.filter((r) => re.test(r.text) && !/against|Withered|with this|Legacy|Warding|Lady|Thane|Thrud/.test(r.text + r.rune)));
    if (found) return found;
  }
  return undefined;
}
