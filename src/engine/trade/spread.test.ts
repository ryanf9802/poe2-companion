import { describe, expect, it } from "vitest";
import type { Listing, SearchResponse, TradeApi } from "./client";
import { STATS } from "./fixtures";
import { sampleIds, estimateFacts, estimateInResult, PriceService } from "./service";
import { spreadOf } from "./estimate";
import { nameCheck, type NameContext } from "../market/byname";
import { priceFacts } from "../market";
import { withoutValueJudgements } from "../market/pricecheck";

const ctx: NameContext = { uniques: [{ name: "Test Crown of Embers", class: "Helmet" }], bases: [], stackables: [], gameVersion: "9.9.9.9" };
const card = () => {
  const r = nameCheck("Test Crown of Embers", ctx);
  if (!("card" in r)) throw new Error("no card");
  return r.card;
};

class Api implements TradeApi {
  searches = 0;
  fetched: string[][] = [];
  constructor(private readonly total: number, private readonly ids: string[]) {}
  async stats() {
    return STATS;
  }
  begin() {
    return {
      search: async (): Promise<SearchResponse> => ({ id: "q", total: this.total, result: this.ids }),
      fetch: async (_l: string, _q: string, ids: string[]): Promise<Listing[]> => {
        this.fetched.push(ids);
        return ids.map((id) => ({ id, price: { amount: 2 + Number(id.slice(1)), currency: "exalted" } }));
      },
    };
  }
}
const ids100 = Array.from({ length: 100 }, (_, i) => `l${i}`);
const service = (api: TradeApi, rates: Record<string, number> = { "Divine Orb": 100 }) => new PriceService({ api, enabled: () => true, league: async () => "Test League", exaltedPer: async (c) => rates[c] });

describe("the spread of a named item's listings", () => {
  it("fetches ten listings spread across the result list, the cheapest and the last of them included", () => {
    expect(sampleIds(ids100, 10)).toEqual(["l0", "l11", "l22", "l33", "l44", "l55", "l66", "l77", "l88", "l99"]);
    expect(sampleIds(["a", "b", "c"], 10)).toEqual(["a", "b", "c"]);
  });

  it("says what they ask from the bottom to the top, with how many are listed, as asking prices", async () => {
    const api = new Api(214, ids100);
    const o = await service(api).check(card());
    expect(o.kind).toBe("asking");
    if (o.kind !== "asking") return;
    expect(api.fetched).toHaveLength(1);
    expect(api.fetched[0]).toEqual(sampleIds(ids100, 10));
    expect(o.headline).toBe("Asking prices run from 2 to 101 Exalted: to sell fast, price near the bottom.");
    expect(o.detail).toBe("10 sampled across the cheapest 100 of 214 listed: lowest 2, lower quartile 24, median 46, top of the sample 101 Exalted. These are asking prices, not what it sells for.");
    expect(o.numbers).toEqual(expect.arrayContaining(["2", "24", "46", "101", "214", "10"]));
  });

  it("keeps the limits: at most 3 searches and 1 fetch, and nothing at all with the setting off", async () => {
    const api = new Api(2, ["l0", "l1"]);
    const svc = service(api);
    const o = await svc.check(card());
    expect(api.fetched).toHaveLength(1);
    expect(o).toMatchObject({ kind: "asking", detail: expect.stringContaining("all 2 listed") });
    const off = new PriceService({ api, enabled: () => false, league: async () => "T", exaltedPer: async () => undefined });
    expect(await off.check(card())).toEqual({ kind: "off" });
  });

  it("reports one listing as one, and none as none", async () => {
    expect(await service(new Api(1, ["l0"])).check(card())).toMatchObject({ kind: "asking", headline: "The one listing asks 2 Exalted." });
    expect(await service(new Api(0, [])).check(card())).toMatchObject({ kind: "none", reason: "no similar listings found" });
  });

  it("keeps the listings' own currency, however high", async () => {
    const o = await service(new Api(300, ids100), { "Divine Orb": 20 }).check(card());
    expect(o.kind === "asking" && o.headline).toMatch(/^Asking prices run from 2 to 101 Exalted/);
  });

  it("gives the model the spread as facts it may state, only as asking prices, and the stated-price check allows those numbers", async () => {
    const o = await service(new Api(214, ids100)).check(card());
    const facts = estimateFacts(o).join("\n");
    expect(facts).toMatch(/^Asking prices of listings on the trade site/);
    expect(facts).toMatch(/only as asking prices of listings, never as what it sells for/);
    const seen = estimateInResult(`${facts}\n`);
    expect(seen?.headline).toBe("Asking prices run from 2 to 101 Exalted: to sell fast, price near the bottom.");
    const text = "**Asking prices run from 2 to 101 Exalted: to sell fast, price near the bottom.**\n\nSome ask 400 Exalted.";
    expect(withoutValueJudgements(text, seen!.headline, seen)).not.toContain("400");
    expect(priceFacts(card(), "p1", o)).toContain("Asking prices of listings");
  });

  it("shows each point as its listing asks it, and orders listings with no rate when they share a currency", async () => {
    const api = new Api(3, ["l0", "l1", "l2"]);
    const listings: Listing[] = [{ id: "l0", price: { amount: 2, currency: "chaos" } }, { id: "l1", price: { amount: 3, currency: "vaal" } }, { id: "l2", price: { amount: 1, currency: "divine" } }];
    api.begin = () => ({ search: async () => ({ id: "q", total: 3, result: api_ids }), fetch: async () => listings });
    const api_ids = ["l0", "l1", "l2"];
    const mixed = await service(api, { "Chaos Orb": 10, "Vaal Orb": 4, "Divine Orb": 100 }).check(card());
    expect(mixed).toMatchObject({
      headline: "Asking prices run from 3 Vaal Orbs to 1 Divine: to sell fast, price near the bottom.",
      detail: "all 3 listed: lowest 3 Vaal Orbs, lower quartile 3 Vaal Orbs, median 2 Chaos, top of the sample 1 Divine. These are asking prices, not what it sells for.",
    });
    listings.splice(0, 3, ...[5, 3, 4].map((amount, i) => ({ id: `l${i}`, price: { amount, currency: "vaal" } })));
    const unrated = await service(api, {}).check(card());
    expect(unrated).toMatchObject({ kind: "asking", headline: "Asking prices run from 3 to 5 Vaal Orbs: to sell fast, price near the bottom." });
    expect(unrated).not.toHaveProperty("median");
  });

  it("computes the quartiles of a small sample", () => {
    expect(spreadOf([4, 1, 3, 2])).toMatchObject({ low: 1, lowerQuartile: 1, median: 2, high: 4, sampled: 4 });
    expect(spreadOf([])).toBeUndefined();
  });
});
