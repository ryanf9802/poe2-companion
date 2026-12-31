import type { PobBuild } from "./build";

/** A build and where it came from: a file in PoB's build folder, or a code the player pasted. */
export interface FoundBuild {
  /** The file's path below the build folder without ".xml", or "" for a pasted code. */
  name: string;
  pasted: boolean;
  /** Epoch ms: when the file was saved, or the code pasted. */
  savedAt: number;
  build: PobBuild;
}

export interface LoggedCharacter {
  /** Class or ascendancy, as the game log prints it. */
  className: string;
  level: number;
}

// A build is saved when the character is imported, so it lags the log's level; one far above it is a plan, not what is worn.
export const LEVELS_BEHIND = 15;
export const LEVELS_AHEAD = 2;

const key = (s: string): string => s.toLowerCase().replace(/[^a-z]/g, "");

export function fits(build: PobBuild, c: LoggedCharacter): boolean {
  const k = key(c.className);
  const sameClass = k === key(build.ascendancy) || k === key(build.className);
  return sameClass && build.level >= c.level - LEVELS_BEHIND && build.level <= c.level + LEVELS_AHEAD;
}

export const STALE_LEVELS = 5;
export const STALE_DAYS = 3;

/** Why the build in use may no longer be what the character wears, or undefined when it looks current. */
export function staleReason(found: FoundBuild, c: LoggedCharacter | undefined, now: number): string | undefined {
  if (c && c.level - found.build.level >= STALE_LEVELS) return `your character is level ${c.level}, this build level ${found.build.level}`;
  const days = Math.floor((now - found.savedAt) / 86_400_000);
  return days > STALE_DAYS ? `it was ${found.pasted ? "pasted" : "saved"} ${days} days ago` : undefined;
}

/** The most recently saved build that fits the character; with no character known yet, the most recently saved one. */
export function chooseBuild(found: readonly FoundBuild[], character: LoggedCharacter | undefined): FoundBuild | undefined {
  return found.filter((f) => !character || fits(f.build, character)).sort((a, b) => b.savedAt - a.savedAt)[0];
}
