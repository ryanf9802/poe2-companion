import { describe, expect, it } from "vitest";
import { applyOutcome, withEstimate } from "./answer";
import { TradeError, type Listing, type SearchResponse, type TradeApi } from "./client";
import { HELM_CARD, STATS } from "./fixtures";
import { CACHE_MS, estimateInResult, PriceService, priceText } from "./service";
import { estimateFacts } from "./service";
import { priceAnswer } from "../market";
import { analyzeItem } from "../analyze";
import { parseItem } from "../item/parse";
import { PRICE_HELM, priceIndex } from "../market/pricefixtures";

class FakeApi implements TradeApi {
  searches: unknown[] = [];
  fetches: string[][] = [];
  statCalls = 0;
  constructor(
    private readonly totals: number[],
    private readonly listings: Listing[],
    private readonly fail?: TradeError,
  ) {}
  async stats() {
    this.statCalls++;
    return STATS;
  }
  begin() {
    return {
      search: async (_league: string, query: unknown): Promise<SearchResponse> => {
        if (this.fail) throw this.fail;
        const total = this.totals[this.searches.length] ?? 0;
        this.searches.push(query);
        return { id: "q", total, result: this.listings.slice(0, total).map((l) => l.id) };
      },
      fetch: async (_l: string, _q: string, ids: string[]) => {
        this.fetches.push(ids);
        return this.listings.filter((l) => ids.includes(l.id));
      },
    };
  }
}

const ex = (prices: number[], currency = "exalted"): Listing[] => prices.map((p, i) => ({ id: `l${i}`, price: { amount: p, currency } }));
const service = (api: TradeApi, over: { enabled?: () => boolean; now?: () => number } = {}) =>
  new PriceService({
    api,
    enabled: over.enabled ?? (() => true),
    league: async () => "Test League",
    exaltedPer: async (c) => ({ "Divine Orb": 100, "Regal Orb": 0.25, "Chaos Orb": 0.5 })[c],
    now: over.now,
  });

