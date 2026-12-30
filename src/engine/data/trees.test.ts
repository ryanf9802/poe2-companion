import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import mini from "../testdata/mini-game-tables.json";
import type { GameTablesFile } from "./tables";
import { buildGameTables, type RawExport } from "./tablesBuild";
import { choiceOptions, optionsFromText } from "./treeTables";
import { TreeRoutes, type RawTree, type StoredTree } from "./trees";
import { GameTables, nameKey } from "./tablesQuery";

// The passive and atlas trees as tables and graphs (decision 0022). A small made-up tree stands in for the export's files; the last block checks
// the real built tables when they are there.

const node = (hash: number, name: string, o: Record<string, unknown> = {}) => ({ hash, id: `n${hash}`, name, stats: {}, is_keystone: false, is_notable: false, ...o });
const group = (...passives: Array<[number, number[]]>) => ({ x: 0, y: 0, passives: passives.map(([hash, connections]) => ({ hash, connections, radius: 0, position_clockwise: 0 })) });

/**
 * Two classes (Alpha, Beta) and an ascendancy of Alpha:
 *   Alpha(1) - 10 - 11 - 12(notable Hammer) - 13 - 14(keystone Anvil)
 *   Beta(2)  - 20 - 12 ; 20 - 21 - 22(notable Oracle's Gift, oracle only)
 *   ascendancy Alpha1: start(30) - 31 - 32(choice Pick) with options 33, 34 (flagged option and a Choice notable).
 * Alpha also touches the ascendancy start (30), which a main-tree route must not walk through.
 */
function raw(): RawExport {
  const passives = {
    1: node(1, "ALPHA"), 2: node(2, "BETA"),
    10: node(10, "Small One"), 11: node(11, "Small Two"), 12: node(12, "Hammer", { is_notable: true }), 13: node(13, "Small Three"),
    14: node(14, "Anvil", { is_keystone: true }), 20: node(20, "Beta Step"), 21: node(21, "Beta Deep"), 22: node(22, "Oracle's Gift", { is_notable: true, id: "oracle_gift" }),
    30: node(30, "Smith", { is_ascendancy_starting_node: true, ascendancy: "Alpha1" }), 31: node(31, "Forge Step", { ascendancy: "Alpha1" }),
    32: node(32, "Pick", { ascendancy: "Alpha1", is_notable: true, is_multiple_choice: true, id: "AscendancyAlpha1StyleSelection1" }),
    33: node(33, "Pick Left", { ascendancy: "Alpha1", is_multiple_choice_option: true, id: "AscendancyAlpha1Choice1" }),
    34: node(34, "Pick Right", { ascendancy: "Alpha1", is_notable: true, id: "AscendancyAlpha1Choice2Notable1" }),
  } as unknown as RawExport["passives"];
  return {
    passives,
    passiveGroups: [group([1, [10, 30]], [10, [11]], [11, [12]], [12, [13, 20]], [13, [14]], [2, [20]], [20, []], [21, [20, 22]], [22, []], [30, [31]], [31, [32]], [32, [33, 34]], [33, []], [34, []])] as never,
    passiveRoots: [1, 2],
    ascendancies: { Alpha1: { name: "Smith", character: ["Alpha", "Alpha"], is_disabled: false } } as never,
    characters: [],
    pob: null,
    areas: {}, gems: {}, skills: {}, keywords: {}, augments: {}, baseNames: {}, uniques: {}, mods: {},
    atlas: {
      passives: {
        100: { hash: 100, id: "AtlasStart", is_atlas_root: true, atlas_subtree: { id: "Breach" } },
        101: { hash: 101, id: "a1", name: "Rift Step", atlas_subtree: { id: "Breach" }, stat_text: ["Rifts last longer"] },
        102: { hash: 102, id: "a2", name: "Rift Notable", is_notable: true, atlas_subtree: { id: "Breach" }, stat_text: ["More [Breach|Breaches]"] },
        103: { hash: 103, id: "YellowGenericMultichoice", name: "Pick a Bonus", is_keystone: true, atlas_subtree: { id: "Breach" }, stat_text: ["Select between Pack Size, Effectiveness or Rarity"] },
      },
      groups: { 0: group([100, [101]], [101, [102]], [102, [103]], [103, []]) as never },
      roots: [100],
    },
  } as unknown as RawExport;
}

