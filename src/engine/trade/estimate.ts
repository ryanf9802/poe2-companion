// Decision 0027. From asking prices to what to list an item for. Pure: no network, no clock.
// Prices are compared in Exalted Orbs (the caller converts with the live exchange rates), and shown as the listings ask them: each
// listing's own amount in its own currency, never converted.

/** Fewest usable listings that may set a price. Below this there is no number, never a guess. */
export const MIN_LISTINGS = 3;
/** Fewer usable listings than this, or a wide spread, makes it a rough guess. */
export const SOLID_LISTINGS = 5;
/** The cheapest listing is bait or a mistake (price fixing) only when it is isolated: under this share of the next one up. */
export const BAIT_SHARE = 0.4;
/** At most one listing in this many is dropped as bait: two or more cheap listings close together are the market. */
export const BAIT_ONE_IN = 5;
/**
 * The suggested price is for selling fast: this listing of the kept ones, cheapest first (0 is the cheapest), so the second cheapest. One
 * listing alone can be a mistake or a fixed price the bait rule didn't catch; two at or under a price mean a buyer can have it for that now.
 * A lower quartile would not do: with two cheap listings under eight dearer ones it lands on the dearer ones.
 */
export const COMPETE_AT = 1;
/** Prices this scattered (upper quartile over lower quartile) give no price at all. */
export const SCATTERED = 10;
/** The quartiles the scatter is measured between. */
export const LOWER_QUARTILE = 0.25;
export const UPPER_QUARTILE = 0.75;
/** A spread (upper quartile over lower) above this makes it a rough guess. */
export const WIDE_SPREAD = 3;

/** Fewer similar listings than this on the whole site: a thin market, never a confident price ("Only 7 like it are listed, asking about ..."). */
export const THIN_TOTAL = 10;

/** A glut at the floor (decision 0027): at least this many similar listings on the site... */
export const GLUT_MIN_TOTAL = 100;
/** ...the cheapest ones at or below this price (Exalted: the customary lowest price, with a little room for conversion)... */
export const GLUT_FLOOR = 1.1;
/** ...at least this share of the fetched listings at the floor... */
export const GLUT_AT_FLOOR = 0.8;
/** ...and, below GLUT_CROWD listings, at least this share of those, whose age is known, listed longer ago than this many hours... */
export const GLUT_OLD_HOURS = 24;
export const GLUT_OLD_SHARE = 0.5;
/** ...with at least this many such listings on a known age, or a few lucky ones could decide it. */
export const GLUT_MIN_AGED = 4;
/** From this many similar listings, bunching at the floor is enough: with that many equal or better items there, age isn't needed. */
export const GLUT_CROWD = 1000;
/** The site stops counting here: a total at or above it reads "over 10,000". */
export const SITE_CAP = 10000;

/** What one listing asks, in its own currency (the site's name for it, "Vaal Orb"). */
export interface Ask {
  amount: number;
  currency: string;
}

/** "Orb of Chance" is "Orbs of Chance", "Scroll of Wisdom" "Scrolls of Wisdom", "Chaos Orb" "Chaos Orbs": the word before " of ", else the last. */
export const plural = (name: string): string => (/ of /.test(name) ? name.replace(/^(.*?) of /, "$1s of ") : `${name}s`);

/** A currency as a price reads: "Chaos", "Exalted", "Divine", else the site's name, plural unless there is one. */
export function currencyName(currency: string, n: number): string {
  const short = /^(Chaos|Exalted|Divine) Orb$/.exec(currency)?.[1];
  return short ?? (n === 1 ? currency : plural(currency));
}

