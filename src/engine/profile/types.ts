/** Bump when the stored shape changes, and add a step to `migrate` in profile.ts. */
export const PROFILE_SCHEMA_VERSION = 5;

/** What belongs to one character, kept while the player is on another one. */
export interface ParkedCharacter {
  character: NonNullable<Profile["character"]>;
  build?: string;
}

export interface Profile {
  schemaVersion: typeof PROFILE_SCHEMA_VERSION;
  /** One line the player wrote about their build, e.g. "Armour/evasion Duelist, physical melee". Sent to the AI first. */
  build?: string;
  /** Absent until the game log shows a level-up line. The build can be written before that. */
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
  /** The player's other characters, by name, so switching back brings their build back. */
  parked: Record<string, ParkedCharacter>;
  /** Names that aren't the player: seen joining or leaving the area, or marked "not me". */
  others: string[];
  /** A name levelling up that might be the player's new character, and how many times so far. */
  candidate?: { name: string; count: number };
  /** Time of the newest level-up line used, so re-reading the log at startup doesn't replay old ones. */
  logAt?: number;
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
/** The game connected to its login server. */
export interface LoginEvent {
  type: "login";
  at: number;
}
export type LogEvent = LevelEvent | PresenceEvent | LoginEvent;
