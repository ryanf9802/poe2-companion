import type { ParsedItem } from "../item/types";

/** Bump when the stored shape changes, and add a step to `migrate` in profile.ts. */
export const PROFILE_SCHEMA_VERSION = 3;

/** Equipment slots we track. Weapon sets 1 and 2 are separate. */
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
  "lifeFlask",
  "manaFlask",
  "charm1",
  "charm2",
  "charm3",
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

/** What belongs to one character, kept while the player is on another one. */
export interface ParkedCharacter {
  character: NonNullable<Profile["character"]>;
  build?: string;
  gear: Profile["gear"];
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
  /** The player's other characters, by name, so switching back brings their gear and build back. */
  parked: Record<string, ParkedCharacter>;
  /** Names that aren't the player: seen joining or leaving the area, or marked "not me". */
  others: string[];
  /** A name levelling up that might be the player's new character, and how many times so far. */
  candidate?: { name: string; count: number };
  /** Time of the newest level-up line used, so re-reading the log at startup doesn't replay old ones. */
  logAt?: number;
}

/** What is stored on disk: gear without the parsed item. */
export type StoredGear = Partial<Record<SlotId, Omit<GearEntry, "item">>>;
export interface StoredProfile extends Omit<Profile, "gear" | "parked"> {
  gear: StoredGear;
  parked: Record<string, Omit<ParkedCharacter, "gear"> & { gear: StoredGear }>;
}

export interface LevelEvent {
  type: "level";
  name: string;
  className: string;
  level: number;
  /** Epoch ms from the line's timestamp (local time). */
  at?: number;
}
/** Someone joined or left the player's area. The log never says this about the player. */
export interface PresenceEvent {
  type: "presence";
  name: string;
}
export type LogEvent = LevelEvent | PresenceEvent;