const file = buildGameTables(raw(), "1.0.0.1", "test");
const tables = new GameTables(file);
const names = (t: "passives" | "atlas_passives") => file.tables[t].map((r) => String(r.name));

describe("passive rows beyond notables and keystones", () => {
  it("includes small passives, choice options and says which choice an option belongs to", () => {
    expect(names("passives")).toEqual(expect.arrayContaining(["Small One", "Pick Left", "Pick Right", "Hammer"]));
    const left = file.tables.passives.find((r) => r.name === "Pick Left")!;
    expect(left).toMatchObject({ kind: "choice option", parent: "Pick", ascendancy: "Smith" });
    const pick = file.tables.passives.find((r) => r.name === "Pick")!;
    expect(pick.options).toEqual(["Pick Left", "Pick Right"]);
    // A notable that is also an option stays a notable, so notable counts don't move.
    expect(file.tables.passives.find((r) => r.name === "Pick Right")).toMatchObject({ kind: "notable", parent: "Pick" });
  });
  it("lists every passive of an ascendancy on its row", () => {
    expect(file.tables.ascendancies[0]).toMatchObject({ name: "Smith", passiveCount: 4 });
    expect(file.tables.ascendancies[0]!.passives).toEqual(["Forge Step", "Pick", "Pick Left", "Pick Right"]);
  });
  it("finds the options of a choice from the tree", () => {
    const r = raw();
    const found = choiceOptions({ passives: r.passives as unknown as RawTree["passives"], groups: r.passiveGroups as never, roots: [1, 2] });
    expect([...found]).toEqual([[33, 32], [34, 32]]);
  });
  it("treats a passive's variants as its picks, though they aren't placed in the tree", () => {
    const r = raw();
    const passives = r.passives as unknown as RawTree["passives"];
    passives["32"]!.variants = [35];
    passives["35"] = node(35, "Pick Banner", { ascendancy: "Alpha1", is_notable: true }) as never;
    r.pob = { version: "1_0", nodes: {}, options: { "35": "Grants Skill: Banner" } };
    const built = buildGameTables(r, "1.0.0.1", "test");
    expect(built.tables.passives.find((p) => p.name === "Pick Banner")).toMatchObject({ parent: "Pick", text: "Grants Skill: Banner" });
    expect(built.tables.passives.find((p) => p.name === "Pick")!.options).toEqual(["Pick Banner", "Pick Left", "Pick Right"]);
    const t = new GameTables(built);
    const route = t.query({ route: { from: "Smith", to: "Pick Banner" } });
    expect(route).toContain("Pick Banner is picked at Pick");
    expect(route).toContain("counting the target: 2");
    expect(t.query({ table: "passives", name: "Pick Banner" })).toContain("Cost: 2 ascendancy points");
  });
});

