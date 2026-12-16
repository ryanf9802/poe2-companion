import type { MarketCardData } from "../market/types";
import { MAX_SEARCHES, TradeError, type Listing, type TradeApi } from "./client";
import { estimatePrice, MIN_LISTINGS, SCATTERED, showEstimate, type Estimate, type Units } from "./estimate";
import { planSearches, StatIndex } from "./query";

// Decision 0027. One price check: up to 3 searches and 1 fetch, converted to Exalted and estimated.
// Called only after the player pressed Price check or asked a price question, and only with the setting on.

/** How long the same item's result is kept. */
export const CACHE_MS = 10 * 60 * 1000;
/** Said when a magic item's own base has listings of its own (a high item level and top tiers): sellers may ask more for it as a crafting base. No number: none was fetched. */
export const CRAFTING_BASE = "Some sellers ask more for it as a crafting base.";
/** Fewest results that make a search good enough to stop loosening. */
export const ENOUGH = 5;

/**
 * The site's currency ids, by the exchange's names. An id not here is never guessed at: its listings are not converted, and it is
 * never printed. "chance" was seen in live listings of a unique (3 Orbs of Chance each); the other ids were already here.
 */
const CURRENCY_NAMES: Record<string, string> = {
  exalted: "Exalted Orb",
  divine: "Divine Orb",
  chaos: "Chaos Orb",
  regal: "Regal Orb",
  alch: "Orb of Alchemy",
  aug: "Orb of Augmentation",
  transmute: "Orb of Transmutation",
  vaal: "Vaal Orb",
  annul: "Orb of Annulment",
  mirror: "Mirror of Kalandra",
  chance: "Orb of Chance",
};

const plural = (name: string): string => name.replace(/^Orb of /, "Orbs of ").replace(/^Mirror of /, "Mirrors of ").replace(/Orb$/, "Orbs");

export interface PriceDeps {
  api: TradeApi;
  /** Read at the start and before every request: the player's setting. */
  enabled: () => boolean;
  /** The league the exchange data is for, as exchange.ts finds it. */
  league: () => Promise<string>;
  /** How many Exalted one of this currency (by name) is worth, or undefined when there is no rate. */
  exaltedPer: (currency: string) => Promise<number | undefined>;
  now?: () => number;
}

export type PriceOutcome =
  | { kind: "off" }
  | { kind: "none"; reason: string; retryAfter?: number; /** The site answered and there is nothing to compare: kept like an estimate. */ settled?: boolean }
  /** Too few listings could be converted to Exalted, but several ask in one currency: what they ask, in that currency. Never a converted or estimated number. */
  | { kind: "asking"; league: string; searches: number; loosened: boolean; headline: string; detail: string; numbers: string[]; cached?: boolean }
  | { kind: "estimate"; estimate: Estimate; units: Units; league: string; searches: number; loosened: boolean; headline: string; detail: string; numbers: string[]; cached?: boolean };

/** The same item and the same filters: a key for the cache. */
export function cacheKey(card: MarketCardData, league: string): string {
  return JSON.stringify([league, card.gameVersion, card.name, card.searchName ?? "", card.category, card.corrupted ?? false, card.trade ?? null, card.rows.map((r) => [r.text, r.min, r.need, r.lowerMin ?? null])]);
}

export class PriceService {
  private readonly cache = new Map<string, { at: number; outcome: PriceOutcome }>();
  private readonly now: () => number;

  constructor(private readonly d: PriceDeps) {
    this.now = d.now ?? Date.now;
  }

  async check(card: MarketCardData): Promise<PriceOutcome> {
    if (!this.d.enabled()) return { kind: "off" };
    try {
      const league = await this.d.league();
      const key = cacheKey(card, league);
      const hit = this.cache.get(key);
      if (hit && this.now() - hit.at < CACHE_MS) return hit.outcome.kind === "estimate" || hit.outcome.kind === "asking" ? { ...hit.outcome, cached: true } : hit.outcome;
      const outcome = await this.run(card, league);
      // Only an answer is kept; a failure is tried again on the next press (the limiter still holds requests back).
      if (outcome.kind === "estimate" || outcome.kind === "asking" || (outcome.kind === "none" && outcome.settled)) this.cache.set(key, { at: this.now(), outcome });
      return outcome;
    } catch (err) {
      return failure(err);
    }
  }

