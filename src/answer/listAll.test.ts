import { describe, expect, it } from "vitest";
import { GameDataIndex } from "../engine/data/gamedata";
import type { GameData } from "../engine/data/types";
import type { Doc } from "../engine/docs";
import { DOCUMENT_NUDGE, LIST_NOTE, asksForAll, bigListResult } from "./listAll";
import { runLoop } from "./loop";
import { answer } from "./pipeline";
import { ScriptedProvider } from "./providers/scripted";
import { makeToolRunner, toolsFor } from "./tools";
import { lookupNote } from "./lookupKind";
import type { DocBackend } from "./docsTool";

describe("questions that ask for all of a category", () => {
  it("catches the ones the maintainer asked and plain variants", () => {
    for (const q of [
      "what are all the individual different normal/white/common sets of body armor? I have a transmog item and I need a nice looking piece of knight armor",
      "list every helmet base",
      "show me all the unique rings",
      "what are the individual different gloves bases",
      "give me a complete list of waypoints",
      "list all notables",
      "each base type of boots please",
    ]) expect(asksForAll(q), q).toBe(true);
  });

  it("leaves picks, counts, comparisons and questions about one item alone", () => {
    for (const q of [
      "is this the best of all the helmets",
      "how many body armour bases are there",
      "which helmet is better for my build",
      "what are all the mods on this item",
      "does efficiency 2 work on war banner",
      "I need a new helmet",
      "",
    ]) expect(asksForAll(q), q).toBe(false);
  });

  it("sees a game data result with many rows, but not a count or a lookup by name", () => {
    const out = "Game data 1.0 - areas: 136 rows, showing the first 25 (cut by limit 25)\nname";
    expect(bigListResult({ name: "query_game_data", input: { table: "areas" }, output: out })).toBe(true);
    expect(bigListResult({ name: "query_game_data", input: { table: "areas", count: true }, output: out })).toBe(false);
    expect(bigListResult({ name: "query_game_data", input: { table: "areas" }, output: "Game data 1.0 - areas: 7 rows\nname" })).toBe(false);
    expect(bigListResult({ name: "search_wiki", input: {}, output: out })).toBe(false);
    expect(lookupNote("list")).toContain(LIST_NOTE);
  });
});

const DATA: GameData = {
  gameVersion: "1.0.0.4", source: "t", builtAt: "", implicits: {}, mods: [],
  bases: ["Rusted Cuirass", "Fur Plate"].map((name, i) => ({ name, itemClass: "Body Armour", tags: ["str_armour", "body_armour"], dropLevel: i, requirements: { level: i, str: 0, dex: 0, int: 0 }, props: { armour: 10 }, implicits: [] })),
};
const index = new GameDataIndex(DATA);
const backend = (): DocBackend & { saved: Doc[] } => {
  const b = { saved: [] as Doc[], docs: () => b.saved, save: (d: Doc[]) => void (b.saved = d), index, touched: new Set<string>() };
  return b;
};
const wiki = { search: async () => "x", table: async () => "rows", tableFields: async () => "f", page: async () => "p" } as never;

describe("requiring the document", () => {
  const make = { name: "document", input: { action: "create", title: "Body armour", fill: { source: "bases", item_class: "Body Armour" } } };

  it("asks once, when the model lists them itself, and the second try makes the document", async () => {
    const b = backend();
    const provider = new ScriptedProvider([{ text: "Here are about 20: Rusted Cuirass..." }, { toolCalls: [make] }, { text: "**2 bases.**" }]);
    const labels: string[] = [];
    const r = await runLoop({ provider, system: "s", messages: [{ role: "user", text: "q" }], tools: toolsFor(true, false, false, false, true), run: makeToolRunner({ wiki, rates: {} as never, docs: b }), maxTokens: 100, requireDocument: true, documentTool: true, onLookup: (l) => labels.push(l) });
    expect(provider.requests[1]!.messages.at(-1)).toEqual({ role: "user", text: DOCUMENT_NUDGE });
    expect(r.warnings).toContain("a list of everything answered without a document; asked again");
    expect(b.saved).toHaveLength(1);
    expect(labels[0]).toBe("Making the document");
  });

  it("doesn't ask when the document was made, when nothing asked for all, or twice", async () => {
    const b = backend();
    const made = new ScriptedProvider([{ toolCalls: [make] }, { text: "**2 bases.**" }]);
    const run = makeToolRunner({ wiki, rates: {} as never, docs: b });
    const base = { system: "s", messages: [{ role: "user" as const, text: "q" }], tools: toolsFor(true, false, false, false, true), run, maxTokens: 100 };
    expect((await runLoop({ ...base, provider: made, requireDocument: true, documentTool: true })).rounds).toBe(2);
    expect((await runLoop({ ...base, provider: new ScriptedProvider([{ text: "ok" }]), documentTool: true })).rounds).toBe(1);
    expect((await runLoop({ ...base, provider: new ScriptedProvider([{ text: "no" }]), requireDocument: true, documentTool: true })).rounds).toBe(2);
  });

  it("asks after a big game data list even when the question's words didn't say all", async () => {
    const big = "Game data 1.0 - areas: 136 rows, showing the first 25 (cut by limit 25)\nname\nA";
    const provider = new ScriptedProvider([{ toolCalls: [{ name: "query_game_data", input: { table: "areas" } }] }, { text: "A, B, C..." }, { text: "done" }]);
    const r = await runLoop({ provider, system: "s", messages: [{ role: "user", text: "q" }], tools: toolsFor(true, false, false, false, true), run: async () => big, maxTokens: 100, documentTool: true });
    expect(r.rounds).toBe(3);
    expect(provider.requests[2]!.messages.at(-1)).toEqual({ role: "user", text: DOCUMENT_NUDGE });
  });

  it("the whole answer: the knight question gets the note, the nudge, and a document", async () => {
    const b = backend();
    const provider = new ScriptedProvider([{ text: "I found 157, here are some..." }, { toolCalls: [make] }, { text: "**2 bases, Strength first.**" }]);
    const r = await answer({
      provider, run: makeToolRunner({ wiki, rates: {} as never, docs: b }), tools: toolsFor(true, false, false, false, true), history: [],
      question: "what are all the individual different normal body armor sets? I need knight armor",
      documents: { state: "", ids: () => b.saved.map((d) => d.id), touched: () => [...b.touched] },
    });
    expect(provider.requests[0]!.messages.at(-1)).toMatchObject({ text: expect.stringContaining("The player asked for all of a category") });
    expect(r.components).toEqual({ "doc:d1": { type: "doc", id: "d1" } });
  });

  it("turns the wiki's items table away for base lists once the base data is there, and not for other lookups", async () => {
    const b = backend();
    const run = makeToolRunner({ wiki, rates: {} as never, docs: b });
    await expect(run({ id: "1", name: "query_wiki_table", input: { table: "items", fields: "name", where: "class_id='BodyArmour' AND rarity_id='Normal'" } })).rejects.toThrow(/use the document tool/);
    expect(await run({ id: "1", name: "query_wiki_table", input: { table: "items", fields: "name", where: "name='Divine Orb'" } })).toBe("rows");
    expect(await makeToolRunner({ wiki, rates: {} as never })({ id: "1", name: "query_wiki_table", input: { table: "items", fields: "name", where: "class_id='x'" } })).toBe("rows");
  });
});
