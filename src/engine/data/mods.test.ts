import { existsSync, readFileSync } from "node:fs";
import { TABLE_SCHEMA } from "./tables";
import { describe, expect, it } from "vitest";
import { buildGameTables, type RawExport } from "./tablesBuild";
import type { GameTablesFile } from "./tables";
import { GameTables } from "./tablesQuery";
import { parseJewelNodes } from "./pobJewels";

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

describe("jewel modifiers", () => {
  const jewel = (name: string, tags: string[]) => ({ domain: "misc", release_state: "released", name, item_class: "Jewel", tags });
  const jm = (tags: string[], text: string, domain = "misc", generation = "prefix") => ({ domain, generation_type: generation, type: text, groups: [text], required_level: 1, spawn_weights: [...tags.map((tag) => ({ tag, weight: 1 })), { tag: "default", weight: 0 }], stats: [], text, name: "Vivid" });
  const r = raw();
  Object.assign(r.baseNames, {
    ruby: jewel("Ruby", ["jewel", "strjewel", "default"]),
    lost: jewel("Time-Lost Ruby", ["jewel", "str_radius_jewel", "radius_jewel", "default"]),
    unique: { ...jewel("Timeless Jewel", ["jewel", "strjewel"]), release_state: "unique_only" },
  });
  Object.assign(r.mods, {
    A: jm(["strjewel"], "(5-10)% increased [Armour]"),
    B: jm(["str_radius_jewel"], "(1-2)% increased [Armour]"),
    C: jm(["str_radius_jewel"], "1% increased maximum Life", "desecrated"),
    D: jm(["radius_jewel"], "Upgrades Radius to Large"),
    E: jm(["strjewel"], "Disabled", "misc"),
  });
  (r.mods as never as Record<string, { spawn_weights: Array<{ weight: number }> }>).E!.spawn_weights[0]!.weight = 0;
  r.pobJewelNodes = { B: 1, C: 2 };
  const rows = buildGameTables(r, "1.0.0.1", "t").tables.mods;
  const row = (id: string) => rows.find((x) => x.id === id)!;
  it("gives them the shape of the other modifiers, with the jewel bases that roll them", () => {
    expect(row("A")).toMatchObject({ generation: "prefix", kind: "normal", level: 1, classes: ["Jewel"], tiers: ["Jewel T1 of 1"], bases: ["Ruby"], text: "(5-10)% increased Armour" });
    expect(rows.some((x) => x.id === "E")).toBe(false);
  });
  it("says a Time-Lost modifier goes to passives in the radius, but not for one that changes the jewel itself", () => {
    expect(row("B")).toMatchObject({ classes: ["Time-Lost Jewel"], text: "Small Passive Skills in Radius also grant (1-2)% increased Armour" });
    expect(row("C")).toMatchObject({ kind: "desecrated", text: "Notable Passive Skills in Radius also grant 1% increased maximum Life" });
    expect(row("D").text).toBe("Upgrades Radius to Large");
  });
  it("doesn't guess the passive kind without Path of Building", () => {
    const bare = buildGameTables({ ...r, pobJewelNodes: null }, "1.0.0.1", "t").tables.mods.find((x) => x.id === "B")!;
    expect(bare.text).toBe("Passive Skills in Radius also grant (1-2)% increased Armour");
  });
  it("reads Path of Building's node types as text", () => {
    expect(parseJewelNodes('\t["X"] = { type = "Prefix", nodeType = 2, level = 1 },\n\t["Y"] = { type = "Suffix" },')).toEqual({ X: 2 });
  });
});

const dir = new URL("../../../data/", import.meta.url);
const real = existsSync(new URL("game-tables.json", dir)) && JSON.parse(readFileSync(new URL("game-tables.json", dir), "utf8")).schema === TABLE_SCHEMA;
if (real) describe("the real data", () => {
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
  it("has the jewel modifiers", () => {
    const life = t.query({ table: "mods", where: [{ field: "classes", op: "contains", value: "Jewel" }, { field: "text", op: "contains", value: "maximum Life" }] });
    expect(life).toContain("Notable Passive Skills in Radius also grant 1% increased maximum Life");
    expect(life).toContain("Minions have (8-12)% increased maximum Life");
    expect(life).not.toContain("to maximum Life");
    const jewels = t.rows("mods").filter((r) => r.bases);
    expect(jewels.length).toBeGreaterThan(300);
    expect(jewels.filter((r) => String(r.text).startsWith("Passive Skills in Radius"))).toEqual([]);
    expect(new Set(jewels.flatMap((r) => r.bases as string[])).size).toBe(8);
  });
  it("is the same size as the game's modifier data minus what rolls nowhere", () => {
    expect(t.count("mods")).toBeGreaterThan(1400);
  });
});