const amountText = (a: Ask): string => trim(a.amount);
/** "3 Vaal Orbs". */
export const askText = (a: Ask): string => `${amountText(a)} ${currencyName(a.currency, a.amount)}`;
/** "5 to 10 Chaos", one amount once; with two currencies each end has its own: "2 Chaos to 1 Divine". */
function rangeText(low: Ask, high: Ask): string {
  if (low.currency !== high.currency) return `${askText(low)} to ${askText(high)}`;
  return low.amount === high.amount ? askText(low) : `${amountText(low)} to ${askText(high)}`;
}
const exaltedAsk = (p: number): Ask => ({ amount: p, currency: "Exalted Orb" });

/** Items dumped at the lowest price and left unsold: what the floor listings look like. */
export interface Glut {
  /** What most of the floor listings ask (their median), and the least, Exalted. */
  top: number;
  cheapest: number;
  /** The same two as the listings ask them. */
  topAsk: Ask;
  cheapestAsk: Ask;
  /** The site's count of similar listings. */
  total: number;
  /** Most of the floor listings have been up for over a day. */
  old: boolean;
}

export interface Estimate {
  /** Suggested listing price to sell fast, Exalted, never rounded up past the listing it competes with. */
  price: number;
  /** What the listing the price is taken from, the cheapest and the dearest kept ask, each in its own currency. This is what is shown. */
  asks: { price: Ask; low: Ask; high: Ask };
  /** The cheapest and the dearest listing kept, Exalted. */
  low: number;
  high: number;
  /** Listings the estimate rests on (after dropping the unpriced and the bait). */
  used: number;
  /** Listings fetched. */
  seen: number;
  /** Dropped as unpriced or in a currency with no rate. */
  unpriced: number;
  /** Dropped as bait. */
  bait: number;
  confidence: "ok" | "low";
  /** The site's count of similar listings, when it is known. */
  total?: number;
  /** The search was loosened (worse items included) or ignored corruption. */
  loosened: boolean;
  ignoredCorruption: boolean;
  /** The site lists fewer than THIN_TOTAL similar items: the price is what the few ask, not a price to list at. */
  thin?: boolean;
  /** Set when the cheapest listings are a pile at the floor that has been sitting unsold. */
  glut?: Glut;
}

export interface EstimateContext {
  /** What each listing asks, one entry per entry of `prices`; one missing is taken to ask its price in Exalted. */
  asks?: Array<Ask | undefined>;
  /** Hours since each listing was listed, one entry per entry of `prices` (undefined when unknown). Nothing about the seller. */
  ages?: Array<number | undefined>;
  total?: number;
  loosened?: boolean;
  ignoredCorruption?: boolean;
  /** A unique whose every variable roll is low: no better than the cheapest copies, so the bottom is suggested. */
  lowRolls?: boolean;
}

export type EstimateResult = { ok: true; estimate: Estimate } | { ok: false; reason: string };

/** Linear interpolation between neighbours, on a sorted list. */
function at(sorted: number[], q: number): number {
  if (sorted.length === 1) return sorted[0]!;
  const pos = q * (sorted.length - 1);
  const i = Math.floor(pos);
  const frac = pos - i;
  return sorted[i]! + (sorted[Math.min(i + 1, sorted.length - 1)]! - sorted[i]!) * frac;
}

/** A sensible round number: coarser as the price grows. */
export function roundPrice(x: number): number {
  const step = x >= 1000 ? 100 : x >= 100 ? 10 : x >= 20 ? 5 : x >= 5 ? 1 : x >= 1 ? 0.5 : x >= 0.1 ? 0.1 : 0.01;
  return Number(Math.max(step, Math.round(x / step) * step).toFixed(2));
}

/**
 * A price as a player would type it, never rounded up past what it was read from (half a percent of room for conversion noise): to the
 * nearest 50 from 1000, 5 from 100, 1 from 10, 0.1 from 1, else 0.01.
 */
export function competitivePrice(x: number): number {
  const step = x >= 1000 ? 50 : x >= 100 ? 5 : x >= 10 ? 1 : x >= 1 ? 0.1 : 0.01;
  return Number(Math.max(step, Math.floor((x * 1.005) / step) * step).toFixed(2));
}

