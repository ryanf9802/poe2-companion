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
  const base = { price: 3, low: 2, high: 6, used: 9, seen: 10, unpriced: 1, bait: 0, confidence: "ok" as const, loosened: false, ignoredCorruption: false };
  it("says Exalted for an ordinary price", () => {
    const s = showEstimate(base, { regalInExalted: 0.25, divineInExalted: 100 });
    expect(s.headline).toBe("List it for about 3 Exalted to sell fast.");
    expect(s.detail).toBe("The 9 similar listings ask 2 to 6 Exalted.");
  });
  it("says Regal Orbs under 1 Exalted, at the live rate", () => {
    const s = showEstimate({ ...base, price: 0.5, low: 0.25, high: 0.75 }, { regalInExalted: 0.25, divineInExalted: 100 });
    expect(s.headline).toBe("List it for about 2 Regal Orbs to sell fast.");
    expect(s.detail).toBe("The 9 similar listings ask 1 to 3 Regal Orbs.");
  });
  it("says Divine, with the Exalted amount, from about 1 Divine up", () => {
    const s = showEstimate({ ...base, price: 150, low: 120, high: 200 }, { regalInExalted: 0.25, divineInExalted: 100 });
    expect(s.headline).toBe("List it for about 1.5 Divine (about 150 Exalted) to sell fast.");
    expect(s.detail).toBe("The 9 similar listings ask 1.2 to 2 Divine.");
  });
  it("says how many there are in all when the site found more than the sample", () => {
    const s = showEstimate({ ...base, seen: 10, used: 10, total: 84 }, {});
    expect(s.detail).toBe("The cheapest 10 of 84 ask 2 to 6 Exalted.");
    expect(showEstimate({ ...base, seen: 10, used: 10, total: 10 }, {}).detail).toMatch(/^The 10 similar listings ask/);
  });
  it("says so when worse items or uncorrupted ones are included", () => {
    const s = showEstimate({ ...base, confidence: "low", loosened: true, ignoredCorruption: true }, {});
    expect(s.detail).toMatch(/including some worse items, including uncorrupted ones, rough guess\.$/);
  });
  it("marks a rough guess, and never invents a Regal rate", () => {
    const s = showEstimate({ ...base, price: 0.5, low: 0.4, high: 0.7, confidence: "low" }, {});
    expect(s.headline).toBe("List it for about 0.5 Exalted to sell fast.");
    expect(s.detail).toMatch(/rough guess/);
  });
  it("shows each end of the range in the unit it reads best in, at the live rates", () => {
    const rates = { divineInExalted: 202.7, regalInExalted: 0.478, augInExalted: 0.118, transmuteInExalted: 0.094 };
    expect(showEstimate({ ...base, price: 0.6, low: 0.478, high: 1 }, rates).detail).toMatch(/^The 9 similar listings ask 1 Regal Orb to 1 Exalted\./);
    expect(showEstimate({ ...base, price: 0.6, low: 0.478, high: 1 }, rates).numbers).toEqual(expect.arrayContaining(["1"]));
  });
  describe("the scale below Exalted (Regal Orb, Orb of Alchemy)", () => {
    const live = { divineInExalted: 100, regalInExalted: 0.25, alchInExalted: 0.05 };
    it("uses Orbs of Alchemy below 1 Regal Orb, in the headline and the range", () => {
      const s = showEstimate({ ...base, price: 0.15, low: 0.1, high: 0.2 }, live);
      expect(s.headline).toBe("List it for about 3 Orbs of Alchemy to sell fast.");
      expect(s.detail).toBe("The 9 similar listings ask 2 to 4 Orbs of Alchemy.");
    });
    it("says less than 1 Orb of Alchemy below that", () => {
      const s = showEstimate({ ...base, price: 0.02, low: 0.01, high: 0.04 }, live);
      expect(s.headline).toBe("List it for less than 1 Orb of Alchemy to sell fast.");
      expect(s.detail).toBe("The 9 similar listings ask under 1 Orb of Alchemy.");
    });
    it("shows a single Orb of Alchemy in the singular", () => {
      expect(showEstimate({ ...base, price: 0.05, low: 0.05, high: 0.05 }, live).headline).toBe("List it for about 1 Orb of Alchemy to sell fast.");
    });
    it("never uses an Alchemy worth as much as a Regal or more (the live rates of the first check)", () => {
      const rates = { divineInExalted: 202.7, regalInExalted: 0.478, alchInExalted: 1.284, augInExalted: 0.118, transmuteInExalted: 0.094 };
      expect(showEstimate({ ...base, price: 4, low: 3, high: 5 }, rates).headline).toBe("List it for about 4 Exalted to sell fast.");
      expect(showEstimate({ ...base, price: 3, low: 2, high: 4 }, rates).headline).toBe("List it for about 3 Exalted to sell fast.");
      expect(showEstimate({ ...base, price: 0.6, low: 0.5, high: 0.7 }, rates).headline).toBe("List it for about 1.2 Regal Orbs to sell fast.");
      const aug = showEstimate({ ...base, price: 0.3, low: 0.25, high: 0.4 }, rates);
      expect(aug.headline).toBe("List it for about 2.5 Orbs of Augmentation to sell fast.");
      expect(aug.detail).toBe("The 9 similar listings ask 2.1 to 3.4 Orbs of Augmentation.");
      expect(showEstimate({ ...base, price: 0.1, low: 0.09, high: 0.12 }, rates).headline).toBe("List it for about 1 Orb of Transmutation to sell fast.");
      expect(showEstimate({ ...base, price: 0.02, low: 0.01, high: 0.03 }, rates).headline).toBe("List it for less than 1 Orb of Transmutation to sell fast.");
    });
    it("uses an Alchemy only below a Regal, and Augmentation only below the unit above it", () => {
      const r = { divineInExalted: 100, regalInExalted: 0.25, alchInExalted: 0.05, augInExalted: 0.06, transmuteInExalted: 0.01 };
      expect(showEstimate({ ...base, price: 0.1, low: 0.1, high: 0.1 }, r).headline).toBe("List it for about 2 Orbs of Alchemy to sell fast.");
      // The Augmentation is worth more than the Alchemy, so it is skipped; the Transmutation follows.
      expect(showEstimate({ ...base, price: 0.02, low: 0.02, high: 0.02 }, r).headline).toBe("List it for about 2 Orbs of Transmutation to sell fast.");
    });
    it("with an Alchemy as dear as a Regal, a price under 1 Regal falls through to the next unit or says less than 1 Regal Orb", () => {
      const swapped = { divineInExalted: 100, regalInExalted: 0.05, alchInExalted: 0.25 };
      expect(showEstimate({ ...base, price: 0.5, low: 0.25, high: 0.75 }, swapped).headline).toBe("List it for about 10 Regal Orbs to sell fast.");
      expect(showEstimate({ ...base, price: 0.02, low: 0.01, high: 0.04 }, swapped).headline).toBe("List it for less than 1 Regal Orb to sell fast.");
    });
    it("skips a unit with no rate", () => {
      const noRegal = { divineInExalted: 100, alchInExalted: 0.05 };
      expect(showEstimate({ ...base, price: 0.5, low: 0.4, high: 0.6 }, noRegal).headline).toBe("List it for about 10 Orbs of Alchemy to sell fast.");
      const noAlch = { divineInExalted: 100, regalInExalted: 0.25 };
      expect(showEstimate({ ...base, price: 0.05, low: 0.04, high: 0.06 }, noAlch).headline).toBe("List it for less than 1 Regal Orb to sell fast.");
      expect(showEstimate({ ...base, price: 0.05, low: 0.04, high: 0.06 }, {}).headline).toBe("List it for about 0.05 Exalted to sell fast.");
    });
    it("lets a sentence use the 1 of 'less than 1'", () => {
      expect(showEstimate({ ...base, price: 0.02, low: 0.01, high: 0.04 }, live).numbers).toContain("1");
    });
  });
});

