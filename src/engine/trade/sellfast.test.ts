import { describe, expect, it } from "vitest";
import type { MarketCardData } from "../market/types";
import { withoutValueJudgements } from "../market/pricecheck";
import type { Listing, TradeApi } from "./client";
import { LOW_ROLLS, competitivePrice, estimatePrice } from "./estimate";
import { STATS, UNIQUE_CARD } from "./fixtures";
import { estimateFacts, estimateInResult, PriceService } from "./service";

// Decision 0027: the suggestion is for selling fast, in the currency the listings use. Invented listings; no request is made.

type Ask = [number, string?];
const listed = (asks: Ask[]): Listing[] => asks.map(([amount, currency = "chaos"], i) => ({ id: `l${i}`, price: { amount, currency } }));
const floor: Ask[] = [[5], [5], [10], [10], [10], [10], [10], [10], [10], [10]];
const RATES: Record<string, number> = { "Chaos Orb": 16.7, "Divine Orb": 200, "Regal Orb": 0.5, "Vaal Orb": 4 };

async function check(asks: Ask[], over: Partial<MarketCardData> = {}, total = 10000) {
  const listings = listed(asks);
  const statuses: string[] = [];
  let fetches = 0;
  const api: TradeApi = {
    stats: async () => STATS,
    begin: () => ({
      search: async (_l, query) => {
        statuses.push((query as { query: { status: { option: string } } }).query.status.option);
        return { id: "q", total, result: listings.map((l) => l.id) };
      },
      fetch: async () => {
        fetches++;
        return listings;
      },
    }),
  };
  const service = new PriceService({ api, enabled: () => true, league: async () => "Test", exaltedPer: async (c) => RATES[c] });
  const o = await service.check({ ...UNIQUE_CARD(), rows: [], ...over });
  if (o.kind !== "estimate") throw new Error(JSON.stringify(o));
  return { o, statuses, fetches };
}

describe("a price to sell fast", () => {
  it("competes with the cheapest listings, not the typical one, in the currency they use", async () => {
    const { o } = await check(floor);
    expect(o.headline).toBe("List it for about 5 Chaos to sell fast.");
    expect(o.detail).toBe("The cheapest 10 of over 10,000 ask 5 to 10 Chaos.");
    expect(o.numbers).toEqual(expect.arrayContaining(["5", "10"]));
  });

  it("is the second cheapest usable listing: one alone does not set it, and bait is still dropped", async () => {
    expect((await check([[2], [5], [10], [10], [10], [10]])).o.headline).toMatch(/about 5 Chaos/);
    const troll = await check([[1, "alch"], [5], [5], [10], [10], [10]]);
    expect(troll.o.headline).toMatch(/about 5 Chaos/);
    expect(troll.o.estimate.asks.price).toEqual({ amount: 5, currency: "Chaos Orb" });
  });

  it("takes the cheapest itself for a unique whose rolls are all low, and says why", async () => {
    const asks: Ask[] = [[2], [5], [10], [10], [10], [10]];
    const { o } = await check(asks, { lowRolls: true });
    expect(o.headline).toBe("List it for about 2 Chaos to sell fast.");
    expect(o.detail).toContain(LOW_ROLLS);
    expect((await check(asks)).o.detail).not.toContain(LOW_ROLLS);
  });

  it("does not take a lone listing far under the next for low rolls either", () => {
    const r = estimatePrice([0.1, 5, 6], { lowRolls: true });
    expect(r.ok && r.estimate.price).toBe(5);
  });

  it("shows a Vaal-priced market in Vaal Orbs", async () => {
    const { o } = await check([[2, "vaal"], [3, "vaal"], [3, "vaal"], [4, "vaal"], [5, "vaal"]]);
    expect(o.headline).toBe("List it for about 3 Vaal Orbs to sell fast.");
    expect(o.detail).toBe("The cheapest 5 of over 10,000 ask 2 to 5 Vaal Orbs.");
    expect(o.numbers).toEqual(expect.arrayContaining(["2", "3", "5"]));
  });

  it("takes the competing listing's currency in a mixed market, and gives each end of the range its own", async () => {
    const { o } = await check([[2], [3], [60, "exalted"], [80, "exalted"], [1, "divine"], [1, "divine"]]);
    expect(o.headline).toBe("List it for about 3 Chaos to sell fast.");
    expect(o.detail).toBe("The cheapest 6 of over 10,000 ask 2 Chaos to 1 Divine, rough guess.");
    expect(o.numbers).toEqual(expect.arrayContaining(["3", "2", "1"]));
  });

  it("shows Divine and dear Exalted listings as they are", async () => {
    expect((await check([[1, "divine"], [1.5, "divine"], [2, "divine"], [2, "divine"]])).o.headline).toBe("List it for about 1.5 Divine to sell fast.");
    expect((await check([[300, "exalted"], [320, "exalted"], [400, "exalted"]])).o.headline).toBe("List it for about 320 Exalted to sell fast.");
  });

  it("never rounds above the listing it competes with", () => {
    expect(competitivePrice(23)).toBe(23);
    expect(competitivePrice(4.999999999)).toBe(5);
    expect(competitivePrice(149)).toBe(145);
    expect(competitivePrice(1.49)).toBe(1.4);
    expect(competitivePrice(1340)).toBe(1300);
  });

  it("competes with instant-buyout listings, with one search and one fetch", async () => {
    const r = await check(floor);
    expect(r.statuses).toEqual(["securable"]);
    expect(r.fetches).toBe(1);
  });

  it("lets the model repeat the price in the listing currency, with no conversion", async () => {
    const { o } = await check(floor);
    const facts = estimateFacts(o).join("\n");
    expect(facts).toContain("competitive price to sell fast");
    expect(facts).toContain("never convert it");
    const seen = estimateInResult(facts)!;
    expect(seen.headline).toBe(o.headline);
    const text = `**${o.headline}**\n\nThat is 5 Chaos. Some would try 20 Chaos.\nThat is about 85 Exalted.`;
    expect(withoutValueJudgements(text, seen.headline, seen)).toBe(`**${o.headline}**\n\nThat is 5 Chaos.`);
  });
});
