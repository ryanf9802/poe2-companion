export type GemKind = "skill" | "support" | "unknown";

export interface GemRequirements {
  level?: number;
  str?: number;
  dex?: number;
  int?: number;
}

/** A copied skill or support gem. Every field but `raw`, `name` and `kind` may be missing: gems are read leniently. */
export interface ParsedGem {
  raw: string;
  itemClass: string;
  /** Tiered supports keep their tier: "Efficiency II". */
  name: string;
  kind: GemKind;
  tags: string[];
  /** The level shown, bonuses included. */
  level?: number;
  /** Levels from the gem itself (the level shown when the copy doesn't split it). */
  gemLevel?: number;
  /** Levels from global modifiers and other sources. */
  bonusLevels: number;
  quality?: number;
  /** e.g. "38 Mana". Skills use either this or `reservation`. */
  cost?: string;
  /** e.g. "30 Spirit". */
  reservation?: string;
  requirements: GemRequirements;
  /** Weapon types the skill needs, e.g. ["One Hand Sword", "Two Hand Sword"] or ["Any Martial Weapon"]. */
  weapons: string[];
  /** Support sockets the skill has (0 when the copy shows none). */
  supportSockets: number;
  /** The first paragraph of the game's description. */
  description?: string;
  /** The remaining descriptive sections, as lines. Long; kept out of the profile summary. */
  details: string[];
  /** Other "Key: value" lines, e.g. "Attack Damage": "140%". */
  properties: Record<string, string>;
  /** What could not be read, so the format can be fixed from a real sample. Empty for a clean read. */
  problems: string[];
  /** Why it is a skill or a support, for the log. */
  signals: string[];
}
