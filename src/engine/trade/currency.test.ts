import { describe, expect, it } from "vitest";
import { applyOutcome } from "./answer";
import type { Listing, SearchResponse, TradeApi } from "./client";
import { HELM_CARD, STATS } from "./fixtures";
import { CURRENCY_NAMES, estimateFacts, estimateInResult, plural, PriceService, priceText } from "./service";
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
    expect(o.detail).toBe("9 of the 10 listings checked, out of 4,102 on the site. Orbs of Chance have no Exalted rate right now.");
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

describe("a minority that converts is not the market", () => {
  const chaosRate = { "Chaos Orb": 0.5 };
  it("3 converted and 7 not: says what the 7 ask, no estimate", async () => {
    expect(await run(new Api(900, mix(3, 7, "chance")), chaosRate)).toMatchObject({ kind: "asking", headline: "Most similar ones ask 3 Orbs of Chance." });
  });
  it("3 converted and 7 in a currency this app doesn't know: an honest reason, no estimate", async () => {
    const o = await run(new Api(900, mix(3, 7, "zzz-new")), chaosRate);
    expect(o).toMatchObject({ kind: "none" });
    expect(JSON.stringify(o)).not.toContain("zzz");
  });
  it("3 converted and 7 that ask in scattered currencies: says only 3 could be read", async () => {
    const odd = [...mix(3, 0, "chance"), ...["wisdom", "scrap", "etcher", "bauble", "whetstone", "gcp", "mirror"].map((c, i) => ({ id: `k${i}`, price: { amount: 1, currency: c } }))];
    const o = await run(new Api(900, odd), { "Chaos Orb": 0.5 });
    expect(o).toMatchObject({ kind: "none", reason: "only 3 of the 10 similar listings with a price could be converted to Exalted (no rate for the others' currencies), too few to price from" });
  });
  it("5 and 5 is still an estimate, and so is 7 and 3", async () => {
    expect((await run(new Api(900, mix(5, 5, "chance")), chaosRate)).kind).toBe("estimate");
    expect((await run(new Api(900, mix(7, 3, "chance")), chaosRate)).kind).toBe("estimate");
  });
  it("listings with no price at all are left out of the comparison", async () => {
    const o = await run(new Api(900, [...mix(3, 2, "chance"), ...[1, 2, 3, 4, 5].map((i) => ({ id: `n${i}` }))]), chaosRate);
    expect(o.kind).toBe("estimate");
  });
});

describe("the currency table", () => {
  it("pluralises every name", () => {
    expect(plural("Greater Orb of Transmutation")).toBe("Greater Orbs of Transmutation");
    expect(plural("Gemcutter's Prism")).toBe("Gemcutter's Prisms");
    expect(plural("Scroll of Wisdom")).toBe("Scrolls of Wisdom");
    expect(plural("Hinekora's Lock")).toBe("Hinekora's Locks");
    expect(plural("Perfect Chaos Orb")).toBe("Perfect Chaos Orbs");
    expect(plural("Mirror of Kalandra")).toBe("Mirrors of Kalandra");
    expect(plural("Orb of Chance")).toBe("Orbs of Chance");
    for (const name of Object.values(CURRENCY_NAMES)) expect(plural(name)).not.toBe(name);
  });
  it("has the 38 ids of the site's list", () => {
    expect(Object.keys(CURRENCY_NAMES)).toHaveLength(38);
    expect(CURRENCY_NAMES["greater-jewellers-orb"]).toBe("Greater Jeweller's Orb");
  });
  it("the stated-price filter catches an amount in any of them, and not a chance to block", () => {
    const keep = (s: string): string => withoutValueJudgements(`**Head.**\n\n${s}`, "Head.", { numbers: ["3"] });
    for (const name of Object.values(CURRENCY_NAMES)) {
      expect(keep(`Sellers ask 40 ${plural(name)}.`), name).not.toContain("40");
      expect(keep(`Sellers ask 3 ${name}.`), name).toContain("3 ");
    }
    for (const s of ["It has 3 chance to block.", "It gives 20% chance to freeze.", "A 5 chance of luck."]) expect(keep(s)).toContain(s);
  });
});
