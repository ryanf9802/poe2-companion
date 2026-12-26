import type { MarketCardData } from "../market/types";
import { MAX_LISTINGS, MAX_SEARCHES, TradeError, type Listing, type TradeApi } from "./client";
import { estimatePrice, listedUnit, MIN_LISTINGS, SCATTERED, SITE_CAP, showEstimate, showSpread, spreadOf, type Estimate, type Listed, type SearchedFor, type Units } from "./estimate";
import type { MarketRow } from "../market/types";
import { planSearches, StatIndex, type SearchStep } from "./query";

// Decision 0027. One price check: up to 3 searches and 1 fetch, converted to Exalted and estimated.
// Called only after the player pressed Price check or asked a price question, and only with the setting on.

/** How long the same item's result is kept. */
export const CACHE_MS = 10 * 60 * 1000;
/** Said when a magic item's own base has listings of its own (a high item level and top tiers): sellers may ask more for it as a crafting base. No number: none was fetched. */
export const CRAFTING_BASE = "Some sellers ask more for it as a crafting base.";
/** Said when a unique had no listing on its own base (or the site doesn't know the base's name) and was searched by name alone. */
export const ANY_BASE = "None were found on this base, so other bases are included.";
/** Fewest results that make a search good enough to stop loosening. */
export const ENOUGH = 5;
/** More results than this from FEW_FILTERS filters or fewer says nothing about this item: it is the floor of a broad search. */
export const BROAD_TOTAL = 1000;
/** Modifier filters this few can't tell items apart when the results are that many. */
export const FEW_FILTERS = 2;

/**
 * The site's currency ids and the names it gives them, from its own list (GET /api/trade2/data/static, read 2026-12-16). Names the
 * exchange has no rate for are simply not converted. An id not here is never guessed at, and never printed.
 */
export const CURRENCY_NAMES: Record<string, string> = {
  wisdom: "Scroll of Wisdom",
  transmute: "Orb of Transmutation",
  "greater-orb-of-transmutation": "Greater Orb of Transmutation",
  "perfect-orb-of-transmutation": "Perfect Orb of Transmutation",
  aug: "Orb of Augmentation",
  "greater-orb-of-augmentation": "Greater Orb of Augmentation",
  "perfect-orb-of-augmentation": "Perfect Orb of Augmentation",
  chance: "Orb of Chance",
  alch: "Orb of Alchemy",
  chaos: "Chaos Orb",
  "greater-chaos-orb": "Greater Chaos Orb",
  "perfect-chaos-orb": "Perfect Chaos Orb",
  vaal: "Vaal Orb",
  regal: "Regal Orb",
  "greater-regal-orb": "Greater Regal Orb",
  "perfect-regal-orb": "Perfect Regal Orb",
  exalted: "Exalted Orb",
  "greater-exalted-orb": "Greater Exalted Orb",
  "perfect-exalted-orb": "Perfect Exalted Orb",
  divine: "Divine Orb",
  annul: "Orb of Annulment",
  artificers: "Artificer's Orb",
  "fracturing-orb": "Fracturing Orb",
  mirror: "Mirror of Kalandra",
  "hinekoras-lock": "Hinekora's Lock",
  "cryptic-key": "Cryptic Key",
  "lesser-jewellers-orb": "Lesser Jeweller's Orb",
  "greater-jewellers-orb": "Greater Jeweller's Orb",
  "perfect-jewellers-orb": "Perfect Jeweller's Orb",
  scrap: "Armourer's Scrap",
  whetstone: "Blacksmith's Whetstone",
  etcher: "Arcanist's Etcher",
  bauble: "Glassblower's Bauble",
  gcp: "Gemcutter's Prism",
  "transmutation-shard": "Transmutation Shard",
  "chance-shard": "Chance Shard",
  "regal-shard": "Regal Shard",
  "artificers-shard": "Artificer's Shard",
};

/** "Orb of Chance" is "Orbs of Chance", "Scroll of Wisdom" "Scrolls of Wisdom", "Chaos Orb" "Chaos Orbs": the word before " of ", else the last. */
export const plural = (name: string): string => (/ of /.test(name) ? name.replace(/^(.*?) of /, "$1s of ") : `${name}s`);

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
  | { kind: "asking"; /** The spread of a named item's listings, in Exalted (not one currency's asking price). */ spread?: true; /** With a spread: the middle of the sampled asking prices, in Exalted (for ranking). */ median?: number; league: string; searches: number; loosened: boolean; headline: string; detail: string; numbers: string[]; cached?: boolean }
  | { kind: "estimate"; estimate: Estimate; units: Units; league: string; searches: number; loosened: boolean; headline: string; detail: string; numbers: string[]; cached?: boolean };