describe("a glut at the floor", () => {
  const ten = (p: number) => Array.from({ length: 10 }, () => p);
  const shown = (prices: number[], ages: Array<number | undefined> | undefined, total: number) => {
    const r = estimatePrice(prices, { ...(ages ? { ages } : {}), total });
    if (!r.ok) throw new Error(r.reason);
    return showEstimate(r.estimate, {});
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

  it("body armour: one at 1 Regal Orb (0.478 Exalted), shown as 1 Regal Orb, and a total at the site's cap reads 'over 10,000'", () => {
    const r = estimatePrice([0.478, 1, 1, 1, 1, 1, 1, 1, 1, 1], { ages: body, total: 10000 });
    if (!r.ok) throw new Error(r.reason);
    const s = showEstimate(r.estimate, { divineInExalted: 202.7, regalInExalted: 0.478, augInExalted: 0.118, transmuteInExalted: 0.094 });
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

  it("reads the floor in the unit of the price", () => {
    const r = estimatePrice(ten(0.5), { ages: flask, total: 1000 });
    if (!r.ok) throw new Error(r.reason);
    expect(showEstimate(r.estimate, { regalInExalted: 0.25 }).headline).toBe("Worth 2 Regal Orbs at most, and it may not sell.");
    expect(showEstimate(r.estimate, {}).headline).toBe("Worth 0.5 Exalted at most, and it may not sell.");
  });
});
