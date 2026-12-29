import { describe, expect, it } from "vitest";
import { gemPriceAnswer, priceAnswer } from "../market";
import { parseGem } from "../gem/parse";
import { analyzeItem } from "../analyze";
import { parseItem } from "../item/parse";
import { PRICE_CURRENCY, priceIndex } from "../market/pricefixtures";
import type { Listing, SearchResponse, TradeApi } from "./client";
import { NOT_LISTED, priceCurrency } from "./answer";
import { STATS } from "./fixtures";
import { PriceService } from "./service";

const RUNE = "Item Class: Runes\nRarity: Currency\nGreater Desert Rune\n--------\nStack Size: 2/10";
const base = (text: string) => priceAnswer(analyzeItem(parseItem(text), priceIndex));
const notListed = async (): Promise<string> => {
  throw new Error("Nobody traded Greater Desert Rune on the exchange in the last full hour (Test).");
};

const api = (listings: Listing[]): TradeApi => ({
  stats: async () => STATS,
  begin: () => ({
    search: async (): Promise<SearchResponse> => ({ id: "q", total: Math.max(listings.length, 12), result: listings.map((l) => l.id) }),
    fetch: async () => listings,
  }),
});
const service = (listings: Listing[]) => new PriceService({ api: api(listings), enabled: () => true, league: async () => "L", exaltedPer: async () => undefined });

describe("priceCurrency", () => {
  it("is the exchange's rate when it lists the item", async () => {
    const r = await priceCurrency(base(PRICE_CURRENCY), async () => "3 Divine Orb = 420 Exalted Orb");
    expect(r).toEqual({ text: "**3 Divine Orb = 420 Exalted Orb**", components: {} });
  });

  it("recognises the exchange's own words for 'not listed'", () => {
    expect(NOT_LISTED.test("Nobody traded A and B on the exchange")).toBe(true);
    expect(NOT_LISTED.test("The currency exchange data isn't available right now (500).")).toBe(false);
  });

  it("with lookups off, a rune the exchange doesn't list gets the card with its name to copy, and nothing is sent", async () => {
    const r = await priceCurrency(base(RUNE), notListed);
    expect(r.text).toBe('**Search "Greater Desert Rune".**\n\n[[market:p1]]');
    expect(r.components["market:p1"]).toMatchObject({ trade: { type: "Greater Desert Rune" } });
    expect(r.outcome).toBeUndefined();
  });

  it("with lookups on, it is priced from a trade search by name", async () => {
    const listings: Listing[] = Array.from({ length: 6 }, (_, i) => ({ id: `l${i}`, price: { amount: 3, currency: "exalted" }, stackSize: 1 }));
    const r = await priceCurrency(base(RUNE), notListed, service(listings));
    expect(r.text).toMatch(/^\*\*List it for about 6 Exalted to sell fast\.\*\*/);
    expect(r.components["market:p1"]).toMatchObject({ collapsed: true });
  });

  it("says when the exchange can't be reached, which isn't 'not listed'", async () => {
    const r = await priceCurrency(base(RUNE), async () => {
      throw new Error("The currency exchange data isn't available right now (500).");
    });
    expect(r.text).toMatch(/^\*\*Can't reach the currency exchange\./);
    expect(r.components).toEqual({});
  });
});

describe("a gem's price check", () => {
  it("has the card and the headline", () => {
    const text = "Item Class: Skill Gems\nRarity: Gem\nSpark\n--------\nLightning, Spell\nLevel: 14\nQuality: +10% (augmented)\n--------\nSockets: G G";
    const a = gemPriceAnswer(parseGem(text), "9.9.9.9");
    expect(a.text).toBe('**Search "Spark".**\n\n[[market:p1]]');
    expect(a.components["market:p1"]).toMatchObject({ trade: { type: "Spark", gemLevel: 14, quality: 10, gemSockets: 2 } });
  });
});
