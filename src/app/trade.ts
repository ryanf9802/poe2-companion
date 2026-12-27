import { app } from "electron";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { TradeClient, TradeError, tradeUserAgent, type Listing, type StatEntry, type StatsCache, type TradeApi } from "../engine/trade/client";
import type { MarketCardData } from "../engine/market/types";
import type { CategoryPrices } from "../engine/exchange";
import { PriceService, type PriceOutcome } from "../engine/trade/service";
import { log } from "./log";
import { testMode } from "./testMode";
import { getSettings } from "./settings";
import { registerTestCommand } from "./testPlatform";
import { lookupBackends } from "./wiki";

// Decision 0027. The experimental trade lookups: off unless the player turned the setting on, read at every request.

export const tradeOn = (): boolean => getSettings().tradeLookups === true;

const statsFile = (): string => path.join(app.getPath("userData"), "trade-stats.json");

let real: TradeClient | undefined;
let service: PriceService | undefined;

/** A stand-in for the trade site in the app test: no network, scripted listings. */
let fake: FakeTrade | undefined;

function client(): TradeApi {
  if (fake) return fake;
  real ??= new TradeClient({
    userAgent: tradeUserAgent(app.getVersion()),
    enabled: tradeOn,
    store: {
      load: async () => JSON.parse(await readFile(statsFile(), "utf8")) as StatsCache,
      save: (c) => writeFile(statsFile(), JSON.stringify(c)),
    },
    onRequest: (i) => log("trade", { method: i.method, url: i.url.replace(/\?.*/, ""), status: i.status ?? null, ...(i.html !== undefined ? { html: i.html } : {}) }),
  });
  return real;
}

/** The service for price checks, or undefined while the setting is off (so no code path can reach the site). */
export function priceService(): PriceService | undefined {
  if (!tradeOn()) return undefined;
  service ??= new PriceService({
    api: { stats: (v) => client().stats(v), begin: (o) => client().begin(o) },
    enabled: tradeOn,
    league: async () => (fake ? "Test League" : (await lookupBackends().rates.rate("Divine Orb", "Exalted Orb")).league),
    exaltedPer: async (name) => {
      if (fake) return fake.rates[name];
      return (await lookupBackends().rates.rate(name, "Exalted Orb")).rate;
    },
  });
  return service;
}

/** For the model's price_check tool: undefined while the setting is off. */
export const tradeEstimate = (card: MarketCardData, opts?: { patient?: boolean }): Promise<PriceOutcome> | undefined => priceService()?.check(card, opts);

// ----- the app test -----

type Scenario = "normal" | "cheap" | "cheaper" | "dust" | "expensive" | "vaal" | "glut" | "chance" | "none" | "limited" | "down" | "ranked";

