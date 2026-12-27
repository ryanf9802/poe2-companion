import { describe, expect, it } from "vitest";
import { estimatePrice, roundPrice, showEstimate, MIN_LISTINGS, findGlut } from "./estimate";

const ok = (prices: Array<number | undefined>) => {
  const r = estimatePrice(prices);
  if (!r.ok) throw new Error(r.reason);
  return r.estimate;
};

describe("estimatePrice", () => {
  it("suggests the second cheapest listing, to sell fast, and keeps the whole range", () => {
    const e = ok([2, 3, 3, 3, 4, 5, 6, 6, 8]);
    expect(e.price).toBe(3);
    expect(e.low).toBe(2);
    expect(e.high).toBe(8);
    expect(e.used).toBe(9);
  });

  it("is not set by a lone very cheap listing", () => {
    const e = ok([0.1, 5, 5, 6, 6, 7, 8, 9, 9, 10]);
    expect(e.bait).toBe(1);
    expect(e.low).toBe(5);
    expect(e.price).toBeGreaterThanOrEqual(5);
  });

  it("drops a listing as bait only when it is isolated: at most one in five, far below the next one up", () => {
    // two cheap listings near each other are the market
    const two = ok([1, 1.2, 5, 5, 6, 6, 7, 8, 9, 10]);
    expect(two.bait).toBe(0);
    expect(two.low).toBe(1);
    // being under 40% of the median is not enough
    expect(ok([3, 5, 8, 8, 9, 9]).bait).toBe(0);
    // at most one in five, however cheap
    expect(ok([0.05, 0.2, 5, 5, 6, 6, 7]).bait).toBe(1);
    expect(estimatePrice([0.1, 0.2, 0.3, 0.4, 5, 5, 6, 6, 7, 7]).ok).toBe(false);
  });

  it("gives no price near the top of a wildly scattered sample, and never one with normal confidence", () => {
    const r = estimatePrice([5, 8, 200, 300, 600]);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toMatch(/too far apart/);
    // a milder scatter is a wide range, rough guess
    const wide = ok([5, 6, 9, 14, 30, 60]);
    expect(wide.confidence).toBe("low");
    expect(wide.price).toBeLessThan(15);
  });

  it("is low confidence after loosening or ignoring corruption", () => {
    const base = [4, 4, 5, 5, 5, 6, 6];
    expect(estimatePrice(base, {}).ok && (estimatePrice(base, {}) as { estimate: { confidence: string } }).estimate.confidence).toBe("ok");
    expect(ok(base).confidence).toBe("ok");
    const l = estimatePrice(base, { loosened: true });
    expect(l.ok && l.estimate.confidence).toBe("low");
    const c = estimatePrice(base, { ignoredCorruption: true });
    expect(c.ok && c.estimate.confidence).toBe("low");
  });

  it("ignores listings with no price or no rate", () => {
    const e = ok([undefined, 4, 4, 5, undefined, 5, 6]);
    expect(e.unpriced).toBe(2);
    expect(e.used).toBe(5);
  });

  it("gives no number from too few listings, and says why", () => {
    for (const p of [[], [5], [5, 6], [undefined, undefined, undefined, 5]]) {
      const r = estimatePrice(p);
      expect(r.ok).toBe(false);
    }
    expect(MIN_LISTINGS).toBe(3);
  });

  it("has low confidence with few listings or a wide spread", () => {
    expect(ok([4, 4, 5, 5]).confidence).toBe("low");
    expect(ok([4, 4, 5, 5, 5, 6, 6]).confidence).toBe("ok");
    expect(ok([10, 10, 12, 16, 40, 60, 80, 100]).confidence).toBe("low");
  });

  it("rounds to a sensible number", () => {
    expect(roundPrice(2.74)).toBe(2.5);
    expect(roundPrice(7.4)).toBe(7);
    expect(roundPrice(23)).toBe(25);
    expect(roundPrice(0.33)).toBe(0.3);
    expect(roundPrice(1234)).toBe(1200);
  });
});

