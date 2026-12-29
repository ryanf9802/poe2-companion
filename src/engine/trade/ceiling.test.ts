import { describe, expect, it } from "vitest";
import type { MarketCardData } from "../market/types";
import type { Listing, SearchResponse, TradeApi } from "./client";
import { planSearches, StatIndex, type SearchStep } from "./query";
import { CRAFTING_BASE, PriceService } from "./service";

// A magic Warmonger Greathelm, item level 65: 325 armour, +131 to maximum Life (T3), +29% of Armour also applies to Elemental Damage (T3).
// A live check found 7 listings of that base and rarity (20 chaos, five at about 1 Divine, 2 and 4 Divine) while any helmet with
// armour 260 or more and the same two minimums had 10,000+ results, the cheapest ten at 1 Regal to 1 Exalted (decision 0027, amended).
const STATS = [
  { id: "explicit.life", text: "+# to maximum Life", type: "explicit" },
  { id: "explicit.armour_ele", text: "#% of Armour also applies to Elemental Damage", type: "explicit" },
];
const stats = new StatIndex(STATS);
const row = (text: string, min: number, lowerMin: number) => ({ text, min, lowerMin, need: "must" as const, basis: "item" as const, top: min, tier: 3, tierCount: 10 });
const helm = (valuableBase = true, corrupted = false): MarketCardData => ({
  type: "market",
  name: "Warmonger Greathelm",
  slot: "Helmets",
  category: "Helmets",
  rows: [row("+# to maximum Life", 117, 90), row("#% of Armour also applies to Elemental Damage", 26, 20)],
  loosen: [],
  notes: [],
  gameVersion: "1",
  corrupted,
  metrics: { ar: 325 },
  trade: { type: "Warmonger Greathelm", category: "armour.helmet", rarity: "magic", fromText: true, ceiling: { valuableBase } },
});

type Q = { query: { status: { option: string }; type?: string; stats: Array<{ filters: Array<{ id: string; value: { min: number } }> }>; filters: Record<string, { filters: Record<string, unknown> }> } };
const q = (s: SearchStep): Q["query"] => (s.query as Q).query;
const plan = (c: MarketCardData): SearchStep[] => {
  const s = planSearches(c, !!c.corrupted, stats);
  if (!Array.isArray(s)) throw new Error(s.reason);
  return s;
};

describe("a magic item that is equipped is priced against the ceiling", () => {
  it("first asks for any non-unique helmet with 80% of the armour and the same two minimums, not corrupted", () => {
    const first = plan(helm())[0]!;
    expect(first.status).toBe("securable");
    expect(q(first).type).toBeUndefined();
    expect(q(first).filters.type_filters!.filters).toEqual({ category: { option: "armour.helmet" }, rarity: { option: "nonunique" } });
    expect(q(first).filters.equipment_filters!.filters).toEqual({ ar: { min: 260 } });
    expect(Object.fromEntries(q(first).stats[0]!.filters.map((f) => [f.id, f.value.min]))).toEqual({ "explicit.life": 117, "explicit.armour_ele": 26 });
    expect(q(first).filters.misc_filters!.filters).toEqual({ corrupted: { option: "false" } });
  });

  it("keeps the same-base magic search last, as a second opinion, only for a base that may carry value", () => {
    const s = plan(helm());
    const last = s.at(-1)!;
    expect(last.role).toBe("opinion");
    expect(q(last).type).toBe("Warmonger Greathelm");
    expect(q(last).filters.type_filters!.filters).toEqual({ rarity: { option: "magic" } });
    expect(q(last).status.option).toBe("available");
    expect(s.filter((x) => x.role !== "opinion").every((x) => q(x).type === undefined)).toBe(true);
    expect(plan(helm(false)).some((x) => x.role === "opinion")).toBe(false);
  });

  it("falls back to the same-base search when the site has no stat for the modifiers", () => {
    const s = planSearches(helm(), false, new StatIndex([]));
    expect(Array.isArray(s) ? "plan" : s.reason).toBe("the trade site has no matching stat for the item's modifiers");
  });
});

