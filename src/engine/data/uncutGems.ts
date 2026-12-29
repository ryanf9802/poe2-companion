import type { WikiIndexFile } from "../wiki/types";
import type { GameTablesFile, Row } from "./tables";

// Where each uncut gem level starts dropping (decision 0022, amended by #162). The wiki's three uncut gem pages each give a
// "drop level" table (drop level is the area level). Read from the wiki index, never written down here; the areas are the
// game's own.

const PAGES = ["Uncut Skill Gem", "Uncut Spirit Gem", "Uncut Support Gem"];
const HEADER = "Drop level | Uncut Skill/Spirit Gem level | Uncut Support Gem level";
/** How many areas a row names. */
const FIRST_AREAS = 3;

type Kind = "skill" | "spirit" | "support";

export interface Breakpoint {
  areaLevel: number;
  /** The lowest and highest gem level that drops; support is undefined where none does ("n/a"). */
  skill: [number, number];
  support?: [number, number];
}

function pageTable(text: string): Breakpoint[] | undefined {
  const lines = text.split("\n");
  const start = lines.indexOf(HEADER);
  if (start < 0) return undefined;
  const rows: Breakpoint[] = [];
  const range = (a: string, b?: string): [number, number] => [Number(a), Number(b ?? a)];
  for (const line of lines.slice(start + 1)) {
    if (!line.trim()) break;
    const m = /^(\d+) \| (\d+)(?:-(\d+))? \| (?:n\/a|(\d+)(?:-(\d+))?)$/.exec(line.trim());
    if (!m) return undefined;
    const row: Breakpoint = { areaLevel: Number(m[1]), skill: range(m[2]!, m[3]), ...(m[4] ? { support: range(m[4], m[5]) } : {}) };
    const before = rows.at(-1);
    const falls = (now?: [number, number], then?: [number, number]): boolean => !!then && (!now || now[0] < then[0] || now[1] < then[1]);
    if (row.skill[0] > row.skill[1] || (row.support && row.support[0] > row.support[1])) return undefined;
    if (before && (row.areaLevel <= before.areaLevel || falls(row.skill, before.skill) || falls(row.support, before.support))) return undefined;
    rows.push(row);
  }
  return rows.length ? rows : undefined;
}

/**
 * The wiki's drop level table, and the lowest level a spirit gem drops at (its page's own sentence). Empty when it can't be
 * trusted: a page or table missing, a row that doesn't read, levels that fall, or two pages that disagree.
 */
export function uncutDropTable(wiki: WikiIndexFile | undefined): { rows: Breakpoint[]; spiritMinimum?: number } {
  const none = { rows: [] };
  let rows: Breakpoint[] | undefined;
  let spiritMinimum: number | undefined;
  for (const title of PAGES) {
    const sections = wiki?.pages.find((p) => p.title === title)?.sections ?? [];
    const table = sections.map((s) => pageTable(s.text)).find((t) => t !== undefined);
    if (!table || (rows && JSON.stringify(rows) !== JSON.stringify(table))) return none;
    rows = table;
    if (title === "Uncut Spirit Gem") {
      const m = sections.map((s) => /cannot drop with a level lower than (\d+)/.exec(s.text)).find(Boolean);
      spiritMinimum = m ? Number(m[1]) : undefined;
    }
  }
  return { rows: rows!, spiritMinimum };
}

/** The highest area level of each act's own campaign areas: an area of the act above it is late content, not on the way. */
function actTops(areas: Row[]): Map<number, number> {
  const top = new Map<number, number>();
  for (const a of areas) if (a.kind === "campaign") top.set(Number(a.act), Math.max(top.get(Number(a.act)) ?? 0, Number(a.level)));
  return top;
}

/** Campaign areas a player passes through, in order. Side areas above their act's own levels (optional late content) are left out. */
function campaignAreas(areas: Row[]): Array<{ name: string; act: number; level: number; side: boolean }> {
  const top = actTops(areas);
  return areas
    .filter((a) => (a.kind === "campaign" || a.kind === "side") && !a.town && Number(a.level) <= (top.get(Number(a.act)) ?? 0))
    .map((a) => ({ name: String(a.name), act: Number(a.act), level: Number(a.level), side: a.kind === "side" }))
    .sort((a, b) => a.act - b.act || a.level - b.level || Number(a.side) - Number(b.side));
}

