import { describe, expect, it } from "vitest";
import { index, HELMET_TEXT } from "../engine/market/fixtures";
import type { MarketCardData } from "../engine/market";
import { answer, finishAnswer, withoutFilterAdvice } from "./pipeline";
import { systemPromptFor } from "./prompt";
import { ScriptedProvider } from "./providers/scripted";
import { pickItem } from "./context";
import { makeToolRunner, MARKET_TOOL, PRICE_TOOL, runMarketTool, runPriceCheck, toolsFor } from "./tools";
import { analyzeItem } from "../engine/analyze";
import { parseItem } from "../engine/item/parse";
import { PRICE_CURRENCY, PRICE_HELM, PRICE_MAGIC, PRICE_QUEST, PRICE_UNIQUE, priceIndex } from "../engine/market/pricefixtures";

const attached = analyzeItem(parseItem(HELMET_TEXT(66, 10)), index);
/** A Duelist at level 64 with a helmet hovered. */
const backend = (hovered: typeof attached | null = attached) => ({ index, level: () => 64, hovered: () => hovered ?? undefined, cards: new Map<string, MarketCardData>() });

describe("the market_filters tool", () => {
  it("is offered only when the modifier data is loaded", () => {
    expect(toolsFor(true).map((t) => t.name)).not.toContain("market_filters");
    expect(toolsFor(true, true).map((t) => t.name)).toContain("market_filters");
    expect(MARKET_TOOL.parameters.required).toEqual([]);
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
    expect(() => runMarketTool(backend(null), {})).toThrow(/No item is attached/);
    expect(() => runMarketTool(backend(), { slot: "weapon1" })).toThrow(/item_class/);
    expect(runMarketTool(backend(), { slot: "helmet", stats: ["movement speed"] })).toMatch(/Not used: "movement speed" matches no stat/);
  });

  it("needs no slot when an item is attached: its kind is searched, and the card compares with it", () => {
    const b = backend();
    const text = runMarketTool(b, { stats: ["life"] });
    expect(text).toContain("Market filters for Helmet");
    expect(text).toContain("one above this item");
    expect(b.cards.get("m1")).toMatchObject({ category: "Helmet", baseline: "this item" });
    const sword = analyzeItem(parseItem("Item Class: Two Hand Swords\nRarity: Rare\nDoom Edge\nRusted Blade\n--------\nItem Level: 50\n--------\n42% increased Physical Damage"), index);
    const c = backend(sword);
    expect(runMarketTool(c, {})).toContain("Market filters for Two Hand Sword");
    expect(c.cards.get("m1")).toMatchObject({ category: "Two Hand Sword", baseline: "this item" });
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

describe("tools with several items", () => {
  const two = [
    { ref: "item1", name: "Doom Crown", report: analyzeItem(parseItem(PRICE_HELM), priceIndex) },
    { ref: "item2", name: "Iron Hat", report: analyzeItem(parseItem(PRICE_MAGIC), priceIndex) },
  ];
  const multi = (items = two) => ({ index: priceIndex, cards: new Map<string, MarketCardData>(), item: (ref?: string) => pickItem(items, items.map((i) => i.ref), items.at(-1)?.ref, ref) });

  it("defaults a price check to the item added last, and names the item it used and the other", async () => {
    const b = multi();
    const text = await runPriceCheck(b);
    expect(text.split("\n")[0]).toBe('Item used: item2 "Iron Hat", the item added last. The question also holds item1 "Doom Crown": if the player meant one of those, call again with item set to its ref.');
    expect(b.cards.get("p1")).toMatchObject({ name: "Sturdy Iron Hat of Fire" });
  });

  it("uses the item the ref names", async () => {
    const b = multi();
    const text = await runPriceCheck(b, undefined, "item1");
    expect(text.split("\n")[0]).toBe('Item used: item1 "Doom Crown".');
    expect(text).toContain("[[market:p1]]");
    expect(b.cards.get("p1")).toMatchObject({ name: "Doom Crown" });
  });

  it("tells the model which refs exist when it names one that doesn't", async () => {
    await expect(runPriceCheck(multi(), undefined, "item7")).rejects.toThrow(/There is no item item7. The items are: item1 \(Doom Crown\), item2 \(Iron Hat\)/);
  });

  it("makes the Market card against the item named, and says which", () => {
    const attachedOne = { ref: "item1", name: "Helm", report: attached };
    const b = { index, level: () => 64, cards: new Map<string, MarketCardData>(), item: (ref?: string) => pickItem([attachedOne, { ref: "item2", name: "Other", report: attached }], ["item1", "item2"], "item2", ref) };
    const text = runMarketTool(b, { stats: ["life"], item: "item1" });
    expect(text.split("\n")[0]).toBe('Item used: item1 "Helm".');
    expect(b.cards.get("m1")).toMatchObject({ baseline: "Helm" });
    expect(runMarketTool(b, { stats: ["life"] }).split("\n")[0]).toMatch(/^Item used: item2 "Other", the item added last/);
  });

  it("with one item says nothing about the choice and keeps the old baseline name", () => {
    const only = [{ ref: "item1", name: "Helm", report: attached }];
    const b = { index, level: () => 64, cards: new Map<string, MarketCardData>(), item: (ref?: string) => pickItem(only, ["item1"], "item1", ref) };
    const text = runMarketTool(b, { stats: ["life"] });
    expect(text).not.toContain("Item used");
    expect(b.cards.get("m1")).toMatchObject({ baseline: "this item" });
    expect(pickItem(only, ["item1"], "item1", "hovered")).toMatchObject({ ref: "item1" });
  });

  it("reads item from a tool call and finds none when nothing was added", async () => {
    expect(pickItem([], [], undefined)).toBeUndefined();
    expect(pickItem([], [], undefined, "item1")).toMatchObject({ error: expect.stringContaining("hasn't added") });
  });
});

describe("the price_check tool", () => {
  const report = (text: string) => analyzeItem(parseItem(text), priceIndex);
  const pb = (text?: string) => ({ index: priceIndex, cards: new Map<string, MarketCardData>(), hovered: () => (text ? report(text) : undefined) });

  it("is offered with the market tool, and takes only optional inputs", () => {
    expect(toolsFor(true).map((t) => t.name)).not.toContain("price_check");
    expect(toolsFor(true, true).map((t) => t.name)).toContain("price_check");
    expect(Object.keys(PRICE_TOOL.parameters.properties)).toEqual(["item", "name", "items", "names", "all", "order"]);
    expect(PRICE_TOOL.parameters.required).toBeUndefined();
  });

  it("makes the card, and tells the model it must state no price", async () => {
    const b = pb(PRICE_HELM);
    const text = await runPriceCheck(b);
    expect(text).toContain("[[market:p1]]");
    expect(text).toMatch(/knows no price: never state, estimate or compare one/);
    expect(text).toContain("search at least 67");
    expect(b.cards.get("p1")).toMatchObject({ type: "market", name: "Doom Crown" });
  });

  it("with trade lookups off the estimate is never asked for, and the answer is as before", async () => {
    let asked = 0;
    const b = { ...pb(PRICE_HELM), estimate: () => (asked++, undefined) };
    const text = await runPriceCheck(b);
    expect(text).toMatch(/knows no price/);
    expect(b.cards.get("p1")).not.toHaveProperty("collapsed");
    expect(asked).toBe(1); // the hook is asked; the app's hook returns undefined while the setting is off, and sends nothing
  });

  it("with an estimate the model gets it as the only price it may state, and the card sits behind the price", async () => {
    const est = { kind: "estimate" as const, estimate: { price: 3, asks: { price: { amount: 3, currency: "Exalted Orb" }, low: { amount: 2, currency: "Exalted Orb" }, high: { amount: 6, currency: "Exalted Orb" } }, low: 2, high: 6, used: 9, seen: 10, unpriced: 1, bait: 0, confidence: "ok" as const, loosened: false, ignoredCorruption: false }, league: "L", searches: 1, loosened: false, headline: "List it for about 3 Exalted.", detail: "2 to 6 Exalted across 9 similar listings.", numbers: ["3", "2", "6"] };
    const b = { ...pb(PRICE_HELM), estimate: async () => est };
    const text = await runPriceCheck(b);
    expect(text).toContain("Estimate from 9 similar listings");
    expect(text).not.toMatch(/knows no price/);
    expect(b.cards.get("p1")).toMatchObject({ collapsed: true });
  });

  it("needs an item, says plainly what can't be checked, and uses the exchange for currency", async () => {
    await expect(runPriceCheck(pb())).rejects.toThrow(/hasn't added an item/);
    expect(await runPriceCheck(pb(PRICE_MAGIC))).toContain('Search by the base type or name "Iron Hat"');
    expect(await runPriceCheck(pb(PRICE_QUEST))).toMatch(/quest item, so it can't be traded/);
    expect(await runPriceCheck(pb(PRICE_CURRENCY), async (n, a) => `${a} ${n} = 140 Exalted Orb`)).toContain("3 Divine Orb = 140 Exalted Orb");
  });

  it("prices what is named, with no item in hand: the spread of asking prices, the card by type or name, an honest message for a name it doesn't know", async () => {
    const names = () => ({ uniques: [{ name: "Test Crown of Embers", class: "Helmet" }], bases: [], stackables: [{ name: "Divine Orb", class: "Stackable Currency" }], gameVersion: "9.9.9.9" });
    const b = { ...pb(), names };
    const unique = await runPriceCheck(b, undefined, undefined, "Test Crown of Embers");
    expect(unique).toContain("[[market:p1]]");
    expect(unique).toContain('A unique: search by its name "Test Crown of Embers"');
    expect(b.cards.get("p1")).toMatchObject({ searchName: "Test Crown of Embers", spread: true });
    const tablet = await runPriceCheck(b, undefined, undefined, "irradiated tablets");
    expect(tablet).toContain('Search by the base type or name "Irradiated Tablet"');
    // With the trade setting on, its result is the spread, as asking prices.
    const spread = { kind: "asking" as const, spread: true as const, league: "L", searches: 2, loosened: false, headline: "Asking prices run from 3 to 40 Exalted, about 12 in the middle.", detail: "10 sampled across the cheapest 100 of 214 listed: lowest 3, lower quartile 6, median 12, top of the sample 40 Exalted. These are asking prices, not what it sells for.", numbers: ["3", "6", "12", "40", "214", "10", "100"] };
    const priced = await runPriceCheck({ ...b, estimate: async () => spread }, undefined, undefined, "Test Crown of Embers");
    expect(priced).toContain("Asking prices of listings on the trade site");
    expect(priced).not.toMatch(/knows no price/);
    expect(await runPriceCheck(b, async (n, a) => `${a} ${n} = 140 Exalted Orb`, undefined, "divine orbs")).toContain("1 Divine Orb = 140 Exalted Orb");
    expect(await runPriceCheck(b, undefined, undefined, "blorpgrab")).toContain("I don't know an item called");
    await expect(runPriceCheck(pb(), undefined, undefined, "tablets")).rejects.toThrow(/item lists aren't loaded/);
  });

  it("leaves out judgements of worth after a price check, but not an exchange rate", async () => {
    const say = (text: string, item: string, rate?: boolean) => {
      const b = pb(item);
      const provider = new ScriptedProvider((r) => (r.messages.at(-1)!.role !== "tool" ? { toolCalls: [{ name: rate ? "currency_rate" : "price_check", input: rate ? { have: "Divine Orb", want: "Exalted Orb" } : {} }] } : { text }));
      const run = makeToolRunner({ wiki: undefined as never, rates: { rate: async () => ({}) } as never, market: b });
      return answer({ provider, run: rate ? async () => "3 Divine Orb = 420 Exalted Orb" : run, tools: toolsFor(false, true), marketCards: b.cards, history: [], question: "q" });
    };
    const r = await say("**Low-value helm. Not worth much.**\n\n[[market:p1]]", PRICE_HELM);
    expect(r.text).toBe("**Start with maximum Life, Fire Resistance and Cold Resistance.**\n\n[[market:p1]]");
    const m = await say("**Cheap.**", PRICE_MAGIC);
    expect(m.text).toMatch(/^\*\*Search "Iron Hat" with maximum Life/);
    const c = await say("**3 Divine is worth about 420 Exalted.**", PRICE_CURRENCY, true);
    expect(c.text).toBe("**3 Divine is worth about 420 Exalted.**");
  });

  it("works end to end through the answer pipeline", async () => {
    const b = pb(PRICE_UNIQUE);
    const provider = new ScriptedProvider((r) => (r.messages.at(-1)!.role !== "tool" ? { toolCalls: [{ name: "price_check", input: {} }] } : { text: "**Movement speed is what makes it.**\n\n[[market:p1]]" }));
    const run = makeToolRunner({ wiki: undefined as never, rates: undefined as never, market: b });
    const r = await answer({ provider, run, tools: toolsFor(false, true), marketCards: b.cards, history: [], question: "what's this worth" });
    expect(r.components["market:p1"]).toMatchObject({ searchName: "Bramblejack" });
    expect(provider.requests[0]!.system).toContain("price_check");
  });
});