/** A glut at the floor, from what a price check already fetched. Pure. See the GLUT_ constants. */
export function findGlut(prices: Array<number | undefined>, ages: Array<number | undefined> | undefined, total: number | undefined, asks?: Array<Ask | undefined>): Glut | undefined {
  if (total === undefined || total < GLUT_MIN_TOTAL) return undefined;
  const rows = prices.map((p, i) => ({ p, age: ages?.[i], ask: asks?.[i] })).filter((r): r is { p: number; age: number | undefined; ask: Ask | undefined } => r.p !== undefined && Number.isFinite(r.p) && r.p > 0);
  if (!rows.length) return undefined;
  const floor = rows.filter((r) => r.p <= GLUT_FLOOR);
  if (floor.length / rows.length < GLUT_AT_FLOOR) return undefined;
  const aged = floor.filter((r) => r.age !== undefined);
  const old = aged.length >= GLUT_MIN_AGED && aged.filter((r) => r.age! > GLUT_OLD_HOURS).length / aged.length >= GLUT_OLD_SHARE;
  if (!old && total < GLUT_CROWD) return undefined;
  const byPrice = [...floor].sort((a, b) => a.p - b.p);
  const ps = byPrice.map((r) => r.p);
  const askOf = (r: (typeof byPrice)[number]): Ask => r.ask ?? exaltedAsk(r.p);
  return { top: at(ps, 0.5), cheapest: ps[0]!, topAsk: askOf(byPrice[Math.floor((byPrice.length - 1) / 2)]!), cheapestAsk: askOf(byPrice[0]!), total, old };
}

/** `prices`: one entry per fetched listing, in Exalted, or undefined when it had no price or no rate. */
export function estimatePrice(prices: Array<number | undefined>, ctx: EstimateContext = {}): EstimateResult {
  const seen = prices.length;
  const rows = prices
    .map((p, i) => ({ p, ask: ctx.asks?.[i] }))
    .filter((r): r is { p: number; ask: Ask | undefined } => r.p !== undefined && Number.isFinite(r.p) && r.p > 0)
    .sort((a, b) => a.p - b.p);
  const priced = rows.map((r) => r.p);
  const askOf = (i: number): Ask => rows[i]!.ask ?? exaltedAsk(rows[i]!.p);
  const unpriced = seen - priced.length;
  if (priced.length < MIN_LISTINGS) {
    return { ok: false, reason: priced.length ? `only ${priced.length} similar listing${priced.length === 1 ? "" : "s"} with a price, too few to price from` : "no similar listings with a price" };
  }
  // The searches ask for items at least as good as this one, cheapest first: the cheapest are what a buyer would take instead of this one.
  // Only an isolated listing far below the next one up is dropped, and at most one in five.
  let bait = 0;
  while (bait < Math.floor(priced.length / BAIT_ONE_IN) && priced[bait]! < priced[bait + 1]! * BAIT_SHARE) bait++;
  const kept = priced.slice(bait);
  if (kept.length < MIN_LISTINGS) return { ok: false, reason: `only ${kept.length} similar listing${kept.length === 1 ? "" : "s"} left once cheap bait was ignored, too few to price from` };
  const low = kept[0]!;
  const high = kept[kept.length - 1]!;
  // Low rolls: the cheapest itself, unless it sits far under the next (too few listings for it to have been dropped as bait).
  const pick = ctx.lowRolls && low >= kept[1]! * BAIT_SHARE ? 0 : COMPETE_AT;
  const suggested = kept[pick]!;
  const asks = { price: askOf(bait + pick), low: askOf(bait), high: askOf(rows.length - 1) };
  const [lower, upper] = [at(kept, LOWER_QUARTILE), at(kept, UPPER_QUARTILE)];
  if (upper / lower > SCATTERED) return { ok: false, reason: `the ${kept.length} listings are priced too far apart (${rangeText(asks.low, asks.high)}) to price from` };
  const wide = upper / lower > WIDE_SPREAD;
  const glut = findGlut(prices, ctx.ages, ctx.total, ctx.asks);
  const thin = ctx.total !== undefined && ctx.total < THIN_TOTAL;
  return {
    ok: true,
    estimate: {
      price: competitivePrice(suggested),
      asks,
      low,
      high,
      used: kept.length,
      seen,
      unpriced,
      bait,
      confidence: kept.length < SOLID_LISTINGS || wide || thin || !!ctx.loosened || !!ctx.ignoredCorruption ? "low" : "ok",
      ...(ctx.total !== undefined ? { total: ctx.total } : {}),
      loosened: !!ctx.loosened,
      ignoredCorruption: !!ctx.ignoredCorruption,
      ...(thin ? { thin } : {}),
      ...(glut ? { glut } : {}),
    },
  };
}

