import type { ParsedGem } from "../gem/types";
import type { ParsedItem } from "../item/types";

/** Bump when the stored shape changes, and add a step to `migrate` in profile.ts. */
export const PROFILE_SCHEMA_VERSION = 4;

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

/** A skill gem the player copied. Like gear, the raw text is the source of truth and `gem` is re-parsed from it on load. */
export interface GemEntry {
  raw: string;
  gem: ParsedGem;
  /** Epoch ms when the player saved it. */
  syncedAt: number;
  /** Character level at that moment, when known. */
  syncedLevel?: number;
}

/** A support in a skill. Supports in sockets can't be copied, so most are saved by name (read off the screen or picked). */
export interface SupportEntry {
  /** The support's name with its tier: "Efficiency II". */
  name: string;
  /** The copy, when the support was copied (a loose one from the inventory). */
  raw?: string;
  gem?: ParsedGem;
  syncedAt: number;
  syncedLevel?: number;
}

/** One skill with the supports in its sockets, in the order the player saved them. */
export interface SkillEntry {
  gem: GemEntry;
  supports: SupportEntry[];
}

/** What belongs to one character, kept while the player is on another one. */
export interface ParkedCharacter {
  character: NonNullable<Profile["character"]>;
  build?: string;
  gear: Profile["gear"];
  skills: SkillEntry[];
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
  /** The player's skills in the order saved, each with its supports. They belong to one character, like gear. */
  skills: SkillEntry[];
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
export interface StoredSkill {
  raw: string;
  syncedAt: number;
  syncedLevel?: number;
  supports: Array<{ name: string; raw?: string; syncedAt: number; syncedLevel?: number }>;
}
export interface StoredProfile extends Omit<Profile, "gear" | "parked" | "skills"> {
  gear: StoredGear;
  skills: StoredSkill[];
  parked: Record<string, Omit<ParkedCharacter, "gear" | "skills"> & { gear: StoredGear; skills: StoredSkill[] }>;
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
