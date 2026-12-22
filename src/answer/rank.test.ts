import { describe, expect, it } from "vitest";
import { analyzeItem } from "../engine/analyze";
import { parseItem } from "../engine/item/parse";
import type { MarketCardData, RankingShown } from "../engine/market";
import { PRICE_CURRENCY, PRICE_HELM, PRICE_MAGIC, priceIndex } from "../engine/market/pricefixtures";
import type { PriceOutcome } from "../engine/trade/service";
import { estimateFacts } from "../engine/trade/service";
import { pickItem } from "./context";
import { answer } from "./pipeline";
import { ScriptedProvider } from "./providers/scripted";
import { isComparison, makeToolRunner, runPriceCompare, toolsFor, type MarketBackend } from "./tools";

const items = [
  { ref: "item1", name: "Doom Crown", report: analyzeItem(parseItem(PRICE_HELM), priceIndex) },
  { ref: "item2", name: "Iron Hat", report: analyzeItem(parseItem(PRICE_MAGIC), priceIndex) },
  { ref: "item3", name: "Divine Orb", report: analyzeItem(parseItem(PRICE_CURRENCY), priceIndex) },
];
const estimateOf = (price: number): PriceOutcome =>
  ({ kind: "estimate", estimate: { price, low: price, high: price, used: 6, seen: 6 }, units: {}, league: "L", searches: 1, loosened: false, headline: `List it for about ${price} Exalted.`, detail: "5 to 9 Exalted across 6 similar listings.", numbers: [String(price)] }) as unknown as PriceOutcome;
const rate = async (name: string, amount: number): Promise<number> => {
  if (/^divine/i.test(name)) return 100 * amount;
  throw new Error(`Nobody traded ${name} on the exchange in the last full hour.`);
};

function backend(over: Partial<MarketBackend> = {}): MarketBackend {
  return {
    index: priceIndex,
    cards: new Map<string, MarketCardData>(),
    item: (ref?: string) => pickItem(items, items.map((i) => i.ref), "item3", ref),
    latestRefs: () => items.map((i) => i.ref),
    ...over,
  };
}

describe("price_check with several things", () => {
  it("is a comparison with two or more things, or all of them, and only then", () => {
    expect(isComparison({ items: ["item1", "item2"] })).toBe(true);
    expect(isComparison({ items: ["item1"], names: ["Headhunter"] })).toBe(true);
    expect(isComparison({ all: true })).toBe(true);
    expect(isComparison({ items: ["item1"] })).toBe(false);
    expect(isComparison({ item: "item1" })).toBe(false);
    expect(isComparison({})).toBe(false);
  });

  it("prices every item one at a time as one batch and gives the model one ranking, not one result each", async () => {
    const asked: Array<{ name?: string; patient?: boolean }> = [];
    const progress: string[] = [];
    const ranks: RankingShown[] = [];
    const b = backend({
      estimate: async (card, o) => (asked.push({ name: card.name, patient: o?.patient }), estimateOf(card.name === "Doom Crown" ? 40 : 6)),
      progress: (t) => progress.push(t),
      ranks,
    });
    const text = await runPriceCompare(b, rate, { all: true });
    expect(asked.map((a) => a.name)).toEqual(["Doom Crown", "Sturdy Iron Hat of Fire"]);
    expect(asked.every((a) => a.patient)).toBe(true);
    expect(progress).toEqual(["Checking 1 of 3", "Checking 2 of 3", "Checking 3 of 3"]);
    expect(ranks).toHaveLength(1);
    expect(text).toContain("Ranking of 3 things by value, highest first");
    expect(text).toContain("1. Divine Orb:");
    expect(text).toContain("Start your answer with exactly this bold line");
    expect(ranks[0]!.headline).toMatch(/^Highest: Divine Orb, about /);
    expect(ranks[0]!.table).toContain("| Doom Crown | about 40 Exalted |");
  });

  it("takes names with items, in the given order", async () => {
    const b = backend({ names: () => ({ uniques: [{ name: "Test Crown of Embers", class: "Helmet" }], bases: [], stackables: [], gameVersion: "9" }), estimate: async () => estimateOf(3) });
    const text = await runPriceCompare(b, rate, { items: ["item1"], names: ["Test Crown of Embers", "blorpgrab"], order: "lowest" });
    expect(text).toContain("Ranking of 3 things by value, lowest first");
    expect(text).toContain("no price (I don't know an item called");
  });

  it("with trade lookups off still ranks the exchange's items and says why the others have no price", async () => {
    const b = backend();
    const text = await runPriceCompare(b, rate, { all: true });
    expect(text).toContain("1. Divine Orb:");
    expect(text).toContain("- Doom Crown: no price (trade lookups are off");
  });

  it("through the tool runner: price checks asked at once are run one after another", async () => {
    let running = 0;
    let most = 0;
    const calls: string[] = [];
    const b = backend({
      estimate: async (card) => {
        running++;
        most = Math.max(most, running);
        calls.push(card.name ?? "");
        await new Promise((r) => setTimeout(r, 5));
        running--;
        return estimateOf(5);
      },
    });
    const run = makeToolRunner({ wiki: undefined as never, rates: { rate: async () => ({ rate: 100 }) } as never, market: b });
    const results = await Promise.all([run({ id: "1", name: "price_check", input: { item: "item1" } }), run({ id: "2", name: "price_check", input: { item: "item2" } }), run({ id: "3", name: "price_check", input: { all: true } })]);
    expect(most).toBe(1);
    expect(calls).toHaveLength(4);
    expect(results[2]).toContain("Ranking of 3 things");
  });
});

