import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GameDataIndex } from "../engine/data/gamedata";
import type { GameTablesFile } from "../engine/data/tables";
import { GameTables } from "../engine/data/tablesQuery";
import type { GameData } from "../engine/data/types";
import mini from "../engine/testdata/mini-game-data.json";
import miniTables from "../engine/testdata/mini-game-tables.json";
import { forgemarkFacts } from "./forgemark";

// A made-up pair of gloves: two life tiers (levels 16 and 35), two fire resistance tiers (12 and 40), cold resistance (38), and a weapon-only modifier.
const mod = (id: string, generation: "prefix" | "suffix", group: string, level: number, lo: number, hi: number, text: string, tag = "default") => ({ id, name: id, generation, domain: "item", type: group, groups: [group], requiredLevel: level, weights: [[tag, 1], ["default", 0]], stats: [{ id: `${group}_stat`, min: lo, max: hi }], text });
const tiny: GameData = {
  ...(mini as GameData),
  bases: [{ name: "Test Mitts", itemClass: "Gloves", tags: ["gloves", "default"], dropLevel: 1, requirements: { level: 1, str: 0, dex: 0, int: 0 }, props: {}, implicits: [] }],
  mods: [
    mod("Life1", "prefix", "Life", 16, 30, 39, "+(30-39) to maximum Life", "gloves"),
    mod("Life2", "prefix", "Life", 35, 40, 59, "+(40-59) to maximum Life", "gloves"),
    mod("Fire1", "suffix", "FireRes", 12, 11, 15, "+(11-15)% to Fire Resistance", "gloves"),
    mod("Fire2", "suffix", "FireRes", 40, 26, 30, "+(26-30)% to Fire Resistance", "gloves"),
    mod("Cold1", "suffix", "ColdRes", 38, 21, 35, "+(21-35)% to Cold Resistance", "gloves"),
    mod("Sword1", "prefix", "SwordOnly", 50, 5, 9, "Adds (5-9) Physical Damage", "sword"),
  ] as GameData["mods"],
};
const TINY_GLOVES = "Item Class: Gloves\nRarity: Rare\nGrim Clasp\nTest Mitts\n--------\nItem Level: 62\n--------\n+31 to maximum Life\n+11% to Fire Resistance";
const index = new GameDataIndex(tiny);
const tables = new GameTables(miniTables as unknown as GameTablesFile);
const ask = (o: Partial<Parameters<typeof forgemarkFacts>[0]> = {}) => forgemarkFacts({ question: "what would Incurable Hide do to the life modifier on my gloves?", itemTexts: [TINY_GLOVES], tables, index, ...o });

describe("what a Forgemark could become", () => {
  it("gives the modifier level of each of the item's modifiers and says the result is at least the Greater minimum", () => {
    const text = ask()!;
    expect(text).toContain("Test Mitts, item level 62");
    expect(text).toContain("yours is +31 to maximum Life (prefix, modifier level 16, tier 2 of 2)");
    expect(text).toContain("yours is +11% to Fire Resistance (suffix, modifier level 12");
    expect(text).toMatch(/maximum Life[^\n]*modifier level \d+/);
    expect(text).toContain("modifier level of at least 35");
    expect(text).toContain("no odds are given");
    expect(text).toContain("prefixes and suffixes are both listed");
  });
  it("leaves out modifiers of a group the item already has, and keeps them for the case that it replaces that modifier", () => {
    const text = ask()!;
    // Cold resistance (level 38) is open; life and fire resistance are the item's own groups; the sword modifier can't roll on gloves.
    expect(text).toContain("+(21-35)% to Cold Resistance (1 tier, modifier level 38)");
    expect(text).not.toContain("Physical Damage (");
    expect(text).toContain("1 of 3 modifiers in that pool are possible");
    expect(text).toMatch(/If it replaces \+# to maximum Life.*and only then\), its own stat becomes possible too: \+\(40-59\) to maximum Life \(1 tier, modifier level 35-35\)/);
    expect(text).toMatch(/If it replaces \+#% to Fire Resistance.*\+\(26-30\)% to Fire Resistance/);
  });
  it("fires in a follow-up that names the Forgemark item only in an earlier question", () => {
    const q = { question: "what about the maximum life, should I replace that?" };
    expect(ask(q)).toBeUndefined();
    expect(ask({ ...q, prior: ["what would Incurable Hide do to my gloves?"] })).toContain("modifier level of at least 35");
  });
  it("is silent without a Forgemark item, or without a rare or magic item", () => {
    expect(ask({ question: "what is a good helmet?" })).toBeUndefined();
    expect(ask({ itemTexts: [] })).toBeUndefined();
  });
});

const dir = new URL("../../data/", import.meta.url);
const real = existsSync(new URL("game-tables.json", dir)) && existsSync(new URL("game-data.json", dir));
describe.skipIf(!real)("with the real data", () => {
  const gloves = "Item Class: Gloves\nRarity: Rare\nGrim Clasp\nRiveted Mitts\n--------\nArmour: 38\n--------\nRequires: Level 11, 16 Str\n--------\nItem Level: 62\n--------\n+31 to maximum Life\n+11% to Fire Resistance\n+19% increased Rarity of Items found";
  const rt = new GameTables(JSON.parse(readFileSync(new URL("game-tables.json", dir), "utf8")) as GameTablesFile);
  const ri = new GameDataIndex(JSON.parse(readFileSync(new URL("game-data.json", dir), "utf8")) as GameData);
  it("shows the life roll's modifier level against the minimum, and the pool by stat", () => {
    const text = forgemarkFacts({ question: "Incurable Hide on my gloves, on the life modifier?", itemTexts: [gloves], tables: rt, index: ri })!;
    expect(text).toContain("yours is +31 to maximum Life (prefix, modifier level 16");
    expect(text).toContain("modifier level of at least 35");
    expect(text).toMatch(/Prefixes: \d+ stats in \d+ modifiers/);
    expect(text).toMatch(/Suffixes: \d+ stats/);
    expect(text).toMatch(/If it replaces \+# to maximum Life/);
    expect(text.length).toBeLessThan(4500);
  });
  it("uses 50 for a Perfect Forgemark", () => {
    const perfect = rt.rows("items").find((r) => /Perfect Forgemark/.test(String(r.description)));
    if (!perfect) return;
    expect(forgemarkFacts({ question: `${perfect.name} on my gloves`, itemTexts: [gloves], tables: rt, index: ri })).toContain("modifier level of at least 50");
  });
});
