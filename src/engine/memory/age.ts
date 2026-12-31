import type { Entry } from "./types";

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

/** How far a fact can be trusted. */
export type Tier = "recent" | "aging" | "old";

/** Recent: 24 hours and 2 levels. Aging: 7 days and 5 levels. Anything beyond is old. */
export const RECENT = { ms: DAY_MS, levels: 2 };
export const AGING = { ms: 7 * DAY_MS, levels: 5 };
/** Build, passives and goals are always usable; after this long they may have changed. */
export const DURABLE_NOTE_MS = 30 * DAY_MS;

/** Equipment and skills age in tiers. The rest is always usable but carries its date. */
export function isTiered(entry: Pick<Entry, "section">): boolean {
  return entry.section === "equipment" || entry.section === "skills";
}

/**
 * The tier of an entry. With an unknown level (then or now) time alone decides. A clock that went backwards can't make
 * a fact recent: it is aging at best.
 */
export function tierOf(entry: Pick<Entry, "learnedAt" | "level">, now: number, currentLevel?: number): Tier {
  const elapsed = now - entry.learnedAt;
  const levels = entry.level !== undefined && currentLevel !== undefined ? Math.max(0, currentLevel - entry.level) : 0;
  if (elapsed < 0) return levels > AGING.levels ? "old" : "aging";
  if (elapsed <= RECENT.ms && levels <= RECENT.levels) return "recent";
  if (elapsed <= AGING.ms && levels <= AGING.levels) return "aging";
  return "old";
}

/** True for a build, passive or goal entry older than 30 days. */
export function mayHaveChanged(entry: Pick<Entry, "learnedAt">, now: number): boolean {
  return now - entry.learnedAt > DURABLE_NOTE_MS;
}

/** "just now", "2 hours ago", "12 days ago". */
export function ageText(learnedAt: number, now: number): string {
  const elapsed = now - learnedAt;
  if (elapsed < 60_000) return "just now";
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  if (elapsed < HOUR_MS) return plural(Math.floor(elapsed / 60_000), "minute");
  if (elapsed < DAY_MS) return plural(Math.floor(elapsed / HOUR_MS), "hour");
  return plural(Math.floor(elapsed / DAY_MS), "day");
}

/** "shown 2 hours ago at level 42". */
export function provenanceText(entry: Pick<Entry, "source" | "learnedAt" | "level">, now: number): string {
  return `${entry.source} ${ageText(entry.learnedAt, now)}${entry.level !== undefined ? ` at level ${entry.level}` : ""}`;
}