/** The same item and the same filters: a key for the cache. */
export function cacheKey(card: MarketCardData, league: string): string {
  return JSON.stringify([league, card.gameVersion, card.name, card.searchName ?? "", card.searchType ?? "", card.category, card.corrupted ?? false, card.trade ?? null, card.lowRolls ?? false, card.rows.map((r) => [r.text, r.min, r.need, r.lowerMin ?? null])]);
}

export class PriceService {
  private async units(): Promise<Units> {
    return {
      regalInExalted: await this.d.exaltedPer("Regal Orb").catch(() => undefined),
      divineInExalted: await this.d.exaltedPer("Divine Orb").catch(() => undefined),
      alchInExalted: await this.d.exaltedPer("Orb of Alchemy").catch(() => undefined),
      augInExalted: await this.d.exaltedPer("Orb of Augmentation").catch(() => undefined),
      transmuteInExalted: await this.d.exaltedPer("Orb of Transmutation").catch(() => undefined),
    };
  }

  /** A check by name: the spread of what the sampled listings ask, converted to Exalted. Never one price and never a claim of what it sells for. */
  private async spread(prices: Array<number | undefined>, best: { total: number; result: string[]; loosened: boolean }, searches: number, league: string, listed: Listed | undefined): Promise<PriceOutcome> {
    const s = spreadOf(prices.filter((p): p is number => p !== undefined));
    if (!s) return { kind: "none", reason: prices.length ? "none of the listings could be converted to Exalted" : "no similar listings with a price", settled: true };
    const shown = showSpread(s, best.total, await this.units(), best.result.length, listed);
    return { kind: "asking", spread: true, median: s.median, league, searches, loosened: best.loosened, ...shown };
  }

  private readonly cache = new Map<string, { at: number; outcome: PriceOutcome }>();
  private readonly now: () => number;

  constructor(private readonly d: PriceDeps) {
    this.now = d.now ?? Date.now;
  }

  /** `patient`: one of a batch (a ranking), which waits longer for the site's limits than a single press does. */
  async check(card: MarketCardData, opts?: { patient?: boolean }): Promise<PriceOutcome> {
    if (!this.d.enabled()) return { kind: "off" };
    try {
      const league = await this.d.league();
      const key = cacheKey(card, league);
      const hit = this.cache.get(key);
      if (hit && this.now() - hit.at < CACHE_MS) return hit.outcome.kind === "estimate" || hit.outcome.kind === "asking" ? { ...hit.outcome, cached: true } : hit.outcome;
      const outcome = await this.run(card, league, !!opts?.patient);
      // Only an answer is kept; a failure is tried again on the next press (the limiter still holds requests back).
      if (outcome.kind === "estimate" || outcome.kind === "asking" || (outcome.kind === "none" && outcome.settled)) this.cache.set(key, { at: this.now(), outcome });
      return outcome;
    } catch (err) {
      return failure(err);
    }
  }

