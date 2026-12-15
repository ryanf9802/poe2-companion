import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { analyzeItem } from "../engine/analyze";
import { GameDataIndex } from "../engine/data/gamedata";
import type { GameData } from "../engine/data/types";
import { RARE_SWORD_ADVANCED, RARE_SWORD_SIMPLE } from "../engine/item/fixtures";
import { parseItem } from "../engine/item/parse";
import { createProfile, setSlot } from "../engine/profile";
import mini from "../engine/testdata/mini-game-data.json";
import { analyzeText, comparisonFacts, gearSlotIds, itemTerms, makeRefLookup } from "./context";
import { appendCost, readCosts } from "./costLog";
import { makeRecord } from "./cost";
import { AnswerError, answer, finishAnswer } from "./pipeline";
import { buildMessages, SYSTEM_PROMPT, systemPromptFor } from "./prompt";
import { ScriptedProvider } from "./providers/scripted";
import { resolveModel } from "./models";
import { NO_USAGE } from "./types";

const index = new GameDataIndex(mini as GameData);

describe("buildMessages", () => {
  it("puts the engine's facts and the question in one message, with this turn's wiki excerpts", () => {
    const [m] = buildMessages({ facts: "Item: X", history: [], question: "is it good", wiki: "excerpt", slotIds: ["weapon1"], compatNote: "App status: ok" });
    expect(m).toMatchObject({ role: "user" });
    const text = (m as { text: string }).text;
    expect(text).toContain("<facts>\nItem: X\n</facts>");
    expect(text).toContain("Slot ids that hold recorded gear (refs for components): weapon1.");
    expect(text).toMatch(/App status: ok\n\nExcerpts from poe2wiki.net[\s\S]*<wiki>\nexcerpt\n<\/wiki>\n\nQuestion: is it good$/);
  });

  it("says when there is no hovered item, and puts the context before the first question of a thread only", () => {
    const msgs = buildMessages({ history: [{ role: "user", content: "q1" }, { role: "assistant", content: "a1" }], question: "q2" });
    expect(msgs).toHaveLength(3);
    expect(msgs[0]).toEqual({ role: "user", text: 'The player isn\'t hovering an item (there is no ref "hovered").\n\nQuestion: q1' });
    expect(msgs[1]).toEqual({ role: "assistant", text: "a1", toolCalls: [] });
    expect(msgs[2]).toEqual({ role: "user", text: "Question: q2" });
  });

  it("keeps the system prompt's rules about tools and sources", () => {
    expect(SYSTEM_PROMPT).toContain("always use currency_rate");
    expect(SYSTEM_PROMPT).toContain("Never name a source you didn't read");
  });
});

describe("finishAnswer", () => {
  const sword = analyzeItem(parseItem(RARE_SWORD_ADVANCED), index);
  const worn = setSlot(createProfile("Me", "Duelist", 40), "weapon1", RARE_SWORD_SIMPLE, Date.now());
  const refLookup = makeRefLookup({ report: sword, profile: worn, index });

  it("splits the sources line and resolves components", () => {
    const f = finishAnswer("**Yes.**\n\n[[compare:hovered,weapon1]]\n\n- gain\n\nSources: Waypoint; Data: areas", refLookup);
    expect(f.text).not.toContain("Sources");
    expect(f.sources.map((s) => s.title)).toEqual(["Waypoint", "Data: areas"]);
    expect(Object.keys(f.components)).toEqual(["compare:hovered,weapon1"]);
    expect(f.components["compare:hovered,weapon1"]).toMatchObject({ type: "compare" });
  });

  it("drops components it can't resolve and says why", () => {
    const dropped: string[] = [];
    const f = finishAnswer("**x**\n\n[[item:ring9]]\n\n[[bogus:hovered]]", refLookup, (marker, why) => dropped.push(`${marker}: ${why}`));
    expect(f.components).toEqual({});
    expect(dropped).toEqual(["item:ring9: no item for ring9", "bogus:hovered: unknown component bogus"]);
  });
});

