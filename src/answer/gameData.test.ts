import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { GameTablesFile } from "../engine/data/tables";
import { GameTables } from "../engine/data/tablesQuery";
import { GEM_BLOODIED_BLADE } from "../engine/gem/fixtures";
import { addSupport, emptyProfile, saveSkill } from "../engine/profile";
import mini from "../engine/testdata/mini-game-tables.json";
import { splitSources } from "../engine/wiki/lookup";
import { gameDataContextFor, loadGameTables } from "./knowledge";
import { answer, finishAnswer } from "./pipeline";
import { buildMessages, systemPromptFor } from "./prompt";
import { ScriptedProvider } from "./providers/scripted";
import { GAME_DATA_TOOL, makeToolRunner, REPLACED_WIKI_TABLES, toolsFor, TOOLS } from "./tools";

const tables = new GameTables(mini as unknown as GameTablesFile);
const wiki = { table: async () => "wiki rows", tableFields: async () => "fields", search: async () => "found", page: async () => "page" } as never;
const rates = {} as never;

describe("the tools the model is offered", () => {
  it("adds query_game_data and drops the wiki tables it replaces, only when the game tables are there", () => {
    expect(TOOLS.map((t) => t.name)).not.toContain("query_game_data");
    const names = toolsFor(true).map((t) => t.name);
    expect(names).toEqual(["search_wiki", "read_wiki_page", "query_wiki_table", "list_table_fields", "query_game_data", "currency_rate", "search_patch_notes"]);
    const wikiTable = toolsFor(true).find((t) => t.name === "query_wiki_table")!;
    const offered = (wikiTable.parameters.properties.table as { enum: string[] }).enum;
    for (const gone of Object.keys(REPLACED_WIKI_TABLES)) expect(offered).not.toContain(gone);
    expect(offered).toContain("passive_skills");
    expect((toolsFor(false).find((t) => t.name === "query_wiki_table")!.parameters.properties.table as { enum: string[] }).enum).toContain("areas");
  });

  it("describes every table and field to the model from the same definitions the data uses", () => {
    expect(GAME_DATA_TOOL.description).toContain("- areas:");
    expect(GAME_DATA_TOOL.description).toContain("recommendedSupports (list:");
    expect(GAME_DATA_TOOL.description).toContain("never count rows yourself");
    expect(GAME_DATA_TOOL.description.length).toBeLessThan(9000);
  });
});