export interface Shown {
  /** The one bold line, without the bold marks: "List it for about 3 Exalted." */
  headline: string;
  /** "2 to 6 Exalted across 9 similar listings", with "rough guess" when confidence is low. */
  detail: string;
  /** Every number a sentence about this price may use, as they appear in the text. */
  numbers: string[];
}

const trim = (n: number): string => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

/** What a search was on, for a glut to say: the kind of item and the filters it asked for ("rings", "87%+ total elemental resistance and 14+ added cold damage to attacks"). */
export interface SearchedFor {
  noun: string;
  filters: string;
  /** Numbers in the filters, which a sentence about the result may repeat. */
  numbers: string[];
}

/**
 * A glut at the floor and how many are listed. With the filters the search used, it says so instead of claiming a worth: the filters can't see every roll that
 * makes an item valuable, so the floor of what they find is a listing price and not a value.
 */
function showGlut(g: Glut, searched?: SearchedFor): Shown {
  const numbers = [amountText(g.topAsk), amountText(g.cheapestAsk)];
  const headline = searched ? `Similar ones are listed from ${askText(g.topAsk)}, and it may not sell.` : `Worth ${askText(g.topAsk)} at most, and it may not sell.`;
  const cheapest = askText(g.cheapestAsk);
  const count = g.total >= SITE_CAP ? `over ${SITE_CAP.toLocaleString("en-US")}` : String(g.total);
  numbers.push(String(g.total >= SITE_CAP ? SITE_CAP : g.total), "10000");
  const old = g.old ? ", many for over a day" : "";
  if (searched) {
    numbers.push(...searched.numbers);
    return { headline, detail: `${count} similar ${searched.noun} with ${searched.filters} are listed, the cheapest at ${cheapest}${old}. Rolls and modifiers these filters don't cover can be worth more.`, numbers };
  }
  return { headline, detail: `${count} similar ones are listed, the cheapest at ${cheapest}${old}.`, numbers };
}

/** What the listings of a named item ask, bottom to top: four of the sampled listings, by their worth in Exalted. */
export interface Spread {
  low: number;
  lowerQuartile: number;
  median: number;
  high: number;
  /** How many listings the numbers are from. */
  sampled: number;
  /** What those four listings ask. */
  asks: { low: Ask; lowerQuartile: Ask; median: Ask; high: Ask };
}

/** The spread of a sample of asking prices (in Exalted), or undefined for none. Each point is a real listing, the lower one when between two. */
export function spreadOf(prices: ReadonlyArray<number | undefined>, asks?: ReadonlyArray<Ask | undefined>): Spread | undefined {
  const sorted = prices
    .map((p, i) => ({ p: p ?? 0, ask: asks?.[i] }))
    .filter((r) => r.p > 0)
    .sort((a, b) => a.p - b.p);
  if (!sorted.length) return undefined;
  const point = (q: number): { p: number; ask: Ask } => {
    const r = sorted[Math.floor((sorted.length - 1) * q)]!;
    return { p: r.p, ask: r.ask ?? exaltedAsk(r.p) };
  };
  const [low, q1, mid, high] = [point(0), point(0.25), point(0.5), point(1)];
  return { low: low.p, lowerQuartile: q1.p, median: mid.p, high: high.p, sampled: sorted.length, asks: { low: low.ask, lowerQuartile: q1.ask, median: mid.ask, high: high.ask } };
}