describe("what the lists mean", () => {
  it("leave small passives out of a plain search and count, and say so", () => {
    const plain = tables.query({ table: "passives", where: [{ field: "text", op: "isEmpty" }] });
    expect(plain).toContain("Hammer");
    expect(plain).not.toContain("Small One");
    expect(plain).toContain("Left out:");
    expect(tables.query({ table: "passives", count: true })).toMatch(/: 4 rows/);
  });
  it("show them when the filter names a kind, a name or an ascendancy, and the whole ascendancy at once", () => {
    expect(tables.query({ table: "passives", where: [{ field: "kind", op: "equals", value: "small" }] })).toContain("Small One");
    expect(tables.query({ table: "passives", where: [{ field: "name", op: "equals", value: "Small Two" }] })).toContain("Small Two");
    const asc = tables.query({ table: "passives", where: [{ field: "ascendancy", op: "equals", value: "Smith" }] });
    for (const n of ["Forge Step", "Pick", "Pick Left", "Pick Right"]) expect(asc).toContain(n);
    expect(asc).toContain("4 rows");
  });
  it("never cuts an ascendancy at the usual 25", () => {
    const many = structuredClone(file) as GameTablesFile;
    many.tables.passives = Array.from({ length: 60 }, (_, i) => ({ name: `Node ${i}`, kind: "small", access: "normal", ascendancy: "Smith", class: "Alpha", text: "x", copies: 1 }));
    const text = new GameTables(many).query({ table: "passives", where: [{ field: "ascendancy", op: "equals", value: "Smith" }] });
    expect(text).toContain("60 rows");
    expect(text).toContain("Node 59");
    expect(text).not.toContain("INCOMPLETE");
  });
  it("says strongly that a cut list is not the whole story, and finds an exact name in another table", () => {
    const many = structuredClone(file) as GameTablesFile;
    many.tables.passives = Array.from({ length: 40 }, (_, i) => ({ name: `Node ${i}`, kind: "notable", access: "normal", ascendancy: null, class: null, text: "x", copies: 1 }));
    const cut = new GameTables(many).query({ table: "passives", where: [{ field: "kind", op: "equals", value: "notable" }] });
    expect(cut).toContain("INCOMPLETE LIST: 25 of 40");
    expect(cut).toMatch(/Do NOT conclude/);
    const wrongTable = tables.query({ table: "passives", where: [{ field: "name", op: "equals", value: "Rift Notable" }] });
    expect(wrongTable).toContain("exactly that name exists elsewhere: Rift Notable (in atlas_passives)");
  });
});

describe("the notes on passive results", () => {
  const f = structuredClone(file) as GameTablesFile;
  f.tables.passives.push(
    { name: "Jewel Socket", kind: "jewel socket", access: "normal", ascendancy: null, class: null, text: null, copies: 6 },
    { name: "Mute Notable", kind: "notable", access: "normal", ascendancy: null, class: null, text: null, copies: 1 },
    { name: "Option Text", kind: "choice option", access: "normal", ascendancy: "Smith", class: "Alpha", text: "Hits are Lucky", parent: "Pick", copies: 1 },
  );
  const t = new GameTables(f);
  it("counts only the kinds that should have text as missing it, and not the jewel sockets", () => {
    const text = t.query({ table: "passives", where: [{ field: "text", op: "contains", value: "Shock" }] });
    const before = tables.query({ table: "passives", where: [{ field: "text", op: "contains", value: "Shock" }] });
    const n = (s: string) => Number(/Incomplete: (\d+) of the (\d+)/.exec(s)![1]);
    // The made-up notable without text is one more; the six jewel sockets are none.
    expect(n(text)).toBe(n(before) + 1);
  });
  it("shows the choice of a choice option a text search returns", () => {
    const text = t.query({ table: "passives", where: [{ field: "text", op: "contains", value: "Lucky" }, { field: "kind", op: "equals", value: "choice option" }] });
    expect(text).toContain("parent");
    expect(text).toContain("Option Text | choice option");
    expect(text).toMatch(/Option Text .*\| Pick/);
  });
  it("keeps the note about small passives out of plain counts and groupings", () => {
    const kinds = /small passive|choice option|jewel socket/;
    expect(t.query({ table: "passives", count: true })).not.toMatch(kinds);
    expect(t.query({ table: "passives", where: [{ field: "access", op: "equals", value: "oracle only" }], count: true })).not.toMatch(kinds);
    expect(t.query({ table: "passives", group_by: "kind" })).not.toMatch(kinds);
    expect(t.query({ table: "passives", where: [{ field: "text", op: "contains", value: "Lucky" }] })).toMatch(kinds);
  });
});

describe("the atlas table", () => {
  it("has the text with its links resolved, the options a choice names and the connections", () => {
    const rows = Object.fromEntries(file.tables.atlas_passives.map((r) => [r.name, r]));
    expect(rows["Rift Notable"]).toMatchObject({ kind: "notable", subtree: "Breach", text: "More Breaches" });
    expect(rows["Pick a Bonus"]).toMatchObject({ choice: true, options: ["Pack Size", "Effectiveness", "Rarity"] });
    expect(rows["Rift Step"]!.connections).toEqual(["Breach start", "Rift Notable"]);
    expect(optionsFromText("Gain a thing")).toEqual([]);
  });
});