describe("showEstimate", () => {
  const ex = (amount: number) => ({ amount, currency: "Exalted Orb" });
  const of = (currency: string, amount: number) => ({ amount, currency });
  const base = { price: 3, asks: { price: ex(3), low: ex(2), high: ex(6) }, low: 2, high: 6, used: 9, seen: 10, unpriced: 1, bait: 0, confidence: "ok" as const, loosened: false, ignoredCorruption: false };

  it("says the listing's own amount and currency", () => {
    expect(showEstimate(base)).toMatchObject({ headline: "List it for about 3 Exalted to sell fast.", detail: "The 9 similar listings ask 2 to 6 Exalted." });
    const s = showEstimate({ ...base, asks: { price: of("Vaal Orb", 3), low: of("Vaal Orb", 1), high: of("Vaal Orb", 5) } });
    expect(s).toMatchObject({ headline: "List it for about 3 Vaal Orbs to sell fast.", detail: "The 9 similar listings ask 1 to 5 Vaal Orbs." });
    expect(s.numbers).toEqual(expect.arrayContaining(["3", "1", "5"]));
  });

  it("gives each end its own currency when they differ, and the singular for one", () => {
    const s = showEstimate({ ...base, asks: { price: of("Orb of Annulment", 1), low: of("Chaos Orb", 2), high: of("Divine Orb", 1) } });
    expect(s).toMatchObject({ headline: "List it for about 1 Orb of Annulment to sell fast.", detail: "The 9 similar listings ask 2 Chaos to 1 Divine." });
  });

  it("says one amount once, and never rounds it", () => {
    const s = showEstimate({ ...base, asks: { price: of("Regal Orb", 1.25), low: of("Regal Orb", 1.25), high: of("Regal Orb", 1.25) } });
    expect(s.detail).toBe("The 9 similar listings ask 1.25 Regal Orbs.");
  });

  it("says how many there are in all when the site found more than the sample", () => {
    const s = showEstimate({ ...base, seen: 10, used: 10, total: 84 });
    expect(s.detail).toBe("The cheapest 10 of 84 ask 2 to 6 Exalted.");
    expect(showEstimate({ ...base, seen: 10, used: 10, total: 10 }).detail).toMatch(/^The 10 similar listings ask/);
  });

  it("says so when worse items or uncorrupted ones are included", () => {
    const s = showEstimate({ ...base, confidence: "low", loosened: true, ignoredCorruption: true });
    expect(s.detail).toMatch(/including some worse items, including uncorrupted ones, rough guess\.$/);
  });
});

