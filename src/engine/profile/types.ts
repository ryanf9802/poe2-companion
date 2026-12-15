import type { ParsedItem } from "../item/types";

/** Bump when the stored shape changes, and add a step to `migrate` in profile.ts. */
export const PROFILE_SCHEMA_VERSION = 2;

/** Equipment slots we track. Weapon sets 1 and 2 are separate; rings are two slots. */
export const SLOTS = [
  "weapon1",
  "offhand1",
  "weapon2",
  "offhand2",
  "helmet",
  "bodyArmour",
  "gloves",
  "boots",
  "amulet",
  "ring1",
  "ring2",
  "belt",
] as const;
export type SlotId = (typeof SLOTS)[number];

export interface GearEntry {
  /** The text the player copied in game. The source of truth: `item` is re-parsed from it on load. */
  raw: string;
  item: ParsedItem;
  /** Epoch ms when the player said "I'm wearing this". */
  syncedAt: number;
  /** Character level at that moment, when known. Used for the staleness check. */
  syncedLevel?: number;
}

export interface Profile {
  schemaVersion: typeof PROFILE_SCHEMA_VERSION;
  /** One line the player wrote about their build, e.g. "Armour/evasion Duelist, physical melee". Sent to the AI first. */
  build?: string;
  /** Absent until the game log shows a level-up line. Gear and the build can be recorded before that. */
  character?: {
    name: string;
    /** Class or ascendancy exactly as the game log prints it, e.g. "Mercenary" or "Witchhunter". */
    className: string;
    /** Set only when known (log lines don't separate it from the class). */
    ascendancy?: string;
    level: number;
    /** Epoch ms of the log line that last set the level, when known. */
    levelAt?: number;
  };
  /** Free-form build tags, e.g. "physical", "bleed", "melee". Empty until the player or an import sets them. */
  damageTags: string[];
  /** e.g. "armour", "evasion", "energy shield". Derived from gear unless set explicitly. */
  defenceTags: string[];
  /** Main skill and supports, as plain names. */
  skills: string[];
  gear: Partial<Record<SlotId, GearEntry>>;
}

/** What is stored on disk: gear without the parsed item. */
export interface StoredProfile extends Omit<Profile, "gear"> {
  gear: Partial<Record<SlotId, Omit<GearEntry, "item">>>;
}

export interface LevelEvent {
  type: "level";
  name: string;
  className: string;
  level: number;
  /** Epoch ms from the line's timestamp (local time). */
  at?: number;
}
export type LogEvent = LevelEvent;