  private async run(card: MarketCardData, league: string): Promise<PriceOutcome> {
    const stats = new StatIndex(await this.d.api.stats(card.gameVersion));
    const steps = planSearches(card, !!card.corrupted, stats);
    if (!Array.isArray(steps)) return { kind: "none", reason: steps.reason };
    const check = this.d.api.begin();
    let best: { id: string; total: number; result: string[]; loosened: boolean; ignoredCorruption: boolean } | undefined;
    let searches = 0;
    for (const step of steps.filter((s) => s.role !== "opinion")) {
      const r = await check.search(league, step.query);
      searches++;
      if (!best || r.total > best.total) best = { ...r, loosened: step.loosened, ignoredCorruption: step.ignoredCorruption };
      if (r.total >= ENOUGH) break;
    }
    // A second opinion (a magic item's own base and rarity) only after the ceiling is known and while the budget allows: it never sets the price.
    let baseNote = false;
    const opinion = steps.find((s) => s.role === "opinion");
    if (opinion && best && best.total >= ENOUGH && searches < MAX_SEARCHES) {
      const r = await check.search(league, opinion.query);
      searches++;
      baseNote = r.total > 0;
    }
    if (!best || best.total === 0 || !best.result.length) return { kind: "none", reason: "no similar listings found", settled: true };
    const listings = await check.fetch(league, best.id, best.result);
    const rates = new Map<string, number | undefined>();
    for (const l of listings) {
      const name = l.price && CURRENCY_NAMES[l.price.currency];
      if (name && !rates.has(name)) rates.set(name, name === "Exalted Orb" ? 1 : await this.d.exaltedPer(name).catch(() => undefined));
    }
    // A stackable's price is for the whole stack: per one, then for the amount the player holds.
    const held = card.trade?.amount;
    const prices = listings.map((l) => {
      const name = l.price && CURRENCY_NAMES[l.price.currency];
      const per = name ? rates.get(name) : undefined;
      if (!l.price || per === undefined) return undefined;
      return held ? (l.price.amount * per * held) / (l.stackSize ?? 1) : l.price.amount * per;
    });
    // Ages in hours, from the listing time only: nothing about the seller is read or kept.
    const at = this.now();
    const ages = listings.map((l) => {
      const t = l.indexed ? Date.parse(l.indexed) : NaN;
      return Number.isFinite(t) ? Math.max(0, (at - t) / 3_600_000) : undefined;
    });
    const r = estimatePrice(prices, { ages, total: best.total, loosened: best.loosened, ignoredCorruption: best.ignoredCorruption });
    if (!r.ok) {
      const converted = prices.filter((p) => p !== undefined).length;
      const asked = listings.filter((l) => l.price).length;
      // Prices that couldn't be converted are not "no price": say what they ask, or why they can't be read.
      if (converted < MIN_LISTINGS && asked > converted) return sameCurrency(listings, asked, held, { league, searches, loosened: best.loosened, total: best.total });
      return { kind: "none", reason: r.reason, settled: true };
    }
    const units: Units = {
      regalInExalted: await this.d.exaltedPer("Regal Orb").catch(() => undefined),
      divineInExalted: await this.d.exaltedPer("Divine Orb").catch(() => undefined),
      alchInExalted: await this.d.exaltedPer("Orb of Alchemy").catch(() => undefined),
      augInExalted: await this.d.exaltedPer("Orb of Augmentation").catch(() => undefined),
      transmuteInExalted: await this.d.exaltedPer("Orb of Transmutation").catch(() => undefined),
    };
    const shown = showEstimate(r.estimate, units);
    return { kind: "estimate", estimate: r.estimate, units, league, searches, loosened: best.loosened, ...shown, ...(baseNote ? { detail: `${shown.detail} ${CRAFTING_BASE}` } : {}) };
  }
}