describe("a glut at the floor", () => {
  const ten = (p: number) => Array.from({ length: 10 }, () => p);
  const shown = (prices: number[], ages: Array<number | undefined> | undefined, total: number) => {
    const r = estimatePrice(prices, { ...(ages ? { ages } : {}), total });
    if (!r.ok) throw new Error(r.reason);
    return showEstimate(r.estimate);
  };
  const WORTH = "Worth 1 Exalted at most, and it may not sell.";
  // Real live checks: the cheapest ten, hours since each was listed.
  const flask = [57, 29, 1, 37, 41, 27, 54, 38, 10, 81];
  const ring = [2, 0, 31, 0, 3, 6, 21, 36, 7, 8];
  const body = [0, 1, 51, 13, 3, 5, 3, 16, 55, 18];
  const helmet = [4, 4, 10, 24, 2, 11, 6, 13, 50, 1];
  const ruby = [6, 1, 54, 58, 34, 9, 62, 8, 61, 38];

  it("flask: 1,162 listings, mostly old, says so", () => {
    const s = shown(ten(1), flask, 1162);
    expect(s.headline).toBe(WORTH);
    expect(s.detail).toBe("1162 similar ones are listed, the cheapest at 1 Exalted, many for over a day.");
    expect(s.numbers).toEqual(expect.arrayContaining(["1", "1162"]));
  });

  it("ruby charm: 109 listings, a crowd only by age, and 6 in 10 are old", () => {
    expect(shown(ten(1), ruby, 109).detail).toBe("109 similar ones are listed, the cheapest at 1 Exalted, many for over a day.");
  });

  it("with thousands listed the floor alone is enough, and it doesn't claim they are old", () => {
    expect(shown(ten(1), ring, 2428)).toMatchObject({ headline: WORTH, detail: "2428 similar ones are listed, the cheapest at 1 Exalted." });
    expect(shown(ten(1), helmet, 2825)).toMatchObject({ headline: WORTH, detail: "2825 similar ones are listed, the cheapest at 1 Exalted." });
    expect(shown(ten(1), undefined, 2428).headline).toBe(WORTH);
  });

  it("body armour: one at 1 Regal Orb (0.478 Exalted), shown as listed, and a total at the site's cap reads 'over 10,000'", () => {
    const asks = [{ amount: 1, currency: "Regal Orb" }, ...Array.from({ length: 9 }, () => ({ amount: 1, currency: "Exalted Orb" }))];
    const r = estimatePrice([0.478, 1, 1, 1, 1, 1, 1, 1, 1, 1], { asks, ages: body, total: 10000 });
    if (!r.ok) throw new Error(r.reason);
    const s = showEstimate(r.estimate);
    expect(s.headline).toBe(WORTH);
    expect(s.detail).toBe("over 10,000 similar ones are listed, the cheapest at 1 Regal Orb.");
  });

  it("is not set off by the Stone Charm (146 from 4 Exalted up) or waystones (10,000 at 3 to 4 Exalted)", () => {
    expect(shown([4, 4, 4.5, 5, 5, 5, 6, 6, 7, 8], flask, 146).headline).toMatch(/^List it for about/);
    expect(shown([3, 3, 3, 3.5, 3.5, 4, 4, 4, 4, 4], [0.1, 0.2, 0.3, 0.5, 0.2, 0.9, 0.4, 0.1, 0.6, 0.8], 10000).headline).toMatch(/^List it for about/);
  });

  it("needs a crowd, a bunch at the floor, and below 1,000 listings old ones too", () => {
    expect(shown(ten(1), flask, 99).headline).toMatch(/^List it for/); // too few similar listings
    expect(shown([1, 1, 1, 1, 1, 1, 1, 3, 3, 3], flask, 5000).headline).toMatch(/^List it for/); // only 7 in 10 at the floor
    expect(shown([1, 1, 1, 1, 1, 1, 1, 1, 3, 3], flask, 5000).headline).toBe(WORTH); // 8 in 10 is enough
    expect(shown(ten(1), ring, 999).headline).toMatch(/^List it for/); // under 1,000 and not old
    expect(shown(ten(1), ring, 1000).headline).toBe(WORTH);
    expect(shown(ten(2), flask, 5000).headline).toMatch(/^List it for/); // 2 Exalted is no floor
  });

  it("below 1,000 listings it needs ages, and enough of them", () => {
    expect(findGlut(ten(1), undefined, 500)).toBeUndefined();
    expect(findGlut(ten(1), [60, 60, 60, undefined, undefined, undefined, undefined, undefined, undefined, undefined], 500)).toBeUndefined();
    expect(findGlut(ten(1), flask, undefined)).toBeUndefined();
  });

  it("reads the floor as the listings ask it", () => {
    const asks = ten(0).map(() => ({ amount: 2, currency: "Regal Orb" }));
    const r = estimatePrice(ten(0.5), { asks, ages: flask, total: 1000 });
    if (!r.ok) throw new Error(r.reason);
    expect(showEstimate(r.estimate).headline).toBe("Worth 2 Regal Orbs at most, and it may not sell.");
  });
});