  private async run(card: MarketCardData, league: string, patient = false): Promise<PriceOutcome> {
    const stats = new StatIndex(await this.d.api.stats(card.gameVersion));
    const steps = planSearches(card, !!card.corrupted, stats);
    if (!Array.isArray(steps)) return { kind: "none", reason: steps.reason };
    const check = this.d.api.begin(patient ? { patient } : undefined);
    interface Found {
      id: string;
      total: number;
      result: string[];
      loosened: boolean;
      ignoredCorruption: boolean;
      searched?: SearchStep["searched"];
    }
    let best: Found | undefined;
    /** The last search that found enough listings to price from and was not broad. */
    let narrow: Found | undefined;
    let searches = 0;
    let anyBase = false;
    for (const step of steps.filter((s) => s.role !== "opinion")) {
      const nothing = !!best && best.total === 0;
      if ((step.when === "found" && nothing) || (step.when === "nothing" && (!nothing || searches >= MAX_SEARCHES))) continue;
      searches++;
      // The site may refuse a base type it names differently from the copy: that is "nothing on this base", and the name alone is still to try.
      const r = await check.search(league, step.query).catch((err: unknown) => {
        if (step.base && err instanceof TradeError && err.kind === "failed") return { id: "", total: 0, result: [] };
        throw err;
      });
      const found: Found = { ...r, loosened: step.loosened, ignoredCorruption: step.ignoredCorruption, ...(step.searched ? { searched: step.searched } : {}) };
      if (r.total >= MIN_LISTINGS && !broad(card, found)) narrow = found;
      if (!best || r.total > best.total) {
        best = found;
        anyBase = step.when === "nothing";
      }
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
    // A looser search that turned up everything gives way to the tighter one; with no tighter one there is no price to give.
    if (broad(card, best)) {
      if (!narrow) return { kind: "none", reason: couldNotNarrow(card, best), settled: true };
      best = narrow;
    }
    // A check by name shows the spread of the listings, so the ten fetched are spread across the result list (cheapest first) and not the ten cheapest.
    const listings = await check.fetch(league, best.id, card.spread ? sampleIds(best.result, MAX_LISTINGS) : best.result);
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
    const listed = mostAsked(listings, prices, rates);
    if (card.spread) return this.spread(prices, best, searches, league, listed);
    const noted = (detail: string): string => [detail, baseNote ? CRAFTING_BASE : "", anyBase ? ANY_BASE : ""].filter(Boolean).join(" ");
    const r = estimatePrice(prices, { ages, total: best.total, loosened: best.loosened, ignoredCorruption: best.ignoredCorruption, lowRolls: card.lowRolls });
    // Prices that couldn't be converted are not "no price", and a minority that could is not the market: the listings come cheapest first,
    // so the ones with no rate may be the cheap ones. Then say what they ask, or why they can't be read. Listings with no price don't count.
    const converted = prices.filter((p) => p !== undefined).length;
    const asked = listings.filter((l) => l.price).length;
    if (asked > converted && (!r.ok ? converted < MIN_LISTINGS : converted < asked - converted)) {
      const rest = listings.filter((l, i) => l.price && prices[i] === undefined);
      const asking = sameCurrency(rest, asked, converted, held, { league, searches, loosened: best.loosened, total: best.total });
      return asking.kind === "asking" ? { ...asking, detail: noted(asking.detail) } : asking;
    }
    if (!r.ok) return { kind: "none", reason: r.reason, settled: true };
    const units = await this.units();
    const shown = showEstimate(r.estimate, units, searchedFor(card, best.searched), { listed, lowRolls: card.lowRolls });
    return { kind: "estimate", estimate: r.estimate, units, league, searches, loosened: best.loosened, ...shown, detail: noted(shown.detail) };
  }
}

/** The currency more than half of the listings with a converted price ask in, or undefined when none does. */
function mostAsked(listings: Listing[], prices: Array<number | undefined>, rates: Map<string, number | undefined>): Listed | undefined {
  const counts = new Map<string, number>();
  let priced = 0;
  listings.forEach((l, i) => {
    if (!l.price || prices[i] === undefined) return;
    priced++;
    counts.set(l.price.currency, (counts.get(l.price.currency) ?? 0) + 1);
  });
  const top = [...counts.entries()].find(([, n]) => n * 2 > priced);
  const name = top && CURRENCY_NAMES[top[0]];
  const per = name ? rates.get(name) : undefined;
  return name && per ? listedUnit(name, per, plural(name)) : undefined;
}

/** The listing ids to fetch: `n` of them spread evenly across the list (cheapest first), the first and the last included. */
export function sampleIds(ids: readonly string[], n: number): string[] {
  if (ids.length <= n) return [...ids];
  return Array.from({ length: n }, (_, i) => ids[Math.round((i * (ids.length - 1)) / (n - 1))]!);
}

const trimNum = (n: number): string => String(Math.round(n * 100) / 100);

/** One filter in words: "87%+ total elemental resistance", "14+ added cold damage to attacks", "80+ maximum mana". */
export function describeFilter(r: MarketRow): { text: string; numbers: string[] } {
  const pct = /%/.test(r.text) || (!!r.pseudo && /resistance/i.test(r.text));
  const added = /^adds # to # (?:(\w+) )?damage to attacks$/i.exec(r.text.trim());
  const what = added ? `average added ${added[1] ? `${added[1].toLowerCase()} ` : ""}damage to attacks` : r.text.toLowerCase().replace(/^\+?#%?\s*(?:to |increased )?/, "").replace(/#%?\s*/g, "").replace(/\s+/g, " ").trim();
  const min = trimNum(Math.abs(r.min));
  return { text: `${r.negative ? "at most " : ""}${min}${pct ? "%" : ""}${r.negative ? "" : "+"} ${what}`, numbers: [min] };
}

const EQUIPMENT_WORDS: Record<string, string> = { dps: "DPS", pdps: "physical DPS", edps: "elemental DPS", ar: "armour", ev: "evasion", es: "energy shield" };

/** A rare searched by its modifiers (from the game data's tiers, or read from the copy), not by a name or a base type alone. */
const byRolls = (card: MarketCardData): boolean => !card.searchName && !card.spread && (!card.trade || (!!card.trade.fromText && card.trade.rarity !== "magic" && card.trade.tier === undefined));

/** A search that found so many with so few filters that its cheapest listings are not this item's price. */
function broad(card: MarketCardData, found: { total: number; searched?: SearchStep["searched"] }): boolean {
  if (!byRolls(card) || found.total <= BROAD_TOTAL) return false;
  // A weapon's DPS sums up its damage rolls. A defence minimum is mostly the base, so it does not count.
  if (Object.keys(found.searched?.equipment ?? {}).some((k) => k.endsWith("dps"))) return false;
  return (found.searched?.rows.length ?? card.rows.filter((r) => r.need === "must").length) <= FEW_FILTERS;
}

/** What a search asked for, in words, or undefined for one that asked for nothing to say. */
function searchedFor(card: MarketCardData, searched: SearchStep["searched"]): SearchedFor | undefined {
  return !searched || card.searchName || card.trade ? undefined : inWords(card, searched);
}

function inWords(card: MarketCardData, searched: NonNullable<SearchStep["searched"]>): SearchedFor | undefined {
  const parts = [...searched.rows.map(describeFilter), ...Object.entries(searched.equipment ?? {}).map(([k, v]) => ({ text: `${trimNum(v)}+ ${EQUIPMENT_WORDS[k] ?? k}`, numbers: [trimNum(v)] }))];
  if (!parts.length) return undefined;
  const slot = card.slot.toLowerCase();
  return { noun: slot.endsWith("s") ? slot : `${slot}s`, filters: listed(parts.map((p) => p.text)), numbers: parts.flatMap((p) => p.numbers) };
}

const listed = (words: string[]): string => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0]!);

