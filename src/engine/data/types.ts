/** Compact game data built from upstream sources (decision 0003, decision 0008 proposed). */
export interface GameData {
  /** Game version the data was exported from, e.g. "1.0.0.4". */
  gameVersion: string;
  source: string;
  builtAt: string;
  bases: BaseItem[];
  mods: ModDef[];
  /** Names of every support gem, tiers included. Absent in files built before 2026-12-15. */
  supports?: string[];
  /** Implicit mod texts referenced by bases, by mod id. */
  implicits: Record<string, string>;
}

export interface BaseItem {
  name: string;
  itemClass: string;
  tags: string[];
  dropLevel: number;
  requirements: { level: number; str: number; dex: number; int: number };
  /** Weapon and armour base stats, when the base has them. */
  props: BaseProps;
  implicits: string[];
}

export interface BaseProps {
  physMin?: number;
  physMax?: number;
  /** Milliseconds per attack. */
  attackTime?: number;
  /** Critical hit chance in hundredths of a percent (750 = 7.5%). */
  crit?: number;
  armour?: number;
  evasion?: number;
  energyShield?: number;
  block?: number;
}

export interface ModStat {
  id: string;
  min: number;
  max: number;
}

export interface ModDef {
  id: string;
  /** Affix name shown in advanced copies, e.g. "Wicked". */
  name: string;
  generation: "prefix" | "suffix";
  domain: "item" | "desecrated";
  /** Mods of the same type and generation form one tier ladder. */
  type: string;
  groups: string[];
  requiredLevel: number;
  /** Ordered [tag, weight]. The first tag the item has decides the weight. */
  weights: Array<[string, number]>;
  stats: ModStat[];
  /** Display text with ranges, e.g. "(65-84)% increased Physical Damage". Lines joined by "\n". */
  text: string;
}