/**
 * The lowest league or trial area of an act that drops at this area level, when it comes before the first campaign area that does
 * (a lower area level or an earlier act). Endgame copies have no act and don't count, nor does one above its act's own levels.
 */
function earlierLeagueArea(areas: Row[], areaLevel: number, campaign?: { act: number; level: number }): string {
  const top = actTops(areas);
  const found = areas
    .filter((a) => (a.kind === "league" || a.kind === "trial") && typeof a.act === "number" && Number(a.level) >= areaLevel && Number(a.level) <= (top.get(a.act) ?? 0))
    .filter((a) => !campaign || Number(a.level) < campaign.level || Number(a.act) < campaign.act)
    .sort((a, b) => Number(a.level) - Number(b.level) || Number(a.act) - Number(b.act))[0];
  return found ? `${found.name} (act ${found.act}, level ${found.level}${found.mechanic ? `, ${String(found.mechanic)}` : ""} ${found.kind === "trial" ? "trial" : "league area"})` : "";
}

/**
 * Fills the `uncut_gems` table: one row per kind of uncut gem and gem level. Idempotent; empty when the wiki's table can't be
 * trusted. Returns how many rows it made.
 */
export function applyUncutGems(file: GameTablesFile, wiki?: WikiIndexFile): number {
  const { rows, spiritMinimum } = uncutDropTable(wiki);
  const areas = campaignAreas(file.tables.areas ?? []);
  const highest = Math.max(0, ...areas.map((a) => a.level));
  // The game's own items carry a first drop level too: where it differs below the ranges, the row says so.
  const itemLevels = new Map((file.tables.items ?? []).map((i) => [String(i.name), Number(i.dropLevel)]));
  const firstRange = rows.find((r) => r.skill[0] < r.skill[1])?.areaLevel ?? Infinity;
  const out: Row[] = [];
  const add = (kind: Kind, levelsOf: (r: Breakpoint) => [number, number] | undefined, minimum: number): void => {
    const max = Math.max(0, ...rows.map((r) => levelsOf(r)?.[1] ?? 0));
    for (let level = minimum; level <= max; level++) {
      const has = (r: Breakpoint): boolean => {
        const range = levelsOf(r);
        return !!range && range[0] <= level && level <= range[1];
      };
      const first = rows.findIndex(has);
      if (first < 0) continue;
      const areaLevel = rows[first]!.areaLevel;
      const after = rows.findIndex((r, i) => i > first && !has(r));
      const label = `Uncut ${kind[0]!.toUpperCase()}${kind.slice(1)} Gem`;
      const notes: string[] = [];
      if (areas.length && areaLevel > highest) notes.push(`No campaign area is this high (they stop at area level ${highest}): it first drops in endgame content of area level ${areaLevel} or higher`);
      if (kind === "spirit" && level === minimum) notes.push(`Uncut Spirit Gems don't drop below level ${minimum}`);
      const game = itemLevels.get(`${label} (Level ${level})`);
      if (game && kind !== "support" && level > 1 && areaLevel < firstRange && game !== areaLevel) notes.push(`The game's item data gives first drop level ${game}`);
      const campaign = areas.filter((a) => a.level >= areaLevel);
      out.push({
        name: `${label} level ${level}`,
        gem: kind,
        gemLevel: level,
        areaLevel,
        areaLevels: after < 0 ? `${areaLevel} and up` : `${areaLevel}-${rows[after]!.areaLevel - 1}`,
        earliestLeagueArea: earlierLeagueArea(file.tables.areas ?? [], areaLevel, campaign[0]),
        firstAreas: campaign.slice(0, FIRST_AREAS).map((a) => `${a.name} (act ${a.act}${a.side ? " side area" : ""}, level ${a.level})`),
        note: notes.join(". "),
      });
    }
  };
  add("skill", (r) => r.skill, 1);
  if (spiritMinimum !== undefined) add("spirit", (r) => r.skill, spiritMinimum);
  add("support", (r) => r.support, 1);
  file.tables.uncut_gems = out;
  return out.length;
}
