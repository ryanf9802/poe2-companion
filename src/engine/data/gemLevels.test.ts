import { describe, expect, it } from "vitest";
import mini from "../testdata/mini-game-tables.json";
import type { WikiIndexFile } from "../wiki/types";
import { applyGemLevels, gemTierLevels } from "./gemLevels";
import type { GameTablesFile } from "./tables";

// Made-up levels in the shape of the wiki's page.
const wiki = (...tables: string[]): WikiIndexFile => ({
  schema: 1,
  builtAt: "",
  source: "",
  license: { name: "", url: "" },
  pages: [
    {
      title: "Gemcutting",
      url: "",
      revisionTimestamp: "",
      license: "",
      attribution: "",
      sections: tables.map((t, i) => ({ heading: `List of gems by category > Skill gems > Type ${i}`, text: `Type skills:\n${t}` })),
    },
  ],
});
const table = (...rows: string[]): string => ["Gem tier | Level req. | Skills", ...rows].join("\n");

describe("gem tier levels", () => {
  it("reads the level of each tier, from tables that agree", () => {
    const levels = gemTierLevels(wiki(table("I | 2 | Spark |", "IV | 12 | | |"), table("I | 2 | | |", "IX | 40 | Sunder |")));
    expect([...levels]).toEqual([[1, 2], [4, 12], [9, 40]]);
  });

  it("gives nothing when the page is missing or can't be trusted", () => {
    expect(gemTierLevels(undefined).size).toBe(0);
    expect(gemTierLevels(wiki(table("I | 2 |"), table("I | 3 |"))).size).toBe(0);
    expect(gemTierLevels(wiki(table("I | 9 |", "III | 5 |"))).size).toBe(0);
    expect(gemTierLevels(wiki(table("I | 2 |", "III | n/a |"))).size).toBe(0);
    expect(gemTierLevels(wiki("Gem tier | Level req. | Attribute req. | Skills\nUnranked | n/a | n/a |")).size).toBe(0);
  });

  it("fills only the rows cut from an Uncut Skill Gem, and clears an earlier value", () => {
    const file = structuredClone(mini) as unknown as GameTablesFile;
    const row = (name: string, cutFrom: string | null) => ({ name, tier: 9, cutFrom, characterLevel: 1 });
    file.tables.skills = [row("Skill", "Uncut Skill Gem of level 9 or higher"), row("Buff", "Uncut Spirit Gem of level 9 or higher"), row("Support", "Uncut Support Gem of level 9 or higher"), row("Unique", null)];
    expect(applyGemLevels(file, wiki(table("IX | 40 |")))).toBe(1);
    expect(file.tables.skills.map((r) => r.characterLevel)).toEqual([40, undefined, undefined, undefined]);
    expect(applyGemLevels(file)).toBe(0);
    expect(file.tables.skills[0]).not.toHaveProperty("characterLevel");
  });
});