class Api implements TradeApi {
  searches: unknown[] = [];
  fetched: string[][] = [];
  constructor(
    private readonly totals: number[],
    private readonly listings: Listing[],
  ) {}
  async stats() {
    return STATS;
  }
  begin() {
    return {
      search: async (_l: string, query: unknown): Promise<SearchResponse> => {
        const total = this.totals[this.searches.length] ?? 0;
        this.searches.push(query);
        return { id: `q${this.searches.length}`, total, result: this.listings.slice(0, Math.min(total, 10)).map((l) => l.id) };
      },
      fetch: async (_l: string, _q: string, ids: string[]) => {
        this.fetched.push(ids);
        return this.listings.filter((l) => ids.includes(l.id));
      },
    };
  }
}
const listed = (prices: number[], currency = "exalted"): Listing[] => prices.map((p, i) => ({ id: `l${i}`, price: { amount: p, currency } }));
const service = (api: TradeApi) => new PriceService({ api, enabled: () => true, league: async () => "L", exaltedPer: async (c) => ({ "Regal Orb": 0.5, "Divine Orb": 200, "Chaos Orb": 10, "Exalted Orb": 1 })[c] });

describe("the price of that helmet", () => {
  it("is the ceiling's: the cheapest ten of 10,000 at 1 Regal to 1 Exalted, not a Divine from the crafting bases", async () => {
    const api = new Api([10000, 7], listed([0.5, 0.5, 1, 1, 1, 1, 1, 1, 1, 1]));
    const o = await service(api).check(helm());
    expect(o.kind).toBe("estimate");
    if (o.kind !== "estimate") return;
    expect(o.headline).toMatch(/^Worth 1 Exalted at most, and it may not sell\.$/);
    expect(o.detail).toContain("over 10,000 similar ones are listed");
    expect(o.detail).toContain(CRAFTING_BASE);
    expect(api.fetched).toHaveLength(1);
    // The ceiling's results were fetched, not the same-base search's.
    expect(api.fetched[0]).toHaveLength(10);
    expect(api.searches).toHaveLength(2);
  });

  it("makes no second opinion when the base isn't a candidate, or when the ceiling had few results, and never passes three searches", async () => {
    const plain = new Api([10000], listed([2, 2, 3, 3, 4, 5, 6, 6, 8, 9]));
    const o = await service(plain).check(helm(false));
    expect(plain.searches).toHaveLength(1);
    expect(o.kind === "estimate" && o.detail).not.toContain(CRAFTING_BASE);
    const few = new Api([2, 3, 4, 7], listed([2, 3, 3, 4]));
    await service(few).check(helm());
    expect(few.searches.length).toBeLessThanOrEqual(3);
  });

  it("says nothing about the base when its own search finds nothing", async () => {
    const api = new Api([10000, 0], listed([2, 2, 3, 3, 4, 5, 6, 6, 8, 9]));
    const o = await service(api).check(helm());
    expect(o.kind === "estimate" && o.detail).not.toContain(CRAFTING_BASE);
  });

  it("with only 7 like it listed never says 'List it for': it says how few there are and what they ask", async () => {
    // The same-base numbers of the live check, in Exalted at these rates: 20 chaos, five at 1 Divine, 2 and 4 Divine.
    const api = new Api([7], listed([20, 1, 1, 1, 1, 1, 2, 4].slice(0, 7).map((x, i) => (i === 0 ? 20 * 10 : i < 6 ? 200 : x * 200)).sort((a, b) => a - b)));
    const o = await service(api).check({ ...helm(false), trade: { ...helm().trade!, ceiling: undefined } });
    expect(o.kind).toBe("estimate");
    if (o.kind !== "estimate") return;
    expect(o.headline).toMatch(/^Only 7 like it are listed, the cheaper ones asking about /);
    expect(o.headline).not.toMatch(/List it for/);
    expect(o.estimate.confidence).toBe("low");
    expect(o.numbers).toContain("7");
  });
});
