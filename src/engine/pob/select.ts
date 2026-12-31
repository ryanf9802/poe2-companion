import type { PobBuild } from "./build";

/** A build and where it came from: a file in PoB's build folder, or a code the player pasted. */
export interface FoundBuild {
  /** What a choice in Settings remembers it by: the file's path, or "pasted". */
  key: string;
  /** The file's path below the build folder without ".xml", or "" for a pasted code. */
  name: string;
  pasted: boolean;
  /** Epoch ms: when the file was saved, or the code pasted. */
  savedAt: number;
  build: PobBuild;
}

export const PASTED_KEY = "pasted";

export interface LoggedCharacter {
  /** Class or ascendancy, as the game log prints it. */
  className: string;
  level: number;
  /** When the log line with that level was written. */
  levelAt?: number;
}

// A build is saved when the character is imported, so it lags the log's level; one far above it is a plan, not what is worn.
export const LEVELS_BEHIND = 15;
export const LEVELS_AHEAD = 2;

const key = (s: string): string => s.toLowerCase().replace(/[^a-z]/g, "");

export const sameClass = (build: PobBuild, c: LoggedCharacter): boolean => key(c.className) === key(build.ascendancy) || key(c.className) === key(build.className);

export function fits(build: PobBuild, c: LoggedCharacter): boolean {
  return sameClass(build, c) && build.level >= c.level - LEVELS_BEHIND && build.level <= c.level + LEVELS_AHEAD;
}

export const STALE_LEVELS = 5;
export const STALE_DAYS = 3;

/** Why the build in use may no longer be what the character wears, or undefined when it looks current. */
export function staleReason(found: FoundBuild, c: LoggedCharacter | undefined, now: number): string | undefined {
  if (c && sameClass(found.build, c) && c.level - found.build.level >= STALE_LEVELS) return `your character is level ${c.level}, this build level ${found.build.level}`;
  const days = Math.floor((now - found.savedAt) / 86_400_000);
  return days > STALE_DAYS ? `it was ${found.pasted ? "pasted" : "saved"} ${days} days ago` : undefined;
}

export interface Choice {
  found: FoundBuild;
  /**
   * The character the log last saw, when the build in use is probably another one's: its class, level and passives are the
   * ones to go by.
   */
  switched: boolean;
}

export interface ChoiceInput {
  character?: LoggedCharacter;
  /** When the game last connected to its login server: going back to character select, or starting the game. */
  loginAt?: number;
  /** The key of a build the player chose in Settings; unset for automatic. */
  chosen?: string;
}

/**
 * The build in use. One the player chose stays. Otherwise: a build saved since the game's last login, when that login is after
 * the logged character's last level-up, is taken whatever its class (the player may have switched, and the log only names a
 * character on a level-up). Otherwise the most recently saved one that fits the character; with none logged, the most recent.
 */
export function chooseBuild(found: readonly FoundBuild[], o: ChoiceInput = {}): Choice | undefined {
  const { character: c, loginAt, chosen } = o;
  const newest = (list: readonly FoundBuild[]): FoundBuild | undefined => [...list].sort((a, b) => b.savedAt - a.savedAt)[0];
  const picked = chosen ? found.find((f) => f.key === chosen) : undefined;
  if (picked) return { found: picked, switched: !!c && !sameClass(picked.build, c) };
  if (c && loginAt !== undefined && loginAt > (c.levelAt ?? 0)) {
    const since = newest(found.filter((f) => f.savedAt > loginAt));
    // The same class and level still says nothing about which character it is, so only a build that doesn't fit counts as a switch.
    if (since) return { found: since, switched: !fits(since.build, c) };
  }
  const best = newest(c ? found.filter((f) => fits(f.build, c)) : found);
  return best && { found: best, switched: false };
}
