import type { ParsedItem } from "./types";

// A magic item's copy has one name line: its prefix name, its base type and its suffix name run together
// ("Undiluted Ultimate Life Flask of the Apprentice"). The trade site searches by base type, so it has to be taken out.

export interface MagicName {
  prefix?: string;
  base: string;
  suffix?: string;
  /** False when the base type could only be guessed: the whole name minus a recognised suffix. */
  sure: boolean;
}

/**
 * Bases the game data doesn't have (flasks, charms, jewels) follow the game's own naming: a size word then "Life Flask" or
 * "Mana Flask", a kind word then "Charm", a (Time-Lost) gem colour for a jewel. These are the words of the names, not game numbers.
 */
const SHAPES: RegExp[] = [/(\S+ (?:Life|Mana|Hybrid) Flask)$/i, /(\S+ Charm)$/i, /((?:Time-Lost )?(?:Ruby|Emerald|Sapphire|Diamond))$/i];

/**
 * Separate the base type from the affix names. `knownBase` is the base the game data found, when it has one.
 * The advanced copy names each affix ("Undiluted", "of the Apprentice"), which is exact; without it the suffix is what follows
 * the first " of ", and the prefix is what comes before a base shape the names above describe.
 */
export function splitMagicName(item: Pick<ParsedItem, "baseType" | "mods">, knownBase?: string): MagicName {
  const full = item.baseType.trim();
  const named = (kind: "prefix" | "suffix"): string | undefined => item.mods.find((m) => m.affix === kind && m.affixName && full.toLowerCase().includes(m.affixName.toLowerCase()))?.affixName;
  const prefixName = named("prefix");
  const suffixName = named("suffix");
  if (knownBase) {
    const at = full.toLowerCase().indexOf(knownBase.toLowerCase());
    if (at >= 0) {
      const prefix = full.slice(0, at).trim();
      const suffix = full.slice(at + knownBase.length).trim();
      return { ...(prefix ? { prefix } : {}), base: full.slice(at, at + knownBase.length), ...(suffix ? { suffix } : {}), sure: true };
    }
  }
  let rest = full;
  let suffix = suffixName;
  if (suffix) rest = rest.slice(0, rest.toLowerCase().lastIndexOf(suffix.toLowerCase())).trim();
  else {
    const m = /\s(of\s.+)$/i.exec(rest);
    if (m && m.index > 0) {
      suffix = m[1];
      rest = rest.slice(0, m.index).trim();
    }
  }
  for (const shape of SHAPES) {
    const m = shape.exec(rest);
    if (m) {
      const base = m[1]!;
      const prefix = rest.slice(0, rest.length - base.length).trim();
      return { ...(prefix ? { prefix } : {}), base, ...(suffix ? { suffix } : {}), sure: true };
    }
  }
  if (prefixName && rest.toLowerCase().startsWith(prefixName.toLowerCase()) && rest.length > prefixName.length) {
    return { prefix: prefixName, base: rest.slice(prefixName.length).trim(), ...(suffix ? { suffix } : {}), sure: true };
  }
  return { base: rest, ...(suffix ? { suffix } : {}), sure: false };
}
