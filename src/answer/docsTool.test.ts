import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GameDataIndex } from "../engine/data/gamedata";
import type { GameTablesFile } from "../engine/data/tables";
import { GameTables } from "../engine/data/tablesQuery";
import type { BaseItem, GameData } from "../engine/data/types";
import { attributeKey, computeDoc, failed, fill, normalizeDocs, type Doc } from "../engine/docs";
import mini from "../engine/testdata/mini-game-tables.json";
import { DOC_TOOL, runDocTool, type DocBackend } from "./docsTool";
import { answer, finishAnswer, withMarkers } from "./pipeline";
import { systemPromptFor } from "./prompt";
import { ScriptedProvider } from "./providers/scripted";
import { makeToolRunner, toolsFor } from "./tools";

const body = (name: string, tag: string, level: number, props: BaseItem["props"], req: Partial<BaseItem["requirements"]> = {}, extra: string[] = []): BaseItem => ({
  name,
  itemClass: "Body Armour",
  tags: [tag, "body_armour", "armour", "default", ...extra],
  dropLevel: level,
  requirements: { level, str: 0, dex: 0, int: 0, ...req },
  props,
  implicits: [],
});

const DATA: GameData = {
  gameVersion: "9.9.9.9",
  source: "test",
  builtAt: "",
  implicits: {},
  mods: [],
  bases: [
    body("Rusted Cuirass", "str_armour", 1, { armour: 45 }),
    body("Fur Plate", "str_armour", 4, { armour: 66 }, { str: 10 }),
    body("Chain Mail", "str_dex_armour", 1, { armour: 25, evasion: 16 }),
    body("Rogue Armour", "str_dex_armour", 11, { armour: 63, evasion: 53 }, { str: 13, dex: 13 }),
    body("Leather Vest", "dex_armour", 1, { evasion: 40 }),
    body("Hermit Garb", "dex_int_armour", 1, { evasion: 16, energyShield: 16 }),
    body("Plain Robe", "int_armour", 1, { energyShield: 30 }),
    body("Runeforged Plate", "str_armour", 30, { armour: 200 }, {}, ["runeforged"]),
    body("Warlord Plate", "str_armour", 80, { armour: 600 }, { str: 121 }),
    { name: "Iron Sword", itemClass: "One Hand Sword", tags: ["sword", "weapon", "default"], dropLevel: 5, requirements: { level: 5, str: 8, dex: 8, int: 0 }, props: { physMin: 6, physMax: 9, attackTime: 645, crit: 500 }, implicits: [] },
    { name: "Ruby Ring", itemClass: "Ring", tags: ["ring", "default"], dropLevel: 8, requirements: { level: 0, str: 0, dex: 0, int: 0 }, props: {}, implicits: [] },
  ],
};
const index = new GameDataIndex(DATA);
const tables = new GameTables(mini as unknown as GameTablesFile);

function backend(start: Doc[] = []): DocBackend & { saved: Doc[] } {
  const b = {
    saved: start,
    docs: () => b.saved,
    save: (d: Doc[]) => void (b.saved = d),
    index,
    tables,
    touched: new Set<string>(),
  };
  return b;
}
const knight = { action: "create", title: "Normal body armour", fill: { source: "bases", item_class: "Body Armour", first: ["Strength", "Strength/Dexterity"] } };

