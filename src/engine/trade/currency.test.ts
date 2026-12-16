import { describe, expect, it } from "vitest";
import { applyOutcome } from "./answer";
import type { Listing, SearchResponse, TradeApi } from "./client";
import { HELM_CARD, STATS } from "./fixtures";
import { estimateFacts, estimateInResult, PriceService, priceText } from "./service";
import { analyzeItem } from "../analyze";
import { parseItem } from "../item/parse";
import { priceAnswer } from "../market";
import { withoutValueJudgements } from "../market/pricecheck";
import { PRICE_HELM, priceIndex } from "../market/pricefixtures";

// Listings priced in a currency the exchange has no rate for (decision 0027): what they ask, in that currency, never a converted number.

class Api implements TradeApi {
  constructor(
    private readonly total: number,
    private readonly listings: Listing[],
  ) {}
  async stats() {
    return STATS;
  }
  begin() {
    return {
      search: async (): Promise<SearchResponse> => ({ id: "q", total: this.total, result: this.listings.map((l) => l.id) }),
      fetch: async (_l: string, _q: string, ids: string[]) => this.listings.filter((l) => ids.includes(l.id)),
    };
  }
}

const mix = (chaos: number, other: number, currency: string, amount = 3): Listing[] => [
  ...Array.from({ length: chaos }, (_, i) => ({ id: `c${i}`, price: { amount: 3, currency: "chaos" } })),
  ...Array.from({ length: other }, (_, i) => ({ id: `o${i}`, price: { amount, currency } })),
];
const run = (api: Api, rates: Record<string, number | undefined>, card = HELM_CARD()) =>
  new PriceService({ api, enabled: () => true, league: async () => "Test League", exaltedPer: async (c) => rates[c] }).check(card);

describe("listings priced in Orbs of Chance", () => {
  it("converts them like any currency when the exchange has a rate", async () => {
    const o = await run(new Api(4102, mix(1, 9, "chance")), { "Chaos Orb": 0.5, "Orb of Chance": 0.2 });
    expect(o.kind).toBe("estimate");
    if (o.kind === "estimate") expect(o.estimate.used).toBe(10);
  });

  it("says what they ask in Orbs of Chance when there is no rate, with the count and the site's total", async () => {
    const o = await run(new Api(4102, mix(1, 9, "chance")), { "Chaos Orb": 0.5 });
    expect(o).toMatchObject({ kind: "asking", headline: "Most similar ones ask 3 Orbs of Chance." });
    if (o.kind !== "asking") return;
    expect(o.detail).toContain("9 of the 10 listings checked ask in Orbs of Chance");
    expect(o.detail).toContain("4,102 are listed on the site");
    expect(o.detail).toMatch(/nothing is converted or estimated/);
    expect(priceText(o)).toBe(`**${o.headline}**\n\n${o.detail}`);
    expect(priceText(o)).not.toMatch(/No price/);
  });

  it("says all, a range, or one Orb of Chance in the singular", async () => {
    const all = await run(new Api(40, mix(0, 6, "chance")), {});
    expect(all).toMatchObject({ kind: "asking", headline: "All similar ones ask 3 Orbs of Chance." });
    const range = await run(new Api(40, [3, 3, 4, 5].map((a, i) => ({ id: `r${i}`, price: { amount: a, currency: "chance" } }))), {});
    expect(range).toMatchObject({ kind: "asking", headline: "All similar ones ask 3 to 5 Orbs of Chance." });
    const one = await run(new Api(40, mix(0, 3, "chance", 1)), {});
    expect(one).toMatchObject({ headline: "All similar ones ask 1 Orb of Chance." });
  });

  it("gives the held stack's amount per the stack size", async () => {
    const stacks = Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, price: { amount: 10, currency: "chance" }, stackSize: 10 }));
    const rune = { ...HELM_CARD(), rows: [], trade: { type: "Greater Desert Rune", category: "currency.rune", amount: 4 } };
    expect(await run(new Api(5, stacks), {}, rune)).toMatchObject({ kind: "asking", headline: "All similar ones ask 4 Orbs of Chance." });
  });

  it("is kept like an estimate: the same item again is not searched again", async () => {
    const api = new Api(50, mix(0, 5, "chance"));
    const svc = new PriceService({ api, enabled: () => true, league: async () => "Test League", exaltedPer: async () => undefined });
    await svc.check(HELM_CARD());
    expect(await svc.check(HELM_CARD())).toMatchObject({ kind: "asking", cached: true });
  });

  it("shows the answer and collapses the card, and tells the model the same fact and no other price", async () => {
    const o = await run(new Api(4102, mix(1, 9, "chance")), {});
    const base = priceAnswer(analyzeItem(parseItem(PRICE_HELM), priceIndex));
    const answer = applyOutcome(base, base.components["market:p1"] as never, o);
    expect(answer.text).toMatch(/^\*\*Most similar ones ask 3 Orbs of Chance\.\*\*/);
    expect(answer.components["market:p1"]).toMatchObject({ collapsed: true });
    const facts = estimateFacts(o).join("\n");
    expect(facts).toMatch(/^Asking price from the trade site \(Test League\): Most similar ones ask 3 Orbs of Chance\./);
    expect(facts).toMatch(/never convert it/);
    const seen = estimateInResult(facts);
    expect(seen?.headline).toBe("Most similar ones ask 3 Orbs of Chance.");
    expect(seen?.numbers).toContain("3");
    // A sentence quoting another price in the same currency is removed; the app's own number stays.
    const text = "**Most similar ones ask 3 Orbs of Chance.**\n\nIt is a cheap base.\nSellers ask 40 chance orbs for it. Others ask 3 Orbs of Chance.";
    expect(withoutValueJudgements(text, seen!.headline, seen)).not.toContain("40 chance");
    expect(withoutValueJudgements(text, seen!.headline, seen)).toContain("Others ask 3 Orbs of Chance.");
  });
});

describe("listings that can't be converted and don't agree", () => {
  it("names an unknown currency without printing its id", async () => {
    const o = await run(new Api(80, mix(1, 9, "zzz-new")), { "Chaos Orb": 0.5 });
    expect(o).toMatchObject({ kind: "none", reason: "9 of the 10 similar listings with a price ask in a currency this app doesn't know, so they can't be priced" });
    expect(JSON.stringify(o)).not.toContain("zzz");
  });

  it("does not say there is no price when they had one but no rate", async () => {
    const o = await run(new Api(80, [...mix(1, 1, "chance"), ...mix(0, 1, "annul")].map((l, i) => ({ ...l, id: `m${i}` }))), {});
    expect(o).toMatchObject({ kind: "none" });
    if (o.kind === "none") expect(o.reason).toBe("the 3 similar listings with a price could not be converted to Exalted (no rate for their currency), too few to price from");
  });

  it("still says there is no price when the listings really have none", async () => {
    const o = await run(new Api(80, [{ id: "a" }, { id: "b" }, { id: "c" }]), {});
    expect(o).toMatchObject({ kind: "none", reason: "no similar listings with a price" });
  });

  it("will not name a price from asks that are far apart", async () => {
    const o = await run(new Api(80, [1, 2, 50, 60].map((a, i) => ({ id: `f${i}`, price: { amount: a, currency: "chance" } }))), {});
    expect(o).toMatchObject({ kind: "none", reason: "the 4 listings asking in Orbs of Chance are priced too far apart to price from" });
  });
});
