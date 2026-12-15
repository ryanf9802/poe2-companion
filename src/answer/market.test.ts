import { describe, expect, it } from "vitest";
import { index, HELMET_TEXT } from "../engine/market/fixtures";
import type { MarketCardData } from "../engine/market";
import { createProfile, setSlot } from "../engine/profile";
import { answer, finishAnswer, withoutFilterAdvice } from "./pipeline";
import { systemPromptFor } from "./prompt";
import { ScriptedProvider } from "./providers/scripted";
import { makeToolRunner, MARKET_TOOL, runMarketTool, toolsFor } from "./tools";

const profile = setSlot(createProfile("Me", "Duelist", 64), "helmet", HELMET_TEXT(66, 10), 0);
const backend = () => ({ index, profile: () => profile, cards: new Map<string, MarketCardData>() });

describe("the market_filters tool", () => {
  it("is offered only when the modifier data is loaded", () => {
    expect(toolsFor(true).map((t) => t.name)).not.toContain("market_filters");
    expect(toolsFor(true, true).map((t) => t.name)).toContain("market_filters");
    expect(MARKET_TOOL.parameters.required).toEqual(["slot"]);
  });

  it("keeps a card for the marker and returns the facts with the stats that can roll", () => {
    const b = backend();
    const text = runMarketTool(b, { slot: "helmet", stats: ["life", "fire res"], budget_amount: 2, budget_currency: "Divine Orb" });
    expect(text).toContain("[[market:m1]]");
    expect(text).toContain("Max price: 2 Divine Orb");
    expect(text).toContain("Stats that can roll here");
    expect(b.cards.get("m1")).toMatchObject({ type: "market", slot: "Helmet", maxPrice: "2 Divine Orb" });
    expect(runMarketTool(b, { slot: "helmet" })).toContain("[[market:m2]]");
  });

  it("tells the model what was wrong, so it can correct itself", () => {
    expect(() => runMarketTool(backend(), {})).toThrow(/slot/);
    expect(() => runMarketTool(backend(), { slot: "weapon1" })).toThrow(/item_class/);
    expect(runMarketTool(backend(), { slot: "helmet", stats: ["movement speed"] })).toMatch(/Not used: "movement speed" matches no stat/);
  });

  it("runs through the tool runner, and refuses without the data", async () => {
    const run = makeToolRunner({ wiki: undefined as never, rates: undefined as never, market: backend() });
    expect(await run({ id: "1", name: "market_filters", input: { slot: "ring" } })).toContain("Market filters for Ring");
    const none = makeToolRunner({ wiki: undefined as never, rates: undefined as never });
    await expect(none({ id: "1", name: "market_filters", input: { slot: "ring" } })).rejects.toThrow(/isn't loaded/);
  });
});

describe("the card in an answer", () => {
  it("is placed by the marker and dropped when the model invents an id", () => {
    const b = backend();
    runMarketTool(b, { slot: "helmet", stats: ["life"] });
    const dropped: string[] = [];
    const f = finishAnswer("**Search a helmet.**\n\n[[market:m1]]\n\n[[market:m7]]", undefined, (m) => dropped.push(m), [], undefined, undefined, b.cards);
    expect(Object.keys(f.components)).toEqual(["market:m1"]);
    expect(dropped).toEqual(["market:m7"]);
  });

  it("works end to end: the model calls the tool, writes the marker, and the answer carries the card", async () => {
    const b = backend();
    const provider = new ScriptedProvider((_r, n) =>
      n === 0 ? { toolCalls: [{ name: "market_filters", input: { slot: "helmet", stats: ["life", "fire res"] } }] } : { text: "**Search a helmet with life and fire resistance.**\n\n[[market:m1]]" },
    );
    const run = makeToolRunner({ wiki: undefined as never, rates: undefined as never, market: b });
    const r = await answer({ provider, run, tools: toolsFor(false, true), marketCards: b.cards, history: [], question: "I need a new helmet" });
    expect(r.components["market:m1"]).toMatchObject({ type: "market", level: 64 });
    expect(r.lookups.map((l) => l.name)).toEqual(["market_filters"]);
    // The system prompt carries the Market rules only with the tool.
    expect(provider.requests[0]!.system).toContain("market_filters");
    expect(systemPromptFor(true)).not.toContain("market_filters");
  });
});

describe("what the answer says beside the card", () => {
  it("leaves advice about the number of results to the card, and keeps everything else", () => {
    const text = "**Look for life first.**\n\n[[market:m1]]\n\n- **Life** matters most. Add cold resistance only if results are too few.\n- Loosen fire resistance first if results are thin.\n- Your helmet has **78 life**.";
    expect(withoutFilterAdvice(text)).toBe("**Look for life first.**\n\n[[market:m1]]\n\n- **Life** matters most.\n- Your helmet has **78 life**.");
    expect(withoutFilterAdvice("**Gloves can't roll movement speed.** It only rolls on boots.")).toBe("**Gloves can't roll movement speed.** It only rolls on boots.");
    expect(withoutFilterAdvice("**Start with fire.**\n\n[[market:m1]]\n\nIf nothing shows, drop the life minimum.")).toBe("**Start with fire.**\n\n[[market:m1]]");
  });
});