describe("rows from the game data", () => {
  it("lists every base of a class, Strength first and Strength/Dexterity next, then the rest, by level inside a group", () => {
    const r = fill({ index }, knight.fill);
    if (failed(r)) throw new Error(r.error);
    expect(r.columns.map((c) => c.name)).toEqual(["Name", "Level", "Type", "Armour", "Evasion", "ES"]);
    expect(r.rows.map((x) => x.Name)).toEqual(["Rusted Cuirass", "Fur Plate", "Warlord Plate", "Chain Mail", "Rogue Armour", "Leather Vest", "Hermit Garb", "Plain Robe"]);
    expect(r.rows.map((x) => x.Type)).toEqual(["Strength", "Strength", "Strength", "Strength/Dexterity", "Strength/Dexterity", "Dexterity", "Dexterity/Intelligence", "Intelligence"]);
    expect(r.rows[1]).toMatchObject({ Level: 4, Armour: 66, Evasion: null, ES: null });
    expect(r.note).toMatch(/8 Body Armour bases \(runeforged left out/);
    expect(r.note).toMatch(/Strength 3, Strength\/Dexterity 2/);
    expect(r.source).toBe("Game data 9.9.9.9");
    expect(r.copyColumn).toBe("Name");
    expect(r.groupColumn).toBe("Type");
  });

  it("keeps the asked attributes and levels, and understands how a player says them", () => {
    const only = fill({ index }, { source: "bases", item_class: "body armours", attributes: ["str", "str/dex"], max_level: 10 });
    if (failed(only)) throw new Error(only.error);
    expect(only.rows.map((x) => x.Name)).toEqual(["Rusted Cuirass", "Fur Plate", "Chain Mail"]);
    expect(["Strength", "str dex", "Str_Dex armour", "Dexterity/Intelligence", "int", "all three"].map(attributeKey)).toEqual(["str", "str_dex", "str_dex", "dex_int", "int", "str_dex_int"]);
    expect(attributeKey("heavy")).toBeUndefined();
  });

  it("takes a weapon's attributes from what it requires, and shows its own columns", () => {
    const r = fill({ index }, { source: "bases", item_class: "One Hand Sword" });
    if (failed(r)) throw new Error(r.error);
    expect(r.columns.map((c) => c.name)).toEqual(["Name", "Level", "Type", "Damage", "Attacks/s", "Crit %"]);
    expect(r.rows[0]).toMatchObject({ Name: "Iron Sword", Type: "Strength/Dexterity", Damage: "6-9", "Attacks/s": 1.55, "Crit %": 5 });
    const ring = fill({ index }, { source: "bases", item_class: "Ring", columns: ["name", "type"] });
    if (failed(ring)) throw new Error(ring.error);
    expect(ring.rows).toEqual([{ Name: "Ruby Ring", Type: "None" }]);
  });

  it("refuses with the choices when it can't", () => {
    const err = (input: unknown, b = { index, tables }): string => {
      const r = fill(b, input);
      return failed(r) ? r.error : "";
    };
    expect(err({ source: "bases" })).toMatch(/item_class is required. Classes: .*Body Armour/);
    expect(err({ source: "bases", item_class: "Hat" })).toMatch(/Unknown item_class "Hat"/);
    expect(err({ source: "bases", item_class: "Body Armour", attributes: ["heavy"] })).toMatch(/not an attribute/);
    expect(err({ source: "bases", item_class: "Body Armour", min_level: 99 })).toMatch(/No Body Armour base matches/);
    expect(err({ source: "bases", item_class: "Body Armour", columns: ["weight"] })).toMatch(/Unknown base column "weight"/);
    expect(err({ source: "magic" })).toMatch(/fill.source must be/);
    expect(err({ source: "bases", item_class: "Ring" }, { index: undefined as never, tables })).toMatch(/isn't loaded/);
    expect(err({ source: "table", table: "nope" })).toMatch(/Unknown|unknown/);
  });

  it("fills from a game data table, with the query's own checks", () => {
    const r = fill({ tables }, { source: "table", table: "areas", where: [{ field: "act", op: "equals", value: 1 }], fields: ["name", "level", "waypoint"], sort: "-level", limit: 5 });
    if (failed(r)) throw new Error(r.error);
    expect(r.columns).toEqual([{ name: "Name", type: "text" }, { name: "Level", type: "number" }, { name: "Waypoint", type: "text" }]);
    expect(r.rows.length).toBeLessThanOrEqual(5);
    expect(r.rows.length).toBeGreaterThan(0);
    const levels = r.rows.map((x) => x.Level as number);
    expect(levels).toEqual([...levels].sort((a, b) => b - a));
    expect(r.source).toBe(`Game data ${tables.gameVersion}`);
    const bad = fill({ tables }, { source: "table", table: "areas", fields: ["nonsense"] });
    expect(failed(bad) && bad.error).toMatch(/no field "nonsense"/);
    const badWhere = fill({ tables }, { source: "table", table: "areas", where: [{ field: "nonsense", op: "equals", value: 1 }] });
    expect(failed(badWhere) && badWhere.error).toMatch(/nonsense/);
  });
});

describe("the document tool", () => {
  it("is offered only when asked for, and the prompt carries its rules with it", () => {
    expect(toolsFor(true, true).map((t) => t.name)).not.toContain("document");
    expect(toolsFor(true, true, false, false, true).map((t) => t.name)).toContain("document");
    expect(DOC_TOOL.parameters.required).toEqual(["action"]);
    expect(systemPromptFor(true, true, false, false, false, true)).toContain("Documents. For a long list");
    expect(systemPromptFor(true, true)).not.toContain("Documents. For");
  });

  it("creates a list from the game data, keeps it, and tells the model where it goes", () => {
    const b = backend();
    const text = runDocTool(b, knight);
    expect(text).toContain('Created d1 "Normal body armour": 8 rows, 7 columns.');
    expect(text).toContain("The rows come from the game data: 8 Body Armour bases");
    expect(text).toContain("Put [[doc:d1]] alone on its own line");
    expect(text).toContain("Never list its rows");
    expect(b.saved).toHaveLength(1);
    expect(b.saved[0]).toMatchObject({ id: "d1", kind: "list", copyColumn: "Name", source: "Game data 9.9.9.9" });
    expect(b.saved[0]!.columns[0]).toEqual({ name: "Done", type: "check" });
    expect(b.saved[0]!.rows).toHaveLength(8);
    expect([...b.touched]).toEqual(["d1"]);
  });

  it("makes a sheet with formulas, computed in code", () => {
    const b = backend();
    runDocTool(b, {
      action: "create",
      title: "Budget",
      kind: "sheet",
      columns: ["Item", { name: "Qty", type: "number" }, { name: "Price", type: "number" }, { name: "Cost", formula: "=Qty*Price", footer: "=SUM(Cost)" }],
      rows: [{ Item: "Orb", Qty: 3, Price: 2.5 }, { Item: "Rune", Qty: 4, Price: 10 }],
    });
    const d = b.saved[0]!;
    expect(d.columns.some((c) => c.type === "check")).toBe(false);
    expect(d.copyColumn).toBeUndefined();
    expect(computeDoc(d).footer[3]).toBe(47.5);
    const read = runDocTool(b, { action: "read", doc: "d1" });
    expect(read).toContain("Cost [number] (each row: =Qty*Price) (footer: =SUM(Cost) = 47.5)");
  });

  it("updates the same document: ticks seen by the model, rows removed, more added from the data", () => {
    const b = backend();
    runDocTool(b, knight);
    b.saved = JSON.parse(JSON.stringify(b.saved)).map((d: Doc) => ({ ...d, rows: d.rows.map((r, i) => (i === 0 || i === 3 ? { ...r, cells: [true, ...r.cells.slice(1)] } : r)) }));
    expect(runDocTool(b, { action: "read", doc: "d1", only: "checked" })).toMatch(/2 ticked.*\nColumns.*\nr1 \[x\] Rusted Cuirass.*\nr4 \[x\] Chain Mail/s);
    const gone = runDocTool(b, { action: "update", doc: "d1", remove_checked: true });
    expect(gone).toContain("removed 2 ticked rows");
    expect(b.saved[0]!.rows).toHaveLength(6);
    const more = runDocTool(b, { action: "update", doc: "d1", fill: { source: "bases", item_class: "Body Armour" } });
    expect(more).toContain("added 2 rows from the game data (6 already there)");
    expect(b.saved).toHaveLength(1);
    expect(b.saved[0]!.rows).toHaveLength(8);
  });

  it("turns a bad call into a message the model can act on", () => {
    const b = backend();
    const err = (input: Record<string, unknown>): string => {
      try {
        runDocTool(b, input);
        return "";
      } catch (e) {
        return (e as Error).message;
      }
    };
    expect(err({ action: "explode" })).toMatch(/action must be/);
    expect(err({ action: "update" })).toMatch(/"doc" is required/);
    expect(err({ action: "update", doc: "d3", title: "x" })).toMatch(/No document d3/);
    expect(err({ action: "read", doc: "d3" })).toMatch(/No document d3/);
    expect(err({ action: "create", title: "x", kind: "list" })).toMatch(/at least one column/);
    expect(err({ action: "create", title: "x", fill: { source: "bases", item_class: "Hat" } })).toMatch(/Unknown item_class/);
    expect(err({ action: "create", title: "x", columns: "A" })).toMatch(/list of column names/);
    expect(runDocTool(b, { action: "read" })).toMatch(/no documents yet/);
    expect(b.saved).toEqual([]);
    expect(runDocTool(b, { ...knight, check: false })).toContain("Created d1");
    expect(b.saved[0]!.columns.some((c) => c.type === "check")).toBe(false);
    expect(runDocTool(b, { action: "delete", doc: "d1" })).toContain("Deleted d1");
    expect(b.saved).toEqual([]);
  });

  it("runs through the tool runner, and refuses without a backend", async () => {
    const b = backend();
    const run = makeToolRunner({ wiki: {} as never, rates: {} as never, docs: b });
    expect(await run({ id: "1", name: "document", input: knight })).toContain("Created d1");
    await expect(makeToolRunner({ wiki: {} as never, rates: {} as never })({ id: "1", name: "document", input: knight })).rejects.toThrow(/aren't available/);
  });
});

describe("a document in an answer", () => {
  it("resolves the marker to the thread's document, and drops one that doesn't exist", () => {
    const dropped: string[] = [];
    const done = finishAnswer("**Done.**\n\n[[doc:d1]]\n\n[[doc:d9]]", undefined, (m) => dropped.push(m), [], undefined, undefined, undefined, new Set(["d1"]));
    expect(done.components).toEqual({ "doc:d1": { type: "doc", id: "d1" } });
    expect(dropped).toEqual(["doc:d9"]);
    expect(finishAnswer("[[doc:d1]]", undefined).components).toEqual({});
  });

  it("puts the marker of a document the model changed in the answer when it left it out", () => {
    expect(withMarkers("**Done.**", ["doc:d1"])).toBe("**Done.**\n\n[[doc:d1]]");
    expect(withMarkers("**Done.**\n\n[[doc:d1]]\n\nOne line.", ["doc:d1"])).toBe("**Done.**\n\n[[doc:d1]]\n\nOne line.");
    expect(withMarkers("**Done.**\n\nSources: Game data", ["doc:d1", "doc:d2"])).toBe("**Done.**\n\n[[doc:d1]]\n[[doc:d2]]\n\nSources: Game data");
    expect(withMarkers("**Done.**", [])).toBe("**Done.**");
  });

  it("runs the whole answer: the model calls the tool, the answer places the document, and the next question sees its state", async () => {
    const b = backend();
    const provider = new ScriptedProvider([
      { text: "", toolCalls: [{ id: "t1", name: "document", input: knight }] },
      { text: "**All 8 body armour bases, Strength first.**\n\nTick the ones you have checked." },
    ]);
    const first = await answer({
      provider,
      run: makeToolRunner({ wiki: {} as never, rates: {} as never, docs: b }),
      tools: toolsFor(false, false, false, false, true),
      history: [],
      question: "what are all the normal body armour bases for a knight look",
      documents: { state: "", ids: () => b.saved.map((d) => d.id), touched: () => [...b.touched] },
    });
    expect(first.text).toContain("[[doc:d1]]");
    expect(first.components).toEqual({ "doc:d1": { type: "doc", id: "d1" } });
    expect(provider.requests[0]!.system).toContain("Documents. For a long list");
    expect(provider.requests[0]!.tools.map((t) => t.name)).toContain("document");

    b.saved = b.saved.map((d) => ({ ...d, rows: d.rows.map((r, i) => (i === 2 ? { ...r, cells: [true, ...r.cells.slice(1)] } : r)) }));
    const second = new ScriptedProvider([{ text: "**You have ticked Warlord Plate.**" }]);
    const { stateForModel } = await import("../engine/docs");
    await answer({
      provider: second,
      run: async () => "",
      tools: toolsFor(false, false, false, false, true),
      history: [],
      question: "which ones have I looked at?",
      documents: { state: stateForModel(b.saved), ids: () => b.saved.map((d) => d.id), touched: () => [] },
    });
    const last = second.requests[0]!.messages.at(-1)!;
    expect(last.role === "user" && last.text).toMatch(/^<documents>\nd1 "Normal body armour" \(list, 8 rows, 1 ticked in "Done"/);
    expect(last.role === "user" && last.text).toContain("Question: which ones have I looked at?");
  });

  it("round-trips a saved document through the loader", () => {
    const b = backend();
    runDocTool(b, knight);
    expect(normalizeDocs(JSON.parse(JSON.stringify(b.saved)))).toEqual(b.saved);
  });
});

const dir = new URL("../../data/", import.meta.url);
describe.skipIf(!existsSync(new URL("game-data.json", dir)))("with the real data", () => {
  // The body runs even when the suite is skipped (CI has no data/), so read only when the file is there.
  const file = new URL("game-data.json", dir);
  const real = existsSync(file) ? new GameDataIndex(JSON.parse(readFileSync(file, "utf8")) as GameData) : (undefined as unknown as GameDataIndex);
  it("lists every body armour base, Strength then Strength/Dexterity first", () => {
    const r = fill({ index: real }, knight.fill);
    if (failed(r)) throw new Error(r.error);
    const types = r.rows.map((x) => x.Type);
    const strEnd = types.lastIndexOf("Strength");
    const sdStart = types.indexOf("Strength/Dexterity");
    expect(types.indexOf("Strength")).toBe(0);
    expect(sdStart).toBe(strEnd + 1);
    expect(types.lastIndexOf("Strength/Dexterity")).toBeLessThan(types.indexOf("Dexterity"));
    expect(r.rows.length).toBeGreaterThan(140);
    expect(new Set(r.rows.map((x) => x.Name)).size).toBe(r.rows.length);
    expect(r.rows.map((x) => x.Name)).toContain("Rusted Cuirass");
    expect(r.rows.map((x) => String(x.Name))).not.toContain("Runeforged");
  });
});