describe("answer", () => {
  it("runs the whole path: prompt, lookup, final text, sources, components and usage", async () => {
    const sword = analyzeItem(parseItem(RARE_SWORD_ADVANCED), index);
    const provider = new ScriptedProvider([
      { text: "Looking.", toolCalls: [{ name: "search_wiki", input: { query: "sword" } }], usage: { input: 100, output: 10 } },
      { text: "**Done.**\n\n[[item:hovered]]\n\nSources: Sword", usage: { input: 120, output: 12, cacheRead: 50 } },
    ]);
    const seen: string[] = [];
    const r = await answer({
      provider,
      run: async () => "wiki text",
      refLookup: makeRefLookup({ report: sword, profile: undefined, index }),
      facts: "F",
      history: [],
      question: "q",
      onLookup: (l) => seen.push(l),
    });
    expect(r.text).toBe("**Done.**\n\n[[item:hovered]]");
    expect(r.sources).toEqual([expect.objectContaining({ title: "Sword" })]);
    expect(r.components).toHaveProperty(["item:hovered"]);
    expect(r.usage).toEqual({ input: 220, output: 22, cacheRead: 50, cacheWrite: 0, searches: 0 });
    expect(r.rounds).toBe(2);
    expect(r.lookups).toHaveLength(1);
    expect(seen).toEqual(['Searching the wiki for "sword"']);
    expect(provider.requests[0]!.system).toBe(systemPromptFor(false));
    expect(provider.requests[0]!.tools.map((t) => t.name)).toEqual(["search_wiki", "read_wiki_page", "query_wiki_table", "list_table_fields", "currency_rate", "search_patch_notes"]);
  });

  it("keeps what was spent when it fails", async () => {
    const provider = new ScriptedProvider((_r, n) => {
      if (n === 0) return { toolCalls: [{ name: "search_wiki", input: { query: "x" } }], usage: { input: 7, output: 3 } };
      throw new Error("503");
    });
    const err = await answer({ provider, run: async () => "", history: [], question: "q" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AnswerError);
    expect((err as AnswerError).partial.usage).toEqual({ ...NO_USAGE, input: 7, output: 3 });
  });
});

describe("item context", () => {
  it("finds the search hints in an item's text", () => {
    expect(itemTerms(RARE_SWORD_SIMPLE)).toEqual(["Morbid Saw", "Rippled Longsword"]);
    expect(itemTerms(undefined)).toEqual([]);
  });

  it("compares the hovered item with what is worn, but not with itself", () => {
    const profile = setSlot(createProfile("Me", "Duelist", 40), "weapon1", RARE_SWORD_SIMPLE, Date.now());
    const report = analyzeText(RARE_SWORD_ADVANCED, index);
    expect(comparisonFacts(profile, report, RARE_SWORD_ADVANCED, index)).toMatch(/Morbid Saw .* against Morbid Saw/);
    expect(comparisonFacts(profile, analyzeText(RARE_SWORD_SIMPLE, index), RARE_SWORD_SIMPLE, index)).toBeUndefined();
    expect(gearSlotIds(profile)).toEqual(["weapon1"]);
  });
});

describe("cost file", () => {
  it("appends one line per answer and reads them back, skipping bad lines", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "costs-"));
    try {
      const file = path.join(dir, "sub", "costs.jsonl");
      expect(await readCosts(file)).toEqual([]);
      const rec = makeRecord({ model: resolveModel("claude-opus-5-5"), usage: { ...NO_USAGE, input: 5 }, lookups: 0, rounds: 1, ms: 10, item: false });
      await appendCost(file, rec);
      await appendCost(file, rec);
      const { appendFile } = await import("node:fs/promises");
      await appendFile(file, "{broken\n");
      expect(await readCosts(file)).toEqual([rec, rec]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
