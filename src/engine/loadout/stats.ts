import type { ParsedItem, ParsedMod } from "../item/types";

// Adding up what a set of items gives, piece by piece. Lines are read as the game words them; each total keeps every piece's share.

export type StatKey = "fire" | "cold" | "lightning" | "chaos" | "lifeFlat" | "lifePct" | "strength" | "dexterity" | "intelligence" | "armour" | "evasion" | "energyShield" | "movement" | "spirit";

export const STAT_KEYS: StatKey[] = ["fire", "cold", "lightning", "chaos", "lifeFlat", "lifePct", "strength", "dexterity", "intelligence", "armour", "evasion", "energyShield", "movement", "spirit"];

/** The first number of a line, with its sign ("-10% to all Elemental Resistances" is -10). */
export function signedNumber(line: string): number | undefined {
  const m = /(?:^|[^\d.])([+-]?\d+(?:\.\d+)?)/.exec(line);
  return m ? Number(m[1]) : undefined;
}

export type Gain = Partial<Record<StatKey, number>>;

const ELEMENTS = ["fire", "cold", "lightning"] as const;

/** What one line gives, or {} for a line that gives none of the summed stats. */
export function gainOf(line: string): Gain {
  const text = line.replace(/\s+/g, " ").trim();
  const v = signedNumber(text);
  if (v === undefined) return {};
  const t = text.toLowerCase();
  const g: Gain = {};
  if (/to all elemental resistances$/.test(t)) for (const e of ELEMENTS) g[e] = v;
  else if (/to (fire|cold|lightning|chaos) resistance$/.test(t)) g[/to (fire|cold|lightning|chaos) resistance$/.exec(t)![1] as "fire"] = v;
  else {
    const pair = /to (fire|cold|lightning) and (fire|cold|lightning) resistances?$/.exec(t);
    if (pair) g[pair[1] as "fire"] = g[pair[2] as "fire"] = v;
  }
  if (/^\+?[\d.]+ to maximum life$/.test(t)) g.lifeFlat = v;
  else if (/^[\d.]+% increased maximum life$/.test(t)) g.lifePct = v;
  if (/^\+?[\d.]+ to strength$/.test(t)) g.strength = v;
  else if (/^\+?[\d.]+ to dexterity$/.test(t)) g.dexterity = v;
  else if (/^\+?[\d.]+ to intelligence$/.test(t)) g.intelligence = v;
  else if (/^\+?[\d.]+ to all attributes$/.test(t)) g.strength = g.dexterity = g.intelligence = v;
  else {
    const two = /^\+?[\d.]+ to (strength|dexterity|intelligence) and (strength|dexterity|intelligence)$/.exec(t);
    if (two) g[two[1] as "strength"] = g[two[2] as "strength"] = v;
  }
  if (/^[\d.]+% increased movement speed$/.test(t)) g.movement = v;
  if (/^\+?[\d.]+ to spirit$/.test(t)) g.spirit = v;
  return g;
}

const lines = (m: ParsedMod): string[] => [m.text, ...(m.extraLines ?? [])];

/** Mods that are lines of the item's own modifiers (not the copy's labels such as "Fractured Item"). */
function realMods(item: ParsedItem): ParsedMod[] {
  return item.mods.filter((m) => !m.unrevealed && !m.property && !/^(Fractured|Corrupted|Mirrored|Unidentified|Split)\b/i.test(m.text) && signedNumber(m.text) !== undefined);
}

/** Armour, evasion and energy shield on the item itself, as the copy shows them (local modifiers are already in those numbers). */
export function defencesOf(item: ParsedItem): Gain {
  const p = (name: RegExp): number => {
    const key = Object.keys(item.properties).find((k) => name.test(k));
    const n = key ? Number(item.properties[key]!.replace(/[^\d.]/g, "")) : 0;
    return Number.isFinite(n) ? n : 0;
  };
  const g: Gain = {};
  const armour = p(/^Armour$/i);
  const evasion = p(/^Evasion/i);
  const es = p(/^Energy Shield$/i);
  if (armour) g.armour = armour;
  if (evasion) g.evasion = evasion;
  if (es) g.energyShield = es;
  return g;
}

/** Global flat defences on jewellery and belts (their modifiers aren't local to a defence property). */
function jewelleryDefences(m: ParsedMod): Gain {
  const t = m.text.toLowerCase();
  const v = signedNumber(m.text);
  if (v === undefined) return {};
  if (/^\+?[\d.]+ to armour$/.test(t)) return { armour: v };
  if (/^\+?[\d.]+ to evasion rating$/.test(t)) return { evasion: v };
  if (/^\+?[\d.]+ to maximum energy shield$/.test(t)) return { energyShield: v };
  return {};
}

/** Everything an item gives to the character's sums. `jewellery` is true for rings, amulets and belts. */
export function sumItem(item: ParsedItem, jewellery: boolean): Gain {
  const total: Gain = {};
  const add = (g: Gain): void => {
    for (const k of STAT_KEYS) if (g[k] !== undefined) total[k] = (total[k] ?? 0) + g[k]!;
  };
  for (const m of realMods(item)) {
    for (const l of lines(m)) add(gainOf(l));
    if (jewellery) add(jewelleryDefences(m));
  }
  if (!jewellery) add(defencesOf(item));
  return total;
}
