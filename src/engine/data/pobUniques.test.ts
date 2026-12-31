import { existsSync, readFileSync } from "node:fs";
import { TABLE_SCHEMA } from "./tables";
import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadPobUniques, latestPobVersion, parseUniqueBlock, parseUniquesFile, POB_UNIQUE_FILES, rollRanges } from "./pobUniques";
import type { GameTablesFile } from "./tables";
import { GameTables } from "./tablesQuery";

// Path of Building's unique item files, read as text (decision 0022).

const EDYRN = `Edyrn's Tusks
Iron Cuirass
Version: Pre 0.1.1
Version: Pre 1.0.0
Version: Current
{tags:defences,armour}(120-160)% increased Armour
{version:1}10% chance to inflict Bleeding
{version:2}50% chance to inflict Bleeding
{version:1,2}50% reduced Slowing Potency of Debuffs on You
{version:3}Cannot be Heavy Stunned while Sprinting
{version:3}Possessed by Spirit Of The Boar
{tags:physical_damage,damage,physical}(15-20) to (25-30) Physical Thorns damage`;

const CHARM = `Arakaali's Gift
Antidote Charm
Version: Pre 1.0.0
Version: Current
League: Dawn of the Hunt
Implicits: 1
Used when you become Poisoned
{version:1}{tags:charm,resource,life}Recover Life equal to (15-20)% of Mana Flask's Recovery Amount when used
{version:2}{tags:charm,resource,life}Recover Life equal to (40-60)% of Mana Flask's Recovery Amount when used
{tags:charm,resource,mana}Recover Mana equal to (15-20)% of Life Flask's Recovery Amount when used`;

describe("a unique block", () => {
  it("keeps the current version's lines only, with tags stripped and ranges kept (Edyrn's Tusks)", () => {
    const u = parseUniqueBlock(EDYRN, "body")!;
    expect(u).toMatchObject({ name: "Edyrn's Tusks", base: "Iron Cuirass", implicits: [], file: "body" });
    expect(u.mods).toEqual(["(120-160)% increased Armour", "Cannot be Heavy Stunned while Sprinting", "Possessed by Spirit Of The Boar", "(15-20) to (25-30) Physical Thorns damage"]);
  });
  it("reads a charm: implicit first, source from the league, the version that is live", () => {
    const u = parseUniqueBlock(CHARM, "flask")!;
    expect(u.base).toBe("Antidote Charm");
    expect(u.source).toEqual(["League: Dawn of the Hunt"]);
    expect(u.implicits).toEqual(["Used when you become Poisoned"]);
    expect(u.mods).toEqual(["Recover Life equal to (40-60)% of Mana Flask's Recovery Amount when used", "Recover Mana equal to (15-20)% of Life Flask's Recovery Amount when used"]);
  });
  it("has the unique with several versions at its newest, and every line when it lists no versions", () => {
    const u = parseUniqueBlock("Old Thing\nIron Ring\nLeague: Standard\n(5-9) to maximum Life\nplain line", "ring")!;
    expect(u.mods).toEqual(["(5-9) to maximum Life", "plain line"]);
  });
  it("marks the lines of a variant and drops other versions of a jewel", () => {
    const u = parseUniqueBlock("Ringed\nDiamond\nVersion: Pre 0.4.0\nVersion: Current\nSource: Drops from unique{Xesht, We That Are One} in normal{Twisted Domain}\nVariant: Small Ring\nVariant: Large Ring\n{version:1}Old line\n{variant:1}Only affects Passives in Small Ring\n{variant:2}Only affects Passives in Large Ring", "jewel")!;
    expect(u.mods).toEqual(["Only affects Passives in Small Ring [Small Ring]", "Only affects Passives in Large Ring [Large Ring]"]);
    expect(u.source).toEqual(["Source: Drops from Xesht, We That Are One in Twisted Domain"]);
  });
  it("finds the blocks of a file and ignores what isn't one", () => {
    const file = `-- Item data (c) Grinding Gear Games\n\nreturn {\n-- Body\n[[\n${EDYRN}\n]],[[\n${CHARM}\n]],\n}`;
    expect(parseUniquesFile(file, "x").map((u) => u.name)).toEqual(["Edyrn's Tusks", "Arakaali's Gift"]);
    expect(parseUniquesFile("return {\n}", "x")).toEqual([]);
  });
  it("gives roll ranges and a template for pricing by roll", () => {
    expect(rollRanges("(15-20) to (25-30) Physical Thorns damage")).toEqual({ template: "# to # Physical Thorns damage", ranges: [[15, 20], [25, 30]] });
    expect(rollRanges("Cannot be Heavy Stunned")).toEqual({ template: "Cannot be Heavy Stunned", ranges: [] });
  });
  it("reads Path of Building's latest version from its game versions file", () => {
    expect(latestPobVersion('treeVersionList = { "0_4", "0_5", "1_0" }\nlatestTreeVersion = treeVersionList[#treeVersionList]')).toBe("1_0");
  });
});