/** Why there is no price: what was searched, and that it found too much to say anything. */
function couldNotNarrow(card: MarketCardData, found: { total: number; searched?: SearchStep["searched"] }): string {
  const count = found.total >= SITE_CAP ? `over ${SITE_CAP.toLocaleString("en-US")}` : found.total.toLocaleString("en-US");
  const searched = found.searched && inWords(card, found.searched);
  const what = searched ? `${count} similar ${searched.noun} match a search on ${searched.filters}` : `the search matched ${count} items`;
  return `couldn't narrow the price down: ${what}, too many to say what this one is worth`;
}

/** Several fetched listings ask in one currency that has no rate: say what they ask, in it. Or, with no name or no agreement, why there is no price. */
function sameCurrency(listings: Listing[], asked: number, converted: number, held: number | undefined, at: { league: string; searches: number; loosened: boolean; total: number }): PriceOutcome {
  const groups = new Map<string, number[]>();
  for (const l of listings) {
    if (!l.price) continue;
    const each = held ? (l.price.amount * held) / (l.stackSize ?? 1) : l.price.amount;
    groups.set(l.price.currency, [...(groups.get(l.price.currency) ?? []), each]);
  }
  const [id, amounts = []] = [...groups.entries()].sort((a, b) => b[1].length - a[1].length)[0] ?? [];
  const unconverted = { kind: "none" as const, settled: true, reason: converted ? `only ${converted} of the ${asked} similar listings with a price could be converted to Exalted (no rate for the others' currencies), too few to price from` : `${asked === 1 ? "the one similar listing" : `the ${asked} similar listings`} with a price could not be converted to Exalted (no rate for their currency), too few to price from` };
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
  return {
    kind: "asking",
    league: at.league,
    searches: at.searches,
    loosened: at.loosened,
    headline: `${who} similar ones ask ${ask}.`,
    detail: `${amounts.length === asked ? `All ${asked}` : `${amounts.length} of the ${asked}`} listings checked${at.total > asked ? `, out of ${at.total.toLocaleString("en-US")} on the site` : ""}. ${plural(name)} have no Exalted rate right now.`,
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
      `This is the only price you may state: it is the app's, from real listings, a competitive price to sell fast (at or near the cheapest comparable listings), not what most of them ask.${e.glut ? " Many of the cheapest listings sit unsold at the floor: say that it may not sell even at that price." : ""}${e.confidence === "low" ? " It is a rough guess: say so." : ""}`,
    ];
  }
  if (outcome.kind === "asking" && outcome.spread) {
    return [
      `Asking prices of listings on the trade site (${outcome.league}), a sample spread across the cheapest ones, in Exalted: ${outcome.headline}`,
      outcome.detail,
      "These are the only prices you may state, and only as asking prices of listings, never as what it sells for or is worth. To sell fast means pricing near the bottom, not the middle. Say where they come from (a sample across the cheapest listings, not all of them) when asked.",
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
  const i = lines.findIndex((l) => l.startsWith("Estimate from ") || l.startsWith("Asking price"));
  if (i < 0) return undefined;
  const headline = /: ((?:List it for|Worth|Similar ones are listed from|Asking prices (?:run from|are all)|The one listing asks|Only \d+ like it|(?:All|Most|Some) similar ones ask) .*)$/.exec(lines[i]!)?.[1] ?? "";
  const text = `${headline} ${lines[i + 1] ?? ""}`.replace(/\b\d+ (?:similar )?listings?\b/g, "");
  return { headline, numbers: [...text.matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]) };
}