describe("PriceService", () => {
  const card = HELM_CARD();

  it("estimates from listings and shows the price, the range and the count", async () => {
    const api = new FakeApi([12], ex([2, 2, 3, 3, 4, 5, 6, 6, 8]));
    const o = await service(api).check(card);
    expect(o.kind).toBe("estimate");
    if (o.kind !== "estimate") return;
    expect(o.headline).toBe("List it for about 2 Exalted to sell fast.");
    expect(o.detail).toBe("The cheapest 9 of 12 ask 2 to 8 Exalted.");
    expect(api.searches).toHaveLength(1);
    expect(api.fetches).toHaveLength(1);
  });

  it("loosens only while there are fewer than 5 listings, in the card's order, and never past 3 searches", async () => {
    const api = new FakeApi([1, 2, 4], ex([2, 2, 3, 3]));
    const o = await service(api).check(card);
    expect(api.searches).toHaveLength(3);
    expect(o.kind).toBe("estimate");
    if (o.kind === "estimate") {
      expect(o.loosened).toBe(true);
      expect(o.estimate.confidence).toBe("low");
      expect(o.detail).toMatch(/worse items.*rough guess/);
    }
  });

  it("converts every currency with the live rates", async () => {
    const mixed: Listing[] = [...ex([0.1, 0.1, 0.12], "divine"), ...ex([10, 12, 14], "exalted").map((l, i) => ({ ...l, id: `e${i}` }))];
    const o = await service(new FakeApi([12], mixed)).check(card);
    expect(o.kind === "estimate" && o.estimate.used).toBe(6);
  });

  it("ignores listings in a currency it can't convert, and those without a price", async () => {
    const odd: Listing[] = [{ id: "x1", price: { amount: 5, currency: "mystery" } }, { id: "x2" }, ...ex([4, 4, 5, 5])];
    const o = await service(new FakeApi([12], odd)).check(card);
    expect(o.kind === "estimate" && o.estimate.unpriced).toBe(2);
  });

  it("gives no price, with the reason, when nothing comparable is listed", async () => {
    const none = await service(new FakeApi([0, 0, 0], [])).check(card);
    expect(none).toMatchObject({ kind: "none", reason: "no similar listings found" });
    const few = await service(new FakeApi([2], ex([4, 5]))).check(card);
    expect(few).toMatchObject({ kind: "none" });
  });

  it("reports a rate limit with how long to wait", async () => {
    const o = await service(new FakeApi([], [], new TradeError("rate_limited", "The trade site is rate limiting this app. Try again in 42 seconds.", 42))).check(card);
    expect(o).toMatchObject({ kind: "none", retryAfter: 42 });
    expect(priceText(o)).toMatch(/Try again in 42 seconds/);
  });

  it("says the trade site seems to be down, with no status code, and never keeps that as a price", async () => {
    const api = new FakeApi([], [], new TradeError("down", "the trade site seems to be down right now"));
    let begun = 0;
    const begin = api.begin.bind(api);
    api.begin = () => (begun++, begin());
    const s = service(api);
    const o = await s.check(card);
    expect(o).toMatchObject({ kind: "none", reason: "the trade site seems to be down right now" });
    expect(priceText(o)).toBe("**No price: the trade site seems to be down right now.** The filters to search by hand are below.");
    await s.check(card);
    expect(begun).toBe(2);
  });

  it("keeps the same item's result for 10 minutes and only that", async () => {
    let t = 0;
    const api = new FakeApi([9, 9], ex([2, 2, 3, 3, 4, 5, 6, 6, 8]));
    const s = service(api, { now: () => t });
    await s.check(card);
    t = CACHE_MS - 1;
    const again = await s.check(card);
    expect(api.searches).toHaveLength(1);
    expect(again.kind === "estimate" && again.cached).toBe(true);
    t = CACHE_MS + 1;
    await s.check(card);
    expect(api.searches).toHaveLength(2);
  });

  it("does not keep a failure", async () => {
    const api = new FakeApi([], [], new TradeError("failed", "x"));
    const s = service(api);
    await s.check(card);
    await s.check(card);
    expect(api.statCalls).toBe(2);
  });

  it("makes no call at all when the setting is off", async () => {
    const api = new FakeApi([12], ex([2, 2, 3]));
    const o = await service(api, { enabled: () => false }).check(card);
    expect(o).toEqual({ kind: "off" });
    expect(api.statCalls + api.searches.length + api.fetches.length).toBe(0);
  });
});

describe("the answer", () => {
  const report = analyzeItem(parseItem(PRICE_HELM), priceIndex);
  const listings = ex([2, 2, 3, 3, 4, 5, 6, 6, 8]);

  it("with a price: one bold line, one detail line, and the filters behind a control", async () => {
    const { answer } = await withEstimate(priceAnswer(report), service(new FakeApi([12], listings)));
    expect(answer.text).toBe("**List it for about 2 Exalted to sell fast.**\n\nThe cheapest 9 of 12 ask 2 to 8 Exalted.\n\n[[market:p1]]");
    expect(answer.components["market:p1"]).toMatchObject({ collapsed: true });
  });

  it("with no price: the reason first and the filters straight away", async () => {
    const { answer } = await withEstimate(priceAnswer(report), service(new FakeApi([0], [])));
    expect(answer.text).toMatch(/^\*\*No price: no similar listings found\.\*\*/);
    expect(answer.components["market:p1"]).not.toHaveProperty("collapsed");
  });

  it("with lookups off, or no service, it is exactly the card answer as before", async () => {
    const base = priceAnswer(report);
    expect((await withEstimate(base, undefined)).answer).toBe(base);
    expect((await withEstimate(base, service(new FakeApi([12], listings), { enabled: () => false }))).answer).toBe(base);
    expect(applyOutcome(base, base.components["market:p1"] as never, { kind: "off" })).toBe(base);
  });

  it("tells the model the estimate, and that it is the only price it may state", async () => {
    const o = await service(new FakeApi([12], listings)).check(card());
    const facts = estimateFacts(o).join("\n");
    expect(facts).toMatch(/^Estimate from 9 similar listings/);
    expect(estimateInResult(facts)).toMatchObject({ headline: "List it for about 2 Exalted to sell fast." });
    expect(estimateInResult(facts)?.numbers).toEqual(expect.arrayContaining(["2", "8"]));
    expect(estimateInResult("no estimate here")).toBeUndefined();
  });
});

