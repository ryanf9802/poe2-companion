import { describe, expect, it } from "vitest";
import mini from "../testdata/mini-game-tables.json";
import type { WikiIndexFile } from "../wiki/types";
import type { GameTablesFile } from "./tables";
import { GameTables } from "./tablesQuery";
import { applyUncutGems, uncutDropTable } from "./uncutGems";

const HEADER = "Drop level | Uncut Skill/Spirit Gem level | Uncut Support Gem level";
const ROWS = ["1 | 1 | n/a", "4 | 2 | 1", "32 | 3 | 1", "62 | 3-4 | 2", "86 | 4-5 | 2"];

/** A wiki index with the three uncut gem pages; `support` replaces the support page's rows. */
function wiki(rows = ROWS, support = rows, minimum = "Uncut Spirit Gems cannot drop with a level lower than 2."): WikiIndexFile {
  const page = (title: string, table: string[], extra = "") => ({ title, sections: [{ heading: "Overview", text: `${extra}\n\n${HEADER}\n${table.join("\n")}` }] });
  return { schema: 1, pages: [page("Uncut Skill Gem", rows), page("Uncut Spirit Gem", rows, minimum), page("Uncut Support Gem", support)] } as unknown as WikiIndexFile;
}

const area = (name: string, act: number, level: number, o: Record<string, unknown> = {}) => ({ name, id: name, kind: "campaign", act, level, town: false, ...o });
const file = () =>
  ({
    tables: {
      areas: [
        area("Start", 1, 1),
        area("Town", 2, 32, { town: true }),
        area("Low Side", 3, 2, { kind: "side" }),
        area("Reservoir", 2, 32, { kind: "side" }),
        area("Too Late", 2, 40, { kind: "side" }),
        area("League Instance", 2, 32, { kind: "league", mechanic: "Expedition" }),
        area("Endgame Copy", 0, 32, { kind: "league", act: null }),
        area("Marsh", 3, 33),
        area("End", 3, 64),
        area("A Map", 0, 80, { kind: "map", act: null }),
      ],
    },
  }) as unknown as GameTablesFile;

describe("uncut gem drop levels", () => {
  it("trusts only three tables that read, rise and agree", () => {
    expect(uncutDropTable(wiki()).rows).toHaveLength(5);
    expect(uncutDropTable(wiki()).spiritMinimum).toBe(2);
    expect(uncutDropTable(undefined).rows).toEqual([]);
    expect(uncutDropTable(wiki(ROWS, ROWS.slice(1))).rows).toEqual([]);
    expect(uncutDropTable(wiki(["4 | 2 | 1", "1 | 1 | n/a"])).rows).toEqual([]);
    expect(uncutDropTable(wiki(["1 | 2 | n/a", "4 | 1 | n/a"])).rows).toEqual([]);
    expect(uncutDropTable(wiki(["1 | 2 | 1", "4 | 3 | n/a"])).rows).toEqual([]);
    expect(uncutDropTable(wiki(["1 | one | n/a"])).rows).toEqual([]);
  });

  it("names a league area only when it drops the level before the first campaign area", () => {
    const f = file();
    f.tables.areas = f.tables.areas.filter((a) => a.name !== "Reservoir" && a.name !== "Too Late");
    // Above its act's own levels, so late content.
    f.tables.areas.push(area("Late Instance", 1, 65, { kind: "league" }));
    applyUncutGems(f, wiki());
    const earlier = (level: number) => f.tables.uncut_gems.find((r) => r.name === `Uncut Skill Gem level ${level}`)!.earliestLeagueArea;
    expect(earlier(3)).toBe("League Instance (act 2, level 32, Expedition league area)");
    expect(earlier(1)).toBe("");
    expect(earlier(5)).toBe("");
  });

  it("gives each level its lowest area level and the first campaign areas that high", () => {
    const f = file();
    expect(applyUncutGems(f, wiki())).toBe(5 + 4 + 2);
    const row = (name: string) => f.tables.uncut_gems.find((r) => r.name === name)!;
    expect(row("Uncut Skill Gem level 3")).toMatchObject({ areaLevel: 32, areaLevels: "32-85", firstAreas: ["Reservoir (act 2 side area, level 32)", "Marsh (act 3, level 33)", "End (act 3, level 64)"] });
    expect(row("Uncut Skill Gem level 5")).toMatchObject({ areaLevel: 86, areaLevels: "86 and up", firstAreas: [] });
    expect(String(row("Uncut Skill Gem level 5").note)).toContain("they stop at area level 64");
    expect(String(row("Uncut Spirit Gem level 2").note)).toContain("don't drop below level 2");
    expect(row("Uncut Support Gem level 2")).toMatchObject({ areaLevel: 62 });
    expect(applyUncutGems(f)).toBe(0);
    expect(f.tables.uncut_gems).toEqual([]);
  });

  it("puts a level's rows in the first message of a question about where they drop", () => {
    const tables = new GameTables(mini as unknown as GameTablesFile);
    const text = tables.contextFor("what area/level will I start getting level 9 uncut gems to drop?")?.text;
    expect(text).toContain("Uncut Skill Gem level 9: starts dropping at area level 32");
    expect(tables.contextFor("where do level 3 uncut support gems drop")?.text).toContain("Uncut Support Gem level 3: starts dropping at area level 33");
    expect(tables.contextFor("what level uncut gem do I need for spark")?.text ?? "").not.toContain("starts dropping");
  });
});
