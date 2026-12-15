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
/** Prices this scattered (upper quartile over the suggestion) give no price at all. */
export const SCATTERED = 10;
/** The suggested price is this point of the sorted prices: the lower quartile, since asking prices run above what items sell for. */
export const SUGGEST_AT = 0.25;
/** The range runs from the cheapest kept listing to this point. */
export const RANGE_TOP = 0.75;
/** A spread (upper end over the suggestion) above this makes it a rough guess. */
export const WIDE_SPREAD = 3;

export interface Estimate {
  /** Suggested listing price, Exalted, rounded to a sensible figure. */
  price: number;
  /** The cheapest listing kept and the upper quartile, Exalted. */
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
}

export interface EstimateContext {
  total?: number;
  loosened?: boolean;
  ignoredCorruption?: boolean;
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

/** `prices`: one entry per fetched listing, in Exalted, or undefined when it had no price or no rate. */
export function estimatePrice(prices: Array<number | undefined>, ctx: EstimateContext = {}): EstimateResult {
  const seen = prices.length;
  const priced = prices.filter((p): p is number => p !== undefined && Number.isFinite(p) && p > 0).sort((a, b) => a - b);
  const unpriced = seen - priced.length;
  if (priced.length < MIN_LISTINGS) {
    return { ok: false, reason: priced.length ? `only ${priced.length} similar listing${priced.length === 1 ? "" : "s"} with a price, too few to price from` : "no similar listings with a price" };
  }
  // The searches ask for items at least as good as this one, cheapest first: the cheapest are the ceiling a buyer would pay.
  // Only an isolated listing far below the next one up is dropped, and at most one in five.
  let bait = 0;
  while (bait < Math.floor(priced.length / BAIT_ONE_IN) && priced[bait]! < priced[bait + 1]! * BAIT_SHARE) bait++;
  const kept = priced.slice(bait);
  if (kept.length < MIN_LISTINGS) return { ok: false, reason: `only ${kept.length} similar listing${kept.length === 1 ? "" : "s"} left once cheap bait was ignored, too few to price from` };
  const suggested = at(kept, SUGGEST_AT);
  const low = kept[0]!;
  const high = at(kept, RANGE_TOP);
  if (high / suggested > SCATTERED) return { ok: false, reason: `the ${kept.length} listings are priced too far apart (${trim(low)} to ${trim(high)} Exalted) to price from` };
  const wide = high / suggested > WIDE_SPREAD;
  return {
    ok: true,
    estimate: {
      price: roundPrice(suggested),
      low,
      high,
      used: kept.length,
      seen,
      unpriced,
      bait,
      confidence: kept.length < SOLID_LISTINGS || wide || !!ctx.loosened || !!ctx.ignoredCorruption ? "low" : "ok",
      ...(ctx.total !== undefined ? { total: ctx.total } : {}),
      loosened: !!ctx.loosened,
      ignoredCorruption: !!ctx.ignoredCorruption,
    },
  };
}

/** What the estimate is shown in: how many Exalted a Regal Orb and a Divine Orb are worth now (either may be unknown). */
export interface Units {
  regalInExalted?: number;
  divineInExalted?: number;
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

function amount(exalted: number, u: Units): { n: number; unit: string; text: string } {
  if (u.divineInExalted && exalted >= u.divineInExalted * 0.8) {
    const n = roundPrice(exalted / u.divineInExalted);
    return { n, unit: "Divine", text: `${trim(n)} Divine` };
  }
  if (exalted < 1 && u.regalInExalted) {
    const n = roundPrice(exalted / u.regalInExalted);
    return { n, unit: "Regal Orb", text: `${trim(n)} Regal Orb${n === 1 ? "" : "s"}` };
  }
  const n = exalted < 1 ? Math.round(exalted * 100) / 100 : roundPrice(exalted);
  return { n, unit: "Exalted", text: `${trim(n)} Exalted` };
}

export function showEstimate(e: Estimate, u: Units): Shown {
  const main = amount(e.price, u);
  const numbers = [trim(main.n)];
  let headline = `List it for about ${main.text}`;
  if (main.unit === "Divine") {
    const ex = roundPrice(e.price);
    headline += ` (about ${trim(ex)} Exalted)`;
    numbers.push(trim(ex));
  }
  headline += ".";
  const unit = main.unit;
  // The range in the same unit as the headline, so "2 to 6" reads at once.
  const per = unit === "Divine" ? u.divineInExalted! : unit === "Regal Orb" ? u.regalInExalted! : 1;
  const fmt = (x: number): string => trim(per === 1 ? (x < 1 ? Math.round(x * 100) / 100 : roundPrice(x)) : roundPrice(x / per));
  const lo = fmt(e.low);
  const hi = fmt(e.high);
  numbers.push(lo, hi);
  const range = lo === hi ? `${lo} ${unit === "Regal Orb" ? "Regal Orbs" : unit}` : `${lo} to ${hi} ${unit === "Regal Orb" ? "Regal Orbs" : unit}`;
  const sample = e.total !== undefined && e.total > e.seen ? `from the cheapest ${e.seen} of ${e.total} similar listings` : `across ${e.used} similar listing${e.used === 1 ? "" : "s"}`;
  const extra = [e.loosened ? "including some worse items" : "", e.ignoredCorruption ? "including uncorrupted ones" : "", e.confidence === "low" ? "rough guess" : ""].filter(Boolean);
  const detail = `${range} ${sample}${extra.length ? `, ${extra.join(", ")}` : ""}.`;
  return { headline, detail, numbers };
}
