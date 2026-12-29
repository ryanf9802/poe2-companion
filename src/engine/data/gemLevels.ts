import type { WikiIndexFile } from "../wiki/types";
import type { GameTablesFile } from "./tables";

// The character level a gem tier needs (decision 0022, amended by #158). The game data export has no such field; the wiki's
// Gemcutting page gives it next to each tier of its skill gem tables. Read from the wiki index, never written down here.

const PAGE = "Gemcutting";
const SECTIONS = "List of gems by category > Skill gems > ";
const HEADER = "Gem tier | Level req. | Skills";
const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10 };

function roman(text: string): number {
  const values = [...text].map((c) => ROMAN[c]!);
  return values.reduce((sum, v, i) => sum + (v < (values[i + 1] ?? 0) ? -v : v), 0);
}

/**
 * Tier to character level, from the page's "Gem tier | Level req. | Skills" tables. Empty when the page is missing or can't be
 * trusted: a row that doesn't read as a tier and a level, two tables that disagree, or levels that don't rise with the tier.
 */
export function gemTierLevels(wiki: WikiIndexFile | undefined): Map<number, number> {
  const none = new Map<number, number>();
  const levels = new Map<number, number>();
  const page = wiki?.pages.find((p) => p.title === PAGE);
  for (const section of page?.sections ?? []) {
    if (!section.heading.startsWith(SECTIONS)) continue;
    const lines = section.text.split("\n");
    const start = lines.indexOf(HEADER);
    if (start < 0) continue;
    for (const line of lines.slice(start + 1)) {
      if (!line.trim()) break;
      const m = /^([IVX]+) \| (\d+) \|/.exec(line);
      if (!m) return none;
      const tier = roman(m[1]!);
      const level = Number(m[2]);
      if ((levels.get(tier) ?? level) !== level) return none;
      levels.set(tier, level);
    }
  }
  const rising = [...levels].sort(([a], [b]) => a - b).every(([, level], i, all) => i === 0 || level > all[i - 1]![1]);
  return rising ? levels : none;
}

/**
 * Fills `characterLevel` on the skill rows cut from an Uncut Skill Gem, from each row's tier. Persistent buffs and supports stay
 * empty: the page's tables give no level for them. Idempotent. Returns how many rows were filled.
 */
export function applyGemLevels(file: GameTablesFile, wiki?: WikiIndexFile): number {
  const levels = gemTierLevels(wiki);
  let filled = 0;
  for (const row of file.tables.skills ?? []) {
    delete row.characterLevel;
    const level = String(row.cutFrom ?? "").startsWith("Uncut Skill Gem ") ? levels.get(Number(row.tier)) : undefined;
    if (level === undefined) continue;
    row.characterLevel = level;
    filled++;
  }
  return filled;
}