describe("routes", () => {
  const passive = new TreeRoutes(file.trees!.passive as StoredTree, nameKey);
  it("counts the shortest route from a class start, with the names on the way", () => {
    const r = passive.route("Alpha", "Anvil").route!;
    expect(r.steps.map((n) => n.name)).toEqual(["Small One", "Small Two", "Hammer", "Small Three", "Anvil"]);
    expect(tables.query({ route: { from: "Alpha", to: "Anvil" } })).toContain("counting the target: 5");
    expect(tables.query({ route: { from: "Beta", to: "Anvil" } })).toContain("counting the target: 4");
  });
  it("starts an ascendancy route at the ascendancy's start and doesn't walk through ascendancy passives from the main tree", () => {
    const r = passive.route("Alpha", "Pick Left").route!;
    expect(r.ascendancy).toBe("Smith");
    expect(r.steps.map((n) => n.name)).toEqual(["Forge Step", "Pick", "Pick Left"]);
    expect(passive.route("Forge Step", "Hammer").why).toMatch(/ascendancy passive/);
    expect(passive.nearest("Hammer", 5).found.map((f) => f.node.name)).not.toContain("Pick");
  });
  it("counts a free passive as no point, lists it marked free, and routes at the lowest cost", () => {
    const r = passive.route("Alpha", "Pick Left").route!;
    expect(r.steps.map((n) => [n.name, n.free])).toEqual([["Forge Step", false], ["Pick", false], ["Pick Left", true]]);
    expect(r.points).toBe(2);
    const text = tables.query({ route: { from: "Alpha", to: "Pick Left" } });
    expect(text).toContain("counting the target: 2 (3 passives, 1 of them free)");
    expect(text).toContain("Pick Left (choice option, Smith, free: costs no point)");
    // A notable that is an option but isn't flagged free still costs its point (Path of Building leaves out only the flagged ones).
    expect(passive.route("Alpha", "Pick Right").route!.points).toBe(3);
    // Near counts points the same way: the free option is at distance 0 from the choice.
    expect(passive.nearest("Pick", 5).found.map((f) => [f.node.name, f.distance])).toEqual([["Pick Right", 1]]);
  });
  it("routes to an ascendancy passive from its ascendancy's start with no from, and a name lookup says what it costs", () => {
    expect(tables.query({ route: { to: "Pick" } })).toContain("Ascendancy points to spend in Smith, counting the target: 2");
    const lookup = tables.query({ table: "passives", name: "Pick Left" });
    expect(lookup).toContain("Pick Left (passives, option of Pick)");
    expect(lookup).toContain("Cost: 2 ascendancy points from the Smith start");
    expect(lookup).toContain("Pick Left (free)");
    // A main-tree notable has a cost once the class is known.
    expect(tables.query({ table: "passives", name: "Hammer" }, { playerClasses: ["Alpha"] })).toContain("Cost: 3 passive points from the Alpha start");
    expect(tables.query({ table: "passives", name: "Hammer" })).not.toContain("Cost:");
  });
  it("shows the choice of an option whatever fields are asked for", () => {
    const text = tables.query({ table: "passives", where: [{ field: "kind", op: "equals", value: "choice option" }], fields: ["name", "text"] });
    expect(text).toMatch(/\(option of /);
  });
  it("leaves Oracle-only passives out unless the player is an Oracle", () => {
    expect(passive.route("Beta", "Oracle's Gift").why).toMatch(/Oracle only/);
    expect(passive.route("Beta", "Oracle's Gift", { oracle: true }).route!.steps.length).toBe(3);
    expect(tables.query({ route: { from: "Beta", to: "Oracle's Gift" } })).toContain("Oracle only");
  });
  it("finds the nearest notables and keystones with their distance", () => {
    const near = passive.nearest("Small Two", 5);
    expect(near.found.map((f) => [f.node.name, f.distance])).toEqual([["Hammer", 1], ["Anvil", 3]]);
    expect(tables.query({ near: "Small Two" })).toContain("1 point: Hammer");
  });
  it("says the player's own passives aren't known, and that a name that isn't there isn't", () => {
    expect(tables.query({ route: { from: "Alpha", to: "Anvil" } })).toContain("player's own allocated passives aren't known");
    expect(tables.query({ route: { from: "Alpha", to: "Reverse Transcription" } })).toContain('No passive is named "Reverse Transcription"');
  });
  it("routes over the atlas from its subtree's start, and across no start of another subtree", () => {
    const text = tables.query({ route: { to: "Pick a Bonus" } });
    expect(text).toContain("atlas tree route from Breach to Pick a Bonus");
    expect(text).toContain("counting the target: 3");
    expect(tables.query({ near: "Rift Step", tree: "atlas" })).toContain("1 point: Rift Notable");
  });
});

describe("the first search and items", () => {
  const withItem = new GameTables(mini as unknown as GameTablesFile);
  it("finds an item held (its name is in the item text, not the question) with the definitions of the terms it links to, whole", () => {
    const text = "Item Class: Stackable Currency\nRarity: Currency\nIncurable Hide\n--------\nApplies a Greater Forgemark in place of a modifier\non an Armour or Belt";
    const ctx = withItem.contextFor("what would this do to my gloves?", { itemTexts: [text] })!;
    expect(ctx.entries.map((e) => e.name)).toEqual(["Incurable Hide"]);
    expect(ctx.text).toContain("Forgemarks: Forgemarks are unfinished modifiers");
    expect(ctx.text).toContain("Minimum Modifier Level of 35");
    expect(ctx.text).toContain("the game's own text, which is right where a wiki page differs");
  });
  it("keeps the item and its terms for a follow-up that doesn't name it", () => {
    const ctx = withItem.contextFor("Doesn't it replace the life modifier?", { prior: ["what does Incurable Hide do to my gloves?"] })!;
    expect(ctx.text).toContain("Incurable Hide");
    expect(ctx.text).toContain("cannot Forgemark an item that already has a Fractured Modifier");
  });
  it("finds a passive and an atlas node by a bare name", () => {
    expect(tables.contextFor("Pick Left")?.text).toContain("Pick Left");
    expect(tables.contextFor("Rift Notable")?.text).toContain("atlas notable, Breach subtree");
  });
  it("doesn't bring up small passives named in passing", () => {
    expect(tables.contextFor("my small one is fine")).toBeUndefined();
  });
});

const dir = new URL("../../../data/", import.meta.url);
const real = existsSync(new URL("game-tables.json", dir)) && (JSON.parse(readFileSync(new URL("game-tables.json", dir), "utf8")) as GameTablesFile).trees !== undefined;
if (real) describe("the real trees", () => {
  const f = JSON.parse(readFileSync(new URL("game-tables.json", dir), "utf8")) as GameTablesFile;
  const real = new GameTables(f);
  it("has Vaal Artefacts with its effect, under its choice, and every Master at Arms passive in one answer", () => {
    expect(real.query({ table: "passives", name: "Vaal Artefacts" })).toContain("Life Leech recovers based on your Fire damage as well as Physical damage");
    const asc = real.query({ table: "passives", where: [{ field: "ascendancy", op: "equals", value: "Master at Arms" }] });
    expect(asc).toContain("44 rows");
    expect(real.query({ route: { from: "Duelist", to: "Vaal Artefacts" } })).toContain("counting the target: 4 (5 passives, 1 of them free)");
    expect(real.query({ route: { from: "Duelist", to: "Weapon Mastery: Malice" } })).toContain("counting the target: 2 (3 passives, 1 of them free)");
    for (const n of ["Vaal Artefacts", "Karui Artefacts", "Maraketh Artefacts", "Warband: Training", "Weapon Mastery: Malice"]) expect(asc).toContain(n);
    expect(asc).not.toContain("INCOMPLETE");
    // The three warbands picked at Lessons in War, and the twelve passives they reveal.
    expect(f.tables.passives.find((r) => r.name === "Lessons in War")!.options).toHaveLength(15);
    expect(f.tables.passives.find((r) => r.name === "Redblade")).toMatchObject({ parent: "Lessons in War", text: expect.stringContaining("Grants Skill") });
    expect(real.query({ route: { from: "Duelist", to: "Redblade" } })).toContain("Redblade is picked at Lessons in War");
  });
  it("keeps the notable and keystone counts the evals expect", () => {
    expect(real.countWhere("passives", [{ field: "kind", op: "equals", value: "keystone" }])).toBe(38);
    expect(real.countWhere("passives", [{ field: "access", op: "equals", value: "oracle only" }])).toBe(43);
    expect(real.countWhere("passives", [{ field: "access", op: "equals", value: "off the tree" }])).toBe(17);
  });
  it("has the whole atlas, reachable from its seven starts, and no Pathkeepers or Reverse Transcription", () => {
    expect(f.tables.atlas_passives.length).toBeGreaterThan(150);
    expect(f.trees!.atlas!.nodes.length).toBe(281);
    const names = new Set(f.tables.atlas_passives.map((r) => String(r.name)));
    expect(names.has("Pathkeepers")).toBe(false);
    expect(names.has("Reverse Transcription")).toBe(false);
    expect(real.query({ route: { to: "Strategic Advantage" } })).toContain("counting the target: 2");
  });
  it("has hand-checked distances", () => {
    // Counted independently over the export's connections (scratch script in the PR): Witch to Chaos Inoculation 16, Duelist to Strike Fast 18, Ranger to Perfectly Placed Knife 15.
    expect(real.query({ route: { from: "Witch", to: "Chaos Inoculation" } })).toContain("counting the target: 16");
    expect(real.query({ route: { from: "Duelist", to: "Strike Fast" } })).toContain("counting the target: 18");
    expect(real.query({ route: { from: "Ranger", to: "Perfectly Placed Knife" } })).toContain("counting the target: 15");
  });
  it("has the item with its linked terms resolved to keyword rows", () => {
    const item = f.tables.items.find((r) => r.name === "Incurable Hide")!;
    expect(item.keywords).toContain("Forgemarks");
    expect(real.contextFor("what does this do?", { itemTexts: ["Incurable Hide\n--------\nApplies a Greater Forgemark in place of a modifier"] })?.text).toContain("Greater Forgemarks transform into Fractured Modifiers with a Minimum Modifier Level of 35");
  });
});

describe("class starts shared by two classes", () => {
  const rawShared = (): RawTree => ({
    passives: {
      1: node(1, "WITCH"), 2: node(2, "RANGER"), 3: node(3, "Step"), 4: node(4, "Gem", { is_notable: true }),
      30: node(30, "Necro", { is_ascendancy_starting_node: true, ascendancy: "Witch3" }),
      31: node(31, "Storm", { is_ascendancy_starting_node: true, ascendancy: "Sorceress1" }),
      32: node(32, "Dead", { is_ascendancy_starting_node: true, ascendancy: "Ranger1" }),
    } as never,
    groups: [group([1, [3, 30, 31]], [3, [4]], [4, []], [2, [32]], [30, []], [31, []], [32, []])] as never,
    roots: [1, 2],
  });
  const classOf = (id: string): string | undefined => ({ Witch3: "Witch", Sorceress1: "Sorceress", Ranger1: "Ranger" })[id];
  it("lists every class that hangs off a start, so a Sorceress starts where the Witch does", async () => {
    const { rootNames } = await import("./treeTables");
    const roots = rootNames(rawShared(), classOf);
    expect(roots).toEqual([
      { hash: 1, name: "Witch", classes: ["Witch", "Sorceress"] },
      { hash: 2, name: "Ranger", classes: ["Ranger"] },
    ]);
    const routes = new TreeRoutes({ roots, nodes: [[1, "Witch", "small", "", 0, [3]], [3, "Step", "small", "", 0, [1, 4]], [4, "Gem", "notable", "", 0, [3]]] }, nameKey);
    expect(routes.rootNamed("Sorceress")?.hash).toBe(1);
    expect(routes.route("Sorceress", "Gem").route?.points).toBe(2);
    expect(routes.rootNamed("Monk")).toBeUndefined();
  });
});