/**
 * The spread as the player reads it, each point as its listing asks it: the bottom, the lower quartile, the median and the top of the sample, and
 * how many are listed. Always "asking prices": nothing here says what an item sells for.
 */
export function showSpread(s: Spread, total: number, listedAcross: number): Shown {
  const { low, lowerQuartile, median, high } = s.asks;
  const points = [low, lowerQuartile, median, high];
  const one = points.every((p) => p.currency === low.currency);
  const [lo, q1, mid, hi] = points.map(one ? amountText : askText);
  const unit = one ? ` ${currencyName(high.currency, high.amount)}` : "";
  const count = total >= SITE_CAP ? `over ${SITE_CAP.toLocaleString("en-US")}` : String(total);
  const numbers = [...points.map(amountText), String(s.sampled), String(total), String(listedAcross)];
  const same = low.currency === high.currency && low.amount === high.amount;
  const headline = s.sampled === 1 ? `The one listing asks ${askText(low)}.` : same ? `Asking prices are all ${askText(low)}.` : `Asking prices run from ${rangeText(low, high)}: to sell fast, price near the bottom.`;
  const across = total <= s.sampled ? `all ${s.sampled} listed` : s.sampled >= listedAcross ? `the cheapest ${s.sampled} of ${count} listed` : `${s.sampled} sampled across the cheapest ${listedAcross} of ${count} listed`;
  const detail = s.sampled === 1 ? `Only one is listed. It is an asking price, not what it sells for.` : `${across}: lowest ${lo}, lower quartile ${q1}, median ${mid}, top of the sample ${hi}${unit}. These are asking prices, not what it sells for.`;
  return { headline, detail, numbers };
}

export function showEstimate(e: Estimate, searched?: SearchedFor, opts: { lowRolls?: boolean } = {}): Shown {
  if (e.glut) return showGlut(e.glut, searched);
  const { price, low, high } = e.asks;
  const numbers: string[] = [];
  const few = e.thin && e.total !== undefined ? `Only ${e.total} like it ${e.total === 1 ? "is" : "are"} listed, ` : "";
  if (few) numbers.push(String(e.total));
  numbers.push(amountText(price), amountText(low), amountText(high));
  const headline = few ? `${few}the cheaper ones asking about ${askText(price)}.` : `List it for about ${askText(price)} to sell fast.`;
  const range = rangeText(low, high);
  let sample: string;
  if (e.total !== undefined && e.total > e.seen) {
    sample = `The cheapest ${e.seen} of ${e.total >= SITE_CAP ? `over ${SITE_CAP.toLocaleString("en-US")}` : e.total.toLocaleString("en-US")}`;
    numbers.push(String(e.seen), String(Math.min(e.total, SITE_CAP)));
  } else {
    sample = `The ${e.used} similar listing${e.used === 1 ? "" : "s"}`;
    numbers.push(String(e.used));
  }
  const extra = [e.loosened ? "including some worse items" : "", e.ignoredCorruption ? "including uncorrupted ones" : "", e.confidence === "low" ? "rough guess" : ""].filter(Boolean);
  const detail = `${sample} ask ${range}${extra.length ? `, ${extra.join(", ")}` : ""}.${opts.lowRolls ? ` ${LOW_ROLLS}` : ""}`;
  return { headline, detail, numbers };
}

/** Said of a unique whose every variable roll is low. */
export const LOW_ROLLS = "Its rolls are low, so price it with the cheapest.";