class FakeTrade implements TradeApi {
  scenario: Scenario = "normal";
  searches = 0;
  fetches = 0;
  /** A pause in every search (ms), so a batch's progress line can be seen. */
  delay = 0;
  /** What the last search was for: the "ranked" scenario prices each thing differently by it. */
  private last = "";
  statCalls = 0;
  /** Exalted per unit, as the exchange would say. */
  readonly rates: Record<string, number> = { "Divine Orb": 100, "Regal Orb": 0.25, "Orb of Alchemy": 0.05, "Vaal Orb": 3, "Exalted Orb": 1 };
  async stats(): Promise<StatEntry[]> {
    this.statCalls++;
    return [
      { id: "explicit.stat_life", text: "+# to maximum Life", type: "explicit" },
      { id: "explicit.stat_fire", text: "+#% to Fire Resistance", type: "explicit" },
      { id: "explicit.stat_recovery", text: "#% increased Recovery rate", type: "explicit" },
      { id: "explicit.stat_per_use", text: "#% increased Charges per use", type: "explicit" },
      { id: "pseudo.pseudo_total_life", text: "+# total maximum Life", type: "pseudo" },
      { id: "pseudo.pseudo_total_elemental_resistance", text: "+#% total Elemental Resistance", type: "pseudo" },
      { id: "explicit.stat_cold_attacks", text: "Adds # to # Cold damage to Attacks", type: "explicit" },
      { id: "explicit.stat_mana", text: "+# to maximum Mana", type: "explicit" },
    ];
  }
  begin(_opts?: { patient?: boolean }) {
    return {
      search: async (_league: string, query: unknown) => {
        this.searches++;
        this.last = JSON.stringify(query);
        if (this.delay) await new Promise((r) => setTimeout(r, this.delay));
        if (this.scenario === "down") throw new TradeError("down", "the trade site seems to be down right now");
        if (this.scenario === "limited") throw new TradeError("rate_limited", "The trade site is rate limiting this app. Try again in 42 seconds.", 42);
        if (!getSettings().tradeLookups) throw new TradeError("off", "off");
        const n = this.scenario === "none" ? 0 : 9;
        return { id: "q1", total: this.scenario === "glut" ? 1162 : n === 0 ? 0 : 30, result: Array.from({ length: n }, (_, i) => `l${i}`) };
      },
      fetch: async (): Promise<Listing[]> => {
        this.fetches++;
        // "ranked": the normal listings times a number between 1 and 9 that depends on what was searched for, so every item has a price of its own.
        let spreadOf = 1;
        for (const ch of this.last) spreadOf = (spreadOf * 31 + ch.charCodeAt(0)) % 9973;
        const times = this.scenario === "ranked" ? 1 + (spreadOf % 9) : 1;
        const prices = { ranked: [2, 2, 3, 3, 3, 4, 6, 6, 8].map((p) => p * times), normal: [2, 2, 3, 3, 3, 4, 6, 6, 8], cheap: [0.5, 0.5, 0.6, 0.75, 0.75, 1, 0.5, 0.75, 0.6], cheaper: [2, 3, 3, 3, 4, 3, 2, 4, 3], dust: [0.4, 0.5, 0.5, 0.5, 0.6, 0.5, 0.4, 0.6, 0.5], expensive: [0.9, 1, 1.1, 1.3, 1.2, 1.5, 1.8, 2, 3], vaal: [2, 3, 3, 3, 4, 4, 5, 5, 6], glut: [1, 1, 1, 1, 1, 1, 1, 1, 1], chance: [3, 3, 3, 3, 3, 3, 3, 3, 3] }[this.scenario as "normal"] ?? [];
        const currency = { expensive: "divine", cheap: "regal", cheaper: "alch", dust: "alch", chance: "chance", vaal: "vaal" }[this.scenario as "cheap"] ?? "exalted";
        // "chance" is listed in Orbs of Chance, which the fake exchange has no rate for. "cheap" is 0.5 to 1 Exalted listed in Regal Orbs; "cheaper" a few Orbs of Alchemy; "dust" under one.
        // "glut" is the magic flask of the live check: the cheapest at 1 Exalted, listed these many hours ago.
        const hours = [57, 29, 1, 37, 41, 27, 54, 38, 10];
        const indexed = (i: number): { indexed?: string } => (this.scenario === "glut" ? { indexed: new Date(Date.now() - hours[i]! * 3_600_000).toISOString() } : {});
        return prices.map((p, i) => ({ id: `l${i}`, price: { amount: this.scenario === "cheap" ? p * 4 : p, currency }, ...indexed(i) }));
      },
    };
  }
}

export function initTrade(): void {
  if (!testMode()) return;
  fake = new FakeTrade();
  registerTestCommand("tradeScenario", (c) => {
    fake!.scenario = (c.arg as Scenario) ?? "normal";
    service = undefined; // a fresh cache per scenario
    return true;
  });
  registerTestCommand("tradeDelay", (c) => {
    fake!.delay = Number(c.arg) || 0;
    return true;
  });
  registerTestCommand("tradeCalls", () => ({ searches: fake!.searches, fetches: fake!.fetches, stats: fake!.statCalls }));
  registerTestCommand("tradeReset", () => {
    fake!.searches = fake!.fetches = fake!.statCalls = 0;
    return true;
  });
}

/** A category's stand-in in the app test: six busy members, each worth a few Divine more than the last, scaled by the kind so a ranking of kinds has an order. */
export function testCategoryPrices(key: string, label: string): CategoryPrices {
  const base = key === "omens" ? 0.05 : key === "lineage" ? 0.6 : 0.2;
  const members = Array.from({ length: 6 }, (_, i) => ({ currency: { id: `Test/${key}/${i}`, name: `Test ${label} ${6 - i}` }, divine: base * (6 - i), volume: 50, volumeDivine: 50 * base * (6 - i) }));
  return { league: "Test League", hour: 0, matched: 6, members, divineInExalted: 100 };
}

/** The exchange's stand-in in the app test: Exalted per one, or undefined when the exchange "doesn't list it". */
export function testExchange(name: string): number | undefined {
  const fixed: Record<string, number> = { "Divine Orb": 100, "Chaos Orb": 0.2, "Orb of Chance": 0.1, "Orb of Annulment": 20 };
  if (fixed[name] !== undefined) return fixed[name];
  // Omens: a different price for each name, so a ranking has an order to show.
  if (/^Omen of /i.test(name)) return 5 + (name.length % 9) * 7;
  return undefined;
}