describe("uniques in the tables", () => {
  const tables = new GameTables({
    schema: 7,
    gameVersion: "1.0.0.5",
    source: "t",
    builtAt: "x",
    dropped: {},
    tables: { areas: [], skills: [], keywords: [], augments: [], uniques: [{ name: "Edyrn's Tusks", class: "Body Armour", base: "Iron Cuirass", source: null, implicits: [], mods: ["(120-160)% increased Armour", "(15-20) to (25-30) Physical Thorns damage"] }, { name: "Gone Item", class: "Ring", base: "Iron Ring", removed: "0.5.0", removedNote: "n", mods: ["+(5-9) to maximum Life"], implicits: [] }], ascendancies: [], passives: [], emotions: [], classes: [], atlas_passives: [], items: [], mods: [] },
  } as unknown as GameTablesFile);
  it("shows the modifiers in a lookup and in the first search", () => {
    expect(tables.query({ table: "uniques", name: "Edyrn's Tusks" })).toContain("(120-160)% increased Armour");
    expect(tables.contextFor("what does Edyrn's Tusks do?")?.text).toContain("Iron Cuirass");
  });
  it("gives the ranges of each line for pricing by roll", () => {
    expect(tables.uniqueRolls("Edyrn's Tusks")).toEqual([
      { text: "(120-160)% increased Armour", template: "#% increased Armour", ranges: [[120, 160]], implicit: false },
      { text: "(15-20) to (25-30) Physical Thorns damage", template: "# to # Physical Thorns damage", ranges: [[15, 20], [25, 30]], implicit: false },
    ]);
    expect(tables.uniqueRolls("Nothing")).toBeUndefined();
  });
  it("says a removed unique is removed, and hides it from lists", () => {
    expect(tables.query({ table: "uniques", name: "Gone Item" })).toContain("Removed from the game in 0.5.0");
    expect(tables.query({ table: "uniques", where: [{ field: "class", op: "equals", value: "Ring" }] })).toContain("removed from the game");
  });
});

const dir = new URL("../../../data/", import.meta.url);
const real = existsSync(new URL("game-tables.json", dir)) && JSON.parse(readFileSync(new URL("game-tables.json", dir), "utf8")).schema === TABLE_SCHEMA;
if (real) describe("the real data", () => {
  const file = JSON.parse(readFileSync(new URL("game-tables.json", dir), "utf8")) as GameTablesFile;
  const t = new GameTables(file);
  it("has Edyrn's Tusks' current modifiers and a charm's", () => {
    const e = file.tables.uniques.find((r) => r.name === "Edyrn's Tusks")!;
    expect(e.mods).toContain("(120-160)% increased Armour");
    expect(e.mods).toContain("Possessed by Spirit Of The Boar");
    expect((e.mods as string[]).join(" ")).not.toContain("Bleeding");
    const charm = file.tables.uniques.find((r) => r.name === "Arakaali's Gift")!;
    expect(charm).toMatchObject({ class: "Charm", base: "Antidote Charm" });
    expect(charm.mods).toContain("Recover Life equal to (40-60)% of Mana Flask's Recovery Amount when used");
  });
  it("covers nearly every unique, and says which Path of Building has that the export doesn't", () => {
    const withText = file.tables.uniques.filter((r) => (r.mods as string[]).length || (r.implicits as string[]).length).length;
    expect(withText).toBeGreaterThan(file.tables.uniques.length * 0.9);
    expect(file.uniqueText!.matched).toBeGreaterThan(450);
  });
  it("shows the roll ranges of a unique", () => {
    expect(t.uniqueRolls("Edyrn's Tusks")![0]).toMatchObject({ ranges: [[120, 160]] });
  });
  it("marks a removed unique", () => {
    expect(t.query({ table: "uniques", name: "The Road Warrior" })).toContain("Removed from the game");
  });
});

describe("downloading Path of Building's uniques", () => {
  afterEach(() => vi.unstubAllGlobals());
  // Each file holds 20 copies of one unique under its own name, so the 300-unique floor is met only with most files present.
  const fileText = (f: string) => Array.from({ length: 20 }, (_, i) => `[[\n${EDYRN.replace("Edyrn's Tusks", `${f} unique ${i}`)}\n]],`).join("\n");
  const serve = (gone: string[], failing: string[] = []) =>
    vi.stubGlobal("fetch", async (url: string) => {
      const f = /\/([a-z]+)\.lua$/.exec(url)?.[1] ?? "";
      if (url.endsWith("GameVersions.lua")) return new Response('treeVersionList = { "0_1", "1_0" }');
      if (gone.includes(f)) return new Response("", { status: 404 });
      if (failing.includes(f)) return new Response("", { status: 500 });
      return new Response(`return {\n${fileText(f)}\n}`);
    });

  it("skips a file Path of Building renamed (shield.lua, split on 2026-12-24) and keeps every other unique", async () => {
    serve(["shield"]);
    const r = await downloadPobUniques("1.0.1.2.2", {});
    expect(r.uniques.length).toBeGreaterThanOrEqual(300);
    expect(r.uniques.some((u) => u.name.startsWith("targe "))).toBe(true);
    expect(r.note).toContain("not found and skipped: shield.lua");
  });

  it("still gives up on a server error, which may affect any file", async () => {
    serve([], ["ring"]);
    const r = await downloadPobUniques("1.0.1.2.2", {});
    expect(r.uniques).toEqual([]);
    expect(r.note).toContain("ring.lua 500");
  });

  it("gives up when too few files are left to trust", async () => {
    serve(POB_UNIQUE_FILES.slice(0, 20));
    const r = await downloadPobUniques("1.0.1.2.2", {});
    expect(r.uniques).toEqual([]);
    expect(r.note).toContain("not found");
  });
});
