import { describe, expect, it } from "vitest";
import type { CategoryPrices } from "../engine/exchange";
import { categoriesFrom, type MarketCardData, type RankingShown } from "../engine/market";
import { priceIndex } from "../engine/market/pricefixtures";
import { runPriceCheck, runPriceCompare, type MarketBackend } from "./tools";

const categories = categoriesFrom({ lineage: ["Uhtred's Augury"], eyes: ["Amanamu's Gaze"] });
const hour = (key: string, divines: number[]): CategoryPrices => ({
  league: "Early Access",
  hour: 0,
  matched: divines.length,
  members: divines.map((d, i) => ({ currency: { id: `${key}${i}`, name: `${key} ${i}` }, divine: d, volume: 5, volumeDivine: 5 * d })).sort((a, b) => b.divine - a.divine),
  divineInExalted: 100,
});
const prices: Record<string, CategoryPrices> = { omens: hour("Omen", [0.1, 0.2, 0.4, 1]), eyes: hour("Eye", [3, 4, 5, 6]) };
const backend = (over: Partial<MarketBackend> = {}): MarketBackend => ({
  index: priceIndex,
  cards: new Map<string, MarketCardData>(),
  names: () => ({ uniques: [], bases: [], stackables: [], gameVersion: "1", categories }),
  categoryPrices: async (c) => {
    const p = prices[c.key];
    if (!p) throw new Error("none");
    return p;
  },
  ...over,
});
const rate = async (name: string, amount: number): Promise<number> => {
  if (/^divine/i.test(name)) return 100 * amount;
  throw new Error("not traded");
};

describe("price_check with kinds of item", () => {
  it("ranks kinds by their medians as the model's facts, with the app's own headline", async () => {
    const ranks: RankingShown[] = [];
    const text = await runPriceCompare(backend({ ranks }), rate, { names: ["abyssal eyes", "omens", "lineage supports"] });
    expect(ranks[0]!.headline).toMatch(/^Highest in general: Abyssal Eyes, median about 4.5 Divine/);
    expect(text).toContain("1. Abyssal Eyes:");
    expect(text).toContain("median of 4 omens");
    expect(text).toContain("- Lineage Supports: no price (can't price lineage supports as a whole");
    expect(text).not.toContain("I don't know an item called");
  });

  it("gives one kind as facts: the median, the top members and the cheapest", async () => {
    const text = await runPriceCheck(backend(), undefined, undefined, "omens");
    expect(text).toContain("Omens, priced as a whole: median of 4 omens; top: Omen 3 (1 Divine)");
    expect(text).toContain("cheapest: Omen 0 (10 Exalted)");
    expect(text).toContain("The category's number is the median member: about 30 Exalted");
    const none = await runPriceCheck(backend({ categoryPrices: async () => hour("x", [1]) }), undefined, undefined, "omens");
    expect(none).toContain("can't price omens as a whole");
  });
});