function card() {
  return HELM_CARD();
}

describe("PriceService for items searched by type or name", () => {
  const runeCard = { ...HELM_CARD(), rows: [], trade: { type: "Greater Desert Rune", category: "currency.rune", amount: 2 } };
  const withAlch = (api: TradeApi, rates: Record<string, number | undefined>) =>
    new PriceService({ api, enabled: () => true, league: async () => "Test League", exaltedPer: async (c) => rates[c] });

  it("prices a stackable per one and then for the amount the player holds", async () => {
    // Ten stacks of 10, each listed at 5 Exalted: 0.5 each, so 2 held are 1 Exalted.
    const listings = ex([5, 5, 5, 5, 5, 5, 5, 5, 5, 5]).map((l) => ({ ...l, stackSize: 10 }));
    const o = await withAlch(new FakeApi([10], listings), {}).check(runeCard);
    expect(o).toMatchObject({ kind: "estimate", headline: "List it for about 1 Exalted to sell fast." });
  });

  it("shows the Orb of Alchemy below a Regal Orb, at the live rate", async () => {
    const listings = ex([0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1]);
    const o = await withAlch(new FakeApi([10], listings), { "Regal Orb": 0.25, "Orb of Alchemy": 0.05 }).check(HELM_CARD());
    expect(o).toMatchObject({ kind: "estimate", headline: "List it for about 2 Orbs of Alchemy to sell fast." });
  });

  it("says less than 1 Orb of Alchemy below that, and skips a unit with no rate", async () => {
    const listings = ex([0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01]);
    const cheap = await withAlch(new FakeApi([10], listings), { "Regal Orb": 0.25, "Orb of Alchemy": 0.05 }).check(HELM_CARD());
    expect(cheap).toMatchObject({ headline: "List it for less than 1 Orb of Alchemy to sell fast." });
    const noAlch = await withAlch(new FakeApi([10], listings), { "Regal Orb": 0.25 }).check(HELM_CARD());
    expect(noAlch).toMatchObject({ headline: "List it for less than 1 Regal Orb to sell fast." });
  });

  it("passes listing ages through, and says so when the cheapest listings are an old pile at the floor", async () => {
    const now = Date.parse("2026-12-15T12:00:00Z");
    const hours = [57, 29, 1, 37, 41, 27, 54, 38, 10, 81];
    const listings = ex(Array(10).fill(1)).map((l, i) => ({ ...l, indexed: new Date(now - hours[i]! * 3_600_000).toISOString() }));
    const o = await service(new FakeApi([1162], listings), { now: () => now }).check(HELM_CARD());
    // The filters the search used are named, and no worth is claimed beyond the listings.
    expect(o.kind === "estimate" && o.headline).toBe("Similar ones are listed from 1 Exalted, and it may not sell.");
    expect(o.kind === "estimate" && o.detail).toBe("1162 similar helmets with 67+ total maximum life, 35%+ fire resistance, 25%+ cold resistance and 80+ armour are listed, the cheapest at 1 Exalted, many for over a day. Rolls and modifiers these filters don't cover can be worth more.");
    const facts = estimateFacts(o).join("\n");
    expect(estimateInResult(facts)).toMatchObject({ headline: "Similar ones are listed from 1 Exalted, and it may not sell." });
    expect(estimateInResult(facts)?.numbers).toEqual(expect.arrayContaining(["1", "1162", "67", "35"]));
    // Under 1,000 listings and no age: priced as before.
    const plain = await service(new FakeApi([500], ex(Array(10).fill(1))), { now: () => now }).check(HELM_CARD());
    expect(plain.kind === "estimate" && plain.headline).toBe("List it for about 1 Exalted to sell fast.");
  });
});
