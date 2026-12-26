// Decision 0027. From asking prices to what to list an item for. Pure: no network, no clock.
// Every price is in Exalted Orbs (the caller converts with the live exchange rates).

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

/** Items dumped at the lowest price and left unsold: what the floor listings look like. */
export interface Glut {
  /** What most of the floor listings ask (their median), and the least, Exalted. */
  top: number;
  cheapest: number;
  /** The site's count of similar listings. */
  total: number;
  /** Most of the floor listings have been up for over a day. */
  old: boolean;
}

export interface Estimate {
  /** Suggested listing price to sell fast, Exalted, never rounded up past the listing it competes with. */
  price: number;
  /** The same before rounding, so it converts back to a listing's own currency exactly. */
  ask?: number;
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
export function findGlut(prices: Array<number | undefined>, ages: Array<number | undefined> | undefined, total: number | undefined): Glut | undefined {
  if (total === undefined || total < GLUT_MIN_TOTAL) return undefined;
  const rows = prices.map((p, i) => ({ p, age: ages?.[i] })).filter((r): r is { p: number; age: number | undefined } => r.p !== undefined && Number.isFinite(r.p) && r.p > 0);
  if (!rows.length) return undefined;
  const floor = rows.filter((r) => r.p <= GLUT_FLOOR);
  if (floor.length / rows.length < GLUT_AT_FLOOR) return undefined;
  const aged = floor.filter((r) => r.age !== undefined);
  const old = aged.length >= GLUT_MIN_AGED && aged.filter((r) => r.age! > GLUT_OLD_HOURS).length / aged.length >= GLUT_OLD_SHARE;
  if (!old && total < GLUT_CROWD) return undefined;
  const ps = floor.map((r) => r.p);
  return { top: at([...ps].sort((a, b) => a - b), 0.5), cheapest: Math.min(...ps), total, old };
}

/** `prices`: one entry per fetched listing, in Exalted, or undefined when it had no price or no rate. */
export function estimatePrice(prices: Array<number | undefined>, ctx: EstimateContext = {}): EstimateResult {
  const seen = prices.length;
  const priced = prices.filter((p): p is number => p !== undefined && Number.isFinite(p) && p > 0).sort((a, b) => a - b);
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
  const suggested = ctx.lowRolls && low >= kept[1]! * BAIT_SHARE ? low : kept[COMPETE_AT]!;
  const [lower, upper] = [at(kept, LOWER_QUARTILE), at(kept, UPPER_QUARTILE)];
  if (upper / lower > SCATTERED) return { ok: false, reason: `the ${kept.length} listings are priced too far apart (${trim(low)} to ${trim(upper)} Exalted) to price from` };
  const wide = upper / lower > WIDE_SPREAD;
  const glut = findGlut(prices, ctx.ages, ctx.total);
  const thin = ctx.total !== undefined && ctx.total < THIN_TOTAL;
  return {
    ok: true,
    estimate: {
      price: competitivePrice(suggested),
      ask: suggested,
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

/** What the estimate is shown in: how many Exalted each of these is worth now (any may be unknown). */
export interface Units {
  regalInExalted?: number;
  divineInExalted?: number;
  alchInExalted?: number;
  augInExalted?: number;
  transmuteInExalted?: number;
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

interface Unit {
  /** How many Exalted one of it is worth. */
  per: number;
  one: string;
  many: string;
  /** Reached at this share of one (the Divine counts from 0.8: "about 1 Divine" is still a Divine). */
  from: number;
}

/**
 * The units a price can be shown in, biggest first. Divine, Exalted and Regal Orb are the fixed main units (a missing rate drops
 * Divine or Regal). Below a Regal come the Orb of Alchemy, the Orb of Augmentation and the Orb of Transmutation, each only when it has a
 * rate and is worth less than the unit above it, so an Alchemy worth more than a Regal is never used.
 */
function unitsOf(u: Units): Unit[] {
  const list: Unit[] = [];
  if (u.divineInExalted) list.push({ per: u.divineInExalted, one: "Divine", many: "Divine", from: 0.8 });
  list.push({ per: 1, one: "Exalted", many: "Exalted", from: 1 });
  if (u.regalInExalted) list.push({ per: u.regalInExalted, one: "Regal Orb", many: "Regal Orbs", from: 1 });
  const below: Array<[number | undefined, string, string]> = [
    [u.alchInExalted, "Orb of Alchemy", "Orbs of Alchemy"],
    [u.augInExalted, "Orb of Augmentation", "Orbs of Augmentation"],
    [u.transmuteInExalted, "Orb of Transmutation", "Orbs of Transmutation"],
  ];
  for (const [per, one, many] of below) if (per && per < list[list.length - 1]!.per) list.push({ per, one, many, from: 1 });
  return list;
}

const name = (unit: Unit, n: number): string => (n === 1 ? unit.one : unit.many);

/** The currency most of the fetched listings ask in: prices are shown in it, as the market has them. */
export interface Listed {
  /** How many Exalted one of it is worth. */
  per: number;
  one: string;
  many: string;
}

/** A listing currency by the site's name for it, as a price reads: "Chaos", "Exalted", "Divine", else its full name. */
export function listedUnit(currency: string, per: number, many: string): Listed {
  const short = /^(Chaos|Exalted|Divine) Orb$/.exec(currency)?.[1];
  return short ? { per, one: short, many: short } : { per, one: currency, many };
}

/** The listings' own currency, when the price reaches one of it (the Divine from 0.8); else the usual unit. */
function priceUnit(exalted: number, u: Units, listed: Listed | undefined): { unit: Unit; below: boolean } {
  if (listed) {
    const from = listed.one === "Divine" ? 0.8 : 1;
    if ((exalted / listed.per) * 1.005 >= from) return { unit: { ...listed, from }, below: false };
  }
  return unitFor(exalted, u);
}

/** An amount in a unit, as competitivePrice writes it. */
const amountIn = (exalted: number, unit: Unit): number => competitivePrice(exalted / unit.per);

/** The largest unit the price reaches one of; below the smallest, that one with "less than 1" (Exalted alone shows decimals). */
function unitFor(exalted: number, u: Units): { unit: Unit; below: boolean } {
  const list = unitsOf(u);
  const fits = list.find((x) => exalted / x.per >= x.from);
  if (fits) return { unit: fits, below: false };
  const smallest = list[list.length - 1]!;
  return { unit: smallest, below: smallest.per !== 1 };
}

const inUnit = (exalted: number, unit: Unit): number => (unit.per === 1 ? (exalted < 1 ? Math.round(exalted * 100) / 100 : roundPrice(exalted)) : roundPrice(exalted / unit.per));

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
function showGlut(g: Glut, u: Units, searched?: SearchedFor): Shown {
  const { unit, below } = unitFor(g.top, u);
  const numbers: string[] = [];
  const n = inUnit(g.top, unit);
  let headline: string;
  if (below) {
    headline = searched ? `Similar ones are listed from under 1 ${unit.one}, and it may not sell.` : `Worth less than 1 ${unit.one}, and it may not sell.`;
    numbers.push("1");
  } else {
    headline = searched ? `Similar ones are listed from ${trim(n)} ${name(unit, n)}, and it may not sell.` : `Worth ${trim(n)} ${name(unit, n)} at most, and it may not sell.`;
    numbers.push(trim(n));
  }
  // The cheapest in the unit it reads best in, like any price: "1 Regal Orb", never "0.48 Exalted".
  const c = unitFor(g.cheapest, u);
  let cheapest: string;
  if (c.below) {
    cheapest = `under 1 ${c.unit.one}`;
    numbers.push("1");
  } else {
    const cn = inUnit(g.cheapest, c.unit);
    cheapest = `${trim(cn)} ${name(c.unit, cn)}`;
    numbers.push(trim(cn));
  }
  const count = g.total >= SITE_CAP ? `over ${SITE_CAP.toLocaleString("en-US")}` : String(g.total);
  numbers.push(String(g.total >= SITE_CAP ? SITE_CAP : g.total), "10000");
  const old = g.old ? ", many for over a day" : "";
  if (searched) {
    numbers.push(...searched.numbers);
    return { headline, detail: `${count} similar ${searched.noun} with ${searched.filters} are listed, the cheapest at ${cheapest}${old}. Rolls and modifiers these filters don't cover can be worth more.`, numbers };
  }
  return { headline, detail: `${count} similar ones are listed, the cheapest at ${cheapest}${old}.`, numbers };
}

/** What the listings of a named item ask, bottom to top. */
export interface Spread {
  low: number;
  lowerQuartile: number;
  median: number;
  high: number;
  /** How many listings the numbers are from. */
  sampled: number;
}

const quantile = (sorted: number[], q: number): number => {
  const at = (sorted.length - 1) * q;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (at - lo);
};

/** The spread of a sample of asking prices (in Exalted), or undefined for none. */
export function spreadOf(prices: readonly number[]): Spread | undefined {
  const sorted = prices.filter((p) => p > 0).sort((a, b) => a - b);
  if (!sorted.length) return undefined;
  return { low: sorted[0]!, lowerQuartile: quantile(sorted, 0.25), median: quantile(sorted, 0.5), high: sorted.at(-1)!, sampled: sorted.length };
}

/**
 * The spread as the player reads it, in one unit (the one the middle reads best in): the bottom, the lower quartile, the median and the top of the sample, and
 * how many are listed. Always "asking prices": nothing here says what an item sells for.
 */
export function showSpread(s: Spread, total: number, u: Units, listedAcross: number, listed?: Listed): Shown {
  const { unit, below } = priceUnit(s.median, u, listed);
  const numbers: string[] = [];
  const show = (x: number): string => {
    const n = below ? Math.round((x / unit.per) * 100) / 100 : inUnit(x, unit);
    numbers.push(trim(n));
    return trim(n);
  };
  const [low, q1, mid, high] = [show(s.low), show(s.lowerQuartile), show(s.median), show(s.high)];
  const noun = unit.many;
  const count = total >= SITE_CAP ? `over ${SITE_CAP.toLocaleString("en-US")}` : String(total);
  numbers.push(String(s.sampled), String(total), String(listedAcross));
  const headline = s.sampled === 1 ? `The one listing asks ${low} ${noun}.` : low === high ? `Asking prices are all ${low} ${noun}.` : `Asking prices run from ${low} to ${high} ${noun}: to sell fast, price near the bottom.`;
  const across = total <= s.sampled ? `all ${s.sampled} listed` : s.sampled >= listedAcross ? `the cheapest ${s.sampled} of ${count} listed` : `${s.sampled} sampled across the cheapest ${listedAcross} of ${count} listed`;
  const detail = s.sampled === 1 ? `Only one is listed. It is an asking price, not what it sells for.` : `${across}: lowest ${low}, lower quartile ${q1}, median ${mid}, top of the sample ${high} ${noun}. These are asking prices, not what it sells for.`;
  return { headline, detail, numbers };
}

export function showEstimate(e: Estimate, u: Units, searched?: SearchedFor, opts: { listed?: Listed; lowRolls?: boolean } = {}): Shown {
  if (e.glut) return showGlut(e.glut, u, searched);
  const ask = e.ask ?? e.price;
  const { unit, below } = priceUnit(ask, u, opts.listed);
  const numbers: string[] = [];
  let headline: string;
  const few = e.thin && e.total !== undefined ? `Only ${e.total} like it ${e.total === 1 ? "is" : "are"} listed, ` : "";
  if (few) numbers.push(String(e.total));
  if (below) {
    headline = few ? `${few}all asking less than 1 ${unit.one}.` : `List it for less than 1 ${unit.one} to sell fast.`;
    numbers.push("1");
  } else {
    const n = amountIn(ask, unit);
    headline = `${few ? `${few}the cheaper ones asking about` : "List it for about"} ${trim(n)} ${name(unit, n)}`;
    numbers.push(trim(n));
    // Exalted beside any other currency the listings use, and beside a Divine.
    if (unit.per !== 1 && (unit.one === "Divine" || unit.one === opts.listed?.one)) {
      const ex = roundPrice(ask);
      headline += ` (about ${trim(ex)} Exalted)`;
      numbers.push(trim(ex));
    }
    headline += few ? "." : " to sell fast.";
  }
  // The range in the same unit as the headline, so "2 to 6" reads at once.
  const lu = unitFor(e.low, u);
  const hu = unitFor(e.high, u);
  const lo = amountIn(e.low, unit);
  const hi = amountIn(e.high, unit);
  let range: string;
  if (below && e.high / unit.per < 1) {
    range = `under 1 ${unit.one}`;
    numbers.push("1");
  } else if (!below && unit.one !== opts.listed?.one && !lu.below && !hu.below && (lu.unit.one !== unit.one || hu.unit.one !== unit.one)) {
    // The ends read best in different units: each in its own, "1 Regal Orb to 1 Exalted", never "0.48 to 1 Exalted".
    const a = amountIn(e.low, lu.unit);
    const b = amountIn(e.high, hu.unit);
    numbers.push(trim(a), trim(b));
    range = lu.unit.one === hu.unit.one ? `${trim(a)} to ${trim(b)} ${name(hu.unit, b)}` : `${trim(a)} ${name(lu.unit, a)} to ${trim(b)} ${name(hu.unit, b)}`;
  } else {
    numbers.push(trim(lo), trim(hi));
    range = lo === hi ? `${trim(lo)} ${name(unit, lo)}` : `${trim(lo)} to ${trim(hi)} ${name(unit, hi)}`;
  }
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