describe("an answer about several things", () => {
  const say = async (text: string, calls: Array<Record<string, unknown>>, estimates: Record<string, PriceOutcome> = {}, question = "which of these is worth the most") => {
    const ranks: RankingShown[] = [];
    const b = backend({ estimate: async (card) => estimates[card.name ?? ""] ?? estimateOf(5), ranks });
    const provider = new ScriptedProvider((r) => (r.messages.at(-1)!.role !== "tool" ? { toolCalls: calls.map((input) => ({ name: "price_check", input })) } : { text }));
    const run = makeToolRunner({ wiki: undefined as never, rates: { rate: async () => ({ rate: 100 }) } as never, market: b });
    return answer({ provider, run, tools: toolsFor(false, true), marketCards: b.cards, ranks, history: [], question });
  };

  it("opens with the ranking's bold line and its table, whatever the model opened with, and keeps every price of the ranking", async () => {
    const r = await say("**Worth 1 Exalted at most.**\n\nThe Divine Orb is the top at about 3 Divine, and the Doom Crown asks about 40 Exalted.", [{ all: true }], { "Doom Crown": estimateOf(40) });
    expect(r.text.startsWith("**Highest: Divine Orb, ")).toBe(true);
    expect(r.text).toContain("| # | Item | Worth | Where it comes from |");
    expect(r.text).toContain("Doom Crown asks about 40 Exalted");
  });

  it("forces no ranking line or table when the question isn't a ranking, and the model's own text stands", async () => {
    const q = "I have 22 divine. should I invest it in items that will go up in value?";
    const r = await say("**Hold some Divine, spend some on crafting materials.**\n\nThe Divine Orb trades at about 3 Divine.", [{ all: true }], {}, q);
    expect(r.text).not.toContain("Highest:");
    expect(r.text).not.toContain("| # | Item | Worth |");
    expect(r.text.startsWith("**Hold some Divine")).toBe(true);
    expect(r.lookups.some((l) => l.name === "price_check" && l.output.includes("Ranking of"))).toBe(true);
  });

  it("removes a price the ranking doesn't hold", async () => {
    const r = await say("The Doom Crown asks about 900 Exalted.", [{ all: true }]);
    expect(r.text).not.toContain("900 Exalted");
    expect(r.text.startsWith("**Highest:")).toBe(true);
  });

  it("with several single price checks, every result's prices stay and no one headline is forced", async () => {
    const r = await say("**Doom Crown: about 40 Exalted. Iron Hat: about 6 Exalted.**\n\nSell the crown first.", [{ item: "item1" }, { item: "item2" }], { "Doom Crown": estimateOf(40), "Sturdy Iron Hat of Fire": estimateOf(6) });
    expect(r.text).toContain("Doom Crown: about 40 Exalted. Iron Hat: about 6 Exalted.");
    expect(r.text).not.toContain("List it for about");
    expect(estimateFacts(estimateOf(40) as never)).toBeDefined();
  });
});