/** Several fetched listings ask in one currency that has no rate: say what they ask, in it. Or, with no name or no agreement, why there is no price. */
function sameCurrency(listings: Listing[], asked: number, held: number | undefined, at: { league: string; searches: number; loosened: boolean; total: number }): PriceOutcome {
  const groups = new Map<string, number[]>();
  for (const l of listings) {
    if (!l.price) continue;
    const each = held ? (l.price.amount * held) / (l.stackSize ?? 1) : l.price.amount;
    groups.set(l.price.currency, [...(groups.get(l.price.currency) ?? []), each]);
  }
  const [id, amounts = []] = [...groups.entries()].sort((a, b) => b[1].length - a[1].length)[0] ?? [];
  const unconverted = { kind: "none" as const, settled: true, reason: `${asked === 1 ? "the one similar listing" : `the ${asked} similar listings`} with a price could not be converted to Exalted (no rate for their currency), too few to price from` };
  if (!id || amounts.length < MIN_LISTINGS) return unconverted;
  const name = CURRENCY_NAMES[id];
  if (!name) return { kind: "none", settled: true, reason: `${amounts.length} of the ${asked} similar listings with a price ask in a currency this app doesn't know, so they can't be priced` };
  const sorted = [...amounts].sort((a, b) => a - b);
  const low = sorted[0]!;
  const high = sorted[sorted.length - 1]!;
  if (low <= 0 || high / low > SCATTERED) return { kind: "none", settled: true, reason: `the ${amounts.length} listings asking in ${plural(name)} are priced too far apart to price from` };
  const num = (n: number): string => String(Math.round(n * 100) / 100);
  const unit = (n: number): string => (n === 1 ? name : plural(name));
  const ask = num(low) === num(high) ? `${num(low)} ${unit(low)}` : `${num(low)} to ${num(high)} ${plural(name)}`;
  const who = amounts.length === asked ? "All" : amounts.length * 2 > asked ? "Most" : "Some";
  const site = at.total > asked ? `; ${at.total.toLocaleString("en-US")} are listed on the site` : "";
  return {
    kind: "asking",
    league: at.league,
    searches: at.searches,
    loosened: at.loosened,
    headline: `${who} similar ones ask ${ask}.`,
    detail: `${amounts.length === asked ? `All ${asked}` : `${amounts.length} of the ${asked}`} listings checked ask in ${plural(name)}${site}. These are asking prices; there is no rate to Exalted for them, so nothing is converted or estimated.`,
    numbers: [...new Set([num(low), num(high), String(amounts.length), String(asked), String(at.total)])],
  };
}

function failure(err: unknown): PriceOutcome {
  if (err instanceof TradeError) {
    if (err.kind === "off") return { kind: "off" };
    return { kind: "none", reason: err.message.replace(/\.$/, ""), ...(err.retryAfter ? { retryAfter: err.retryAfter } : {}) };
  }
  return { kind: "none", reason: `couldn't work out a league or rates (${err instanceof Error ? err.message : "unknown error"})` };
}

/** The lines the player sees: bold price, one detail line. Or, with no price, the reason (the card then shows straight away). */
export function priceText(o: PriceOutcome): string | undefined {
  if (o.kind === "estimate" || o.kind === "asking") return `**${o.headline}**\n\n${o.detail}`;
  if (o.kind === "none") return `**No price: ${o.reason}.** The filters to search by hand are below.`;
  return undefined;
}

/** What the model's price_check result says about a price, so it can state it and nothing else. */
export function estimateFacts(outcome: PriceOutcome): string[] {
  if (outcome.kind === "estimate") {
    const e = outcome.estimate;
    return [
      `Estimate from ${e.used} similar listings on the trade site (${outcome.league}${outcome.loosened ? ", a looser search: some listings are worse items than this one" : ""}${outcome.estimate.ignoredCorruption ? ", ignoring corruption" : ""}): ${outcome.headline}`,
      `${outcome.detail}${e.bait ? ` ${e.bait} suspiciously cheap listing${e.bait === 1 ? " was" : "s were"} ignored.` : ""}`,
      `This is the only price you may state: it is the app's, from real listings. Asking prices run above what items sell for, and the estimate already allows for that.${e.glut ? " Many of the cheapest listings sit unsold at the floor: say that it may not sell even at that price." : ""}${e.confidence === "low" ? " It is a rough guess: say so." : ""}`,
    ];
  }
  if (outcome.kind === "asking") {
    return [
      `Asking price from the trade site (${outcome.league}${outcome.loosened ? ", a looser search: some listings are worse items than this one" : ""}): ${outcome.headline}`,
      outcome.detail,
      "This is the only price you may state, in that currency: it is what real listings ask, not converted to Exalted and not an estimate of what it sells for. Say so if asked; never convert it.",
    ];
  }
  if (outcome.kind === "none") return [`No price: ${outcome.reason}. Say that there is no price and why, in one short line; never state or guess one.`];
  return [];
}

/** From a price_check tool result: the estimate's headline and the numbers a sentence may use, or undefined when the result has no estimate. */
export function estimateInResult(output: string): { headline: string; numbers: string[] } | undefined {
  const lines = output.split("\n");
  const i = lines.findIndex((l) => l.startsWith("Estimate from ") || l.startsWith("Asking price from "));
  if (i < 0) return undefined;
  const headline = /: ((?:List it for|Worth|Only \d+ like it|(?:All|Most|Some) similar ones ask) .*)$/.exec(lines[i]!)?.[1] ?? "";
  const text = `${headline} ${lines[i + 1] ?? ""}`.replace(/\b\d+ (?:similar )?listings?\b/g, "");
  return { headline, numbers: [...text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]) };
}