describe("running the game data tool", () => {
  const run = makeToolRunner({ wiki, rates, tables });
  const call = (input: Record<string, unknown>) => run({ id: "1", name: "query_game_data", input });

  it("counts, groups and looks up, and says which version it is", async () => {
    expect(await call({ table: "areas", where: [{ field: "town", op: "isTrue" }], count: true })).toBe("Game data 1.0.0.4 - areas where town is true: 7 rows (of 136 in the table)");
    expect(await call({ table: "skills", name: "efficiency 2" })).toContain("Supported Skills have 40% less Cost");
  });

  it("accepts the loose shapes a model sends: one condition, fields as a string", async () => {
    const text = await call({ table: "areas", where: { field: "act", op: "equals", value: 5 }, fields: "name, level", limit: 2 });
    expect(text).toContain("name | level");
    expect(text).toMatch(/showing the first 2/);
  });

  it("turns a wrong call into a message the model can act on", async () => {
    await expect(call({ table: "areas", where: "act=5" })).rejects.toThrow(/where must be a list/);
    await expect(call({ table: "areas", where: [{ field: "act", op: "=", value: 5 }] })).rejects.toThrow(/Unknown op "="\. Ops: equals, contains/);
    await expect(call({ table: "skill" })).rejects.toThrow(/Unknown table "skill"\. Tables: areas, skills/);
    await expect(makeToolRunner({ wiki, rates })({ id: "1", name: "query_game_data", input: { table: "areas" } })).rejects.toThrow(/isn't available on this PC/);
  });

  it("turns away the wiki tables the data replaces, but only when the tables are loaded", async () => {
    await expect(run({ id: "1", name: "query_wiki_table", input: { table: "areas", fields: "name" } })).rejects.toThrow(/out of date\. Use query_game_data with table "areas"/);
    await expect(run({ id: "1", name: "list_table_fields", input: { table: "skill_gems" } })).rejects.toThrow(/table "skills"/);
    expect(await run({ id: "1", name: "query_wiki_table", input: { table: "passive_skills", fields: "name" } })).toBe("wiki rows");
    expect(await makeToolRunner({ wiki, rates })({ id: "1", name: "query_wiki_table", input: { table: "areas", fields: "name" } })).toBe("wiki rows");
  });

  it("says what the player has saved of a skill and which recommended supports are left", async () => {
    let profile = saveSkill(emptyProfile(), GEM_BLOODIED_BLADE, 1).profile;
    profile = addSupport(profile, "Bloodied Blade", "Brutality II", 1);
    const withProfile = makeToolRunner({ wiki, rates, tables, profile: () => profile });
    const text = await withProfile({ id: "1", name: "query_game_data", input: { table: "skills", name: "bloodied blade" } });
    expect(text).toContain("The player's saved Bloodied Blade: 4 support sockets, 1 used (Brutality II), 3 free.");
    expect(text).toMatch(/Recommended and not in it yet: Rapid Attacks I, Vampirism, Open Wound, Overchannel/);
    expect(await call({ table: "skills", name: "bloodied blade" })).not.toContain("saved");
  });
});

describe("the first search and the prompt", () => {
  it("puts game data entries in the message, with the version, and leaves the block out when nothing matches", () => {
    const ctx = gameDataContextFor(tables, "what does brutality 2 do")!;
    const text = (buildMessages({ history: [], question: "q", gameData: { text: ctx.text, version: ctx.version } }).at(-1) as { text: string }).text;
    expect(text).toContain("Entries from the game data (version 1.0.0.4) whose names are in this question:\n<gamedata>\n- Brutality II (support gem");
    expect(text).toMatch(/<\/gamedata>\n\nQuestion: q$/);
    expect((buildMessages({ history: [], question: "q" }).at(-1) as { text: string }).text).not.toContain("gamedata");
    expect(gameDataContextFor(undefined, "brutality")).toBeUndefined();
  });

  it("sends the model to the game data first when it has the tool, and keeps the old prompt when it doesn't", () => {
    const withData = systemPromptFor(true);
    expect(withData).toContain("The game data (query_game_data) is the game's own current data");
    expect(withData).toContain("When the wiki and the game data disagree about a fact, the game data wins");
    expect(withData).toContain("not a measured best");
    expect(withData).toContain('write "Game data"');
    expect(withData).toContain("always use currency_rate");
    const without = systemPromptFor(false);
    expect(without).not.toContain("query_game_data");
    expect(without).toContain("query the table, list the rows and count them");
  });
});

describe("answering with the game data", () => {
  it("offers the tool and its prompt, and shows a Game data source with the version and no link", async () => {
    const provider = new ScriptedProvider([
      { toolCalls: [{ name: "query_game_data", input: { table: "areas", where: [{ field: "town", op: "isTrue" }], count: true } }], usage: { input: 10, output: 1 } },
      { text: "**7 towns.**\n\n- One per act and the endgame hub.\n\nSources: Game data; Waypoint", usage: { input: 12, output: 5 } },
    ]);
    const seen: string[] = [];
    const r = await answer({ provider, tools: toolsFor(true), run: makeToolRunner({ wiki, rates, tables }), gameDataVersion: tables.gameVersion, history: [], question: "how many towns", onLookup: (l) => seen.push(l) });
    expect(seen).toEqual(["Checking the game data (areas)"]);
    expect(provider.requests[0]!.system).toBe(systemPromptFor(true));
    expect(provider.requests[0]!.tools.map((t) => t.name)).toContain("query_game_data");
    expect(r.sources).toEqual([
      { title: "Game data 1.0.0.4", url: "" },
      { title: "Waypoint", url: expect.stringContaining("poe2wiki.net") },
    ]);
    expect(r.lookups[0]!.output).toContain("7 rows");
  });

  it("names the game data without a version when it doesn't know it, and never invents a link for it", () => {
    // A table the game data replaced means the game data; without the tables it is still the wiki's.
    expect(finishAnswer("**x**\n\nData: areas", undefined, undefined, [], undefined, "1.0.0.4").sources).toEqual([{ title: "Game data 1.0.0.4", url: "" }]);
    expect(finishAnswer("**x**\n\nData: areas", undefined).sources[0]!.url).toContain("CargoTables/areas");
    expect(finishAnswer("**x**\n\nSources: the game data", undefined).sources).toEqual([{ title: "Game data", url: "" }]);
    // A version the model wrote is its own guess: the app shows its own, or none.
    expect(finishAnswer("**x**\n\nSources: Game data 1.0.0.9", undefined).sources).toEqual([{ title: "Game data", url: "" }]);
    expect(finishAnswer("**x**\n\nSources: Game data", undefined, undefined, [], undefined, "1.0.0.4").sources).toEqual([{ title: "Game data 1.0.0.4", url: "" }]);
    expect(finishAnswer("**x**\n\nSources: Efficiency II", undefined).sources).toEqual([expect.objectContaining({ title: "Efficiency II" })]);
    expect(splitSources("**x**\n\nSources: Game data").sources[0]!.url).toContain("poe2wiki.net");
  });
});

describe("loading the file", () => {
  it("returns the tables, or undefined for a missing file, bad JSON or another schema", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "tables-"));
    try {
      expect(await loadGameTables(dir)).toBeUndefined();
      await writeFile(path.join(dir, "game-tables.json"), "{nope");
      expect(await loadGameTables(dir)).toBeUndefined();
      await writeFile(path.join(dir, "game-tables.json"), JSON.stringify({ ...mini, schema: 99 }));
      expect(await loadGameTables(dir)).toBeUndefined();
      await writeFile(path.join(dir, "game-tables.json"), JSON.stringify(mini));
      expect((await loadGameTables(dir))?.gameVersion).toBe("1.0.0.4");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("a game data source with a note", () => {
  it("is the game data, shown with the version and no link", () => {
    const f = finishAnswer("**Yes.**\n\nSources: Player Stun Threshold (game data); Stun", undefined, undefined, [], undefined, "1.0.0.4");
    expect(f.sources[0]).toEqual({ title: "Game data 1.0.0.4", url: "" });
    expect(f.sources.map((x) => x.title)).not.toContain("Player Stun Threshold (game data)");
  });
});
