import { describe, expect, it } from "vitest";
import { estimatePrice, roundPrice, showEstimate, MIN_LISTINGS } from "./estimate";

const ok = (prices: Array<number | undefined>) => {
  const r = estimatePrice(prices);
  if (!r.ok) throw new Error(r.reason);
  return r.estimate;
};

describe("estimatePrice", () => {
  it("takes the lower part of the range, since asking prices run above sale prices", () => {
    const e = ok([2, 2, 3, 3, 4, 5, 6, 6, 8]);
    expect(e.price).toBe(3);
    expect(e.low).toBe(2);
    expect(e.high).toBeGreaterThan(e.price);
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
    expect(s.headline).toBe("List it for about 3 Exalted.");
    expect(s.detail).toBe("2 to 6 Exalted across 9 similar listings.");
  });
  it("says Regal Orbs under 1 Exalted, at the live rate", () => {
    const s = showEstimate({ ...base, price: 0.5, low: 0.25, high: 0.75 }, { regalInExalted: 0.25, divineInExalted: 100 });
    expect(s.headline).toBe("List it for about 2 Regal Orbs.");
    expect(s.detail).toBe("1 to 3 Regal Orbs across 9 similar listings.");
  });
  it("says Divine, with the Exalted amount, from about 1 Divine up", () => {
    const s = showEstimate({ ...base, price: 150, low: 120, high: 200 }, { regalInExalted: 0.25, divineInExalted: 100 });
    expect(s.headline).toBe("List it for about 1.5 Divine (about 150 Exalted).");
    expect(s.detail).toBe("1 to 2 Divine across 9 similar listings.");
  });
  it("says how many there are in all when the site found more than the sample", () => {
    const s = showEstimate({ ...base, seen: 10, used: 10, total: 84 }, {});
    expect(s.detail).toBe("2 to 6 Exalted from the cheapest 10 of 84 similar listings.");
    expect(showEstimate({ ...base, seen: 10, used: 10, total: 10 }, {}).detail).toMatch(/across 10 similar/);
  });
  it("says so when worse items or uncorrupted ones are included", () => {
    const s = showEstimate({ ...base, confidence: "low", loosened: true, ignoredCorruption: true }, {});
    expect(s.detail).toMatch(/including some worse items, including uncorrupted ones, rough guess\.$/);
  });
  it("marks a rough guess, and never invents a Regal rate", () => {
    const s = showEstimate({ ...base, price: 0.5, low: 0.4, high: 0.7, confidence: "low" }, {});
    expect(s.headline).toBe("List it for about 0.5 Exalted.");
    expect(s.detail).toMatch(/rough guess/);
  });
});
