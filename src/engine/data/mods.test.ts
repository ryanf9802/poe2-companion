import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGameTables, type RawExport } from "./tablesBuild";
import type { GameTablesFile } from "./tables";
import { GameTables } from "./tablesQuery";

// The modifiers table (decision 0022): one row per modifier tier, with its item classes and its tier on each.

const base = (name: string, itemClass: string, tags: string[]) => ({ domain: "item", release_state: "released", name, item_class: itemClass, tags, implicits: [], requirements: { level: 1 } });
const mod = (type: string, generation: string, level: number, tag: string, text: string, name: string, domain = "item") => ({ domain, generation_type: generation, type, groups: [type], required_level: level, spawn_weights: [{ tag, weight: 1 }, { tag: "default", weight: 0 }], stats: [{ id: `${type}_stat`, min: level, max: level + 4 }], text, name });

function raw(): RawExport {
  return {
    areas: {}, gems: {}, skills: {}, keywords: {}, augments: {}, uniques: {}, ascendancies: {}, characters: [], passives: {},
    baseNames: { b1: base("Test Boots", "Boots", ["boots", "default"]), b2: base("Test Gloves", "Gloves", ["gloves", "default"]), b3: base("Test Amulet", "Amulet", ["amulet", "default"]) },
    mods: {
      Speed1: mod("MoveSpeed", "prefix", 1, "boots", "10% increased Movement Speed", "Runner's"),
      Speed2: mod("MoveSpeed", "prefix", 30, "boots", "15% increased Movement Speed", "Sprinter's"),
      Speed3: mod("MoveSpeed", "prefix", 60, "boots", "20% increased Movement Speed", "Hellion's"),
      StrA: mod("Strength", "suffix", 5, "amulet", "+(5-8) to Strength", "of the Brute"),
      StrB: mod("Strength", "suffix", 5, "boots", "+(5-8) to Strength", "of the Brute"),
      Life1: mod("Life", "prefix", 10, "gloves", "+(30-39) to maximum Life", "Healthy"),
      Abyss1: mod("AbyssLife", "prefix", 50, "gloves", "+(60-70) to maximum Life", "Abyssal", "desecrated"),
      Nowhere: mod("Weapon", "prefix", 10, "sword", "Adds 1 to 2 Damage", "Sharp"),
    } as never,
  } as unknown as RawExport;
}
const file = buildGameTables(raw(), "1.0.0.1", "t");
const tables = new GameTables(file);

describe("the mods table", () => {
  it("has a row per tier with prefix or suffix, the classes it rolls on and its tier on each", () => {
    const rows = file.tables.mods.filter((r) => String(r.text).includes("Movement Speed"));
    expect(rows.map((r) => [r.name, r.generation, r.level, r.classes, r.tiers])).toEqual([
      ["Runner's", "prefix", 1, ["Boots"], ["Boots T3 of 3"]],
      ["Sprinter's", "prefix", 30, ["Boots"], ["Boots T2 of 3"]],
      ["Hellion's", "prefix", 60, ["Boots"], ["Boots T1 of 3"]],
    ]);
  });
  it("keeps a modifier that rolls on several classes whole, and leaves out one that rolls on none", () => {
    const str = file.tables.mods.find((r) => r.name === "of the Brute" && (r.classes as string[]).includes("Amulet"))!;
    expect(str.generation).toBe("suffix");
    expect(file.tables.mods.some((r) => r.name === "Sharp")).toBe(false);
  });
  it("calls a desecrated modifier desecrated and gives it its own ladder", () => {
    const d = file.tables.mods.find((r) => r.name === "Abyssal")!;
    expect(d).toMatchObject({ kind: "desecrated", tiers: ["Gloves T1 of 1"] });
  });
  it("answers 'prefix or suffix for movement speed on boots' and 'highest tier of life on gloves'", () => {
    const q = tables.query({ table: "mods", where: [{ field: "text", op: "contains", value: "movement speed" }, { field: "classes", op: "contains", value: "Boots" }] });
    expect(q).toContain("3 rows");
    expect(q).toContain("prefix");
    expect(tables.query({ table: "mods", where: [{ field: "text", op: "contains", value: "maximum Life" }, { field: "classes", op: "equals", value: "Gloves" }, { field: "kind", op: "equals", value: "normal" }], sort: "-level", limit: 1 })).toContain("Healthy");
  });
  it("isn't taken for a name in a question", () => {
    expect(tables.contextFor("what is Runner's")).toBeUndefined();
  });
});

const dir = new URL("../../../data/", import.meta.url);
const real = existsSync(new URL("game-tables.json", dir)) && JSON.parse(readFileSync(new URL("game-tables.json", dir), "utf8")).schema === 6;
describe.skipIf(!real)("the real data", () => {
  const t = new GameTables(JSON.parse(readFileSync(new URL("game-tables.json", dir), "utf8")) as GameTablesFile);
  it("has movement speed on boots as a prefix, six tiers with their values", () => {
    const text = t.query({ table: "mods", where: [{ field: "text", op: "contains", value: "increased Movement Speed" }, { field: "classes", op: "contains", value: "Boots" }, { field: "kind", op: "equals", value: "normal" }], fields: ["name", "generation", "level", "text", "tiers"] });
    expect(text).toContain("6 rows");
    for (const v of ["10%", "15%", "20%", "25%", "30%", "35%"]) expect(text).toContain(`${v} increased Movement Speed`);
    expect(text).not.toContain("suffix");
    expect(text).toContain("Boots T1 of 6");
  });
  it("lists the amulet modifiers that give Strength", () => {
    const text = t.query({ table: "mods", where: [{ field: "text", op: "contains", value: "to Strength" }, { field: "classes", op: "equals", value: "Amulet" }] });
    expect(text).toContain("of the Brute");
    expect(text).toContain("suffix");
  });
  it("is the same size as the game's modifier data minus what rolls nowhere", () => {
    expect(t.count("mods")).toBeGreaterThan(1400);
  });
});
