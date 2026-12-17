import { describe, expect, it } from "vitest";
import { PRICE_GAP, PRICE_WIDTH, priceHeight, priceWindowSpot } from "./priceWindowPlacement";

const area = { x: 0, y: 0, width: 1920, height: 1040 };
const size = { width: PRICE_WIDTH, height: 300 };
const covers = (s: { x: number; y: number }, c: { x: number; y: number }) => c.x >= s.x && c.x <= s.x + size.width && c.y >= s.y && c.y <= s.y + size.height;

describe("the price check window's place", () => {
  it("is to the right of the cursor with a gap, a little above it", () => {
    const s = priceWindowSpot({ x: 600, y: 500 }, size, area);
    expect(s.x).toBe(600 + PRICE_GAP);
    expect(s.y).toBeLessThan(500);
    expect(covers(s, { x: 600, y: 500 })).toBe(false);
  });
  it("goes to the left near the right edge, and never covers the cursor", () => {
    const c = { x: 1800, y: 500 };
    const s = priceWindowSpot(c, size, area);
    expect(s.x + size.width).toBe(c.x - PRICE_GAP);
    expect(covers(s, c)).toBe(false);
  });
  it("stays inside the work area at every edge and corner", () => {
    for (const c of [{ x: 0, y: 0 }, { x: 1919, y: 0 }, { x: 0, y: 1039 }, { x: 1919, y: 1039 }, { x: 960, y: 1039 }, { x: 960, y: 0 }]) {
      const s = priceWindowSpot(c, size, area);
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.x + size.width).toBeLessThanOrEqual(1920);
      expect(s.y + size.height).toBeLessThanOrEqual(1040);
    }
  });
  it("respects a work area that doesn't start at the origin (a second display)", () => {
    const second = { x: 1920, y: -200, width: 1280, height: 720 };
    const s = priceWindowSpot({ x: 2000, y: -190 }, size, second);
    expect(s.x).toBeGreaterThanOrEqual(1920);
    expect(s.y).toBeGreaterThanOrEqual(-200);
  });
  it("is worked out from the cursor each time, so growing and shrinking again returns to the same place", () => {
    const c = { x: 600, y: 900 };
    const before = priceWindowSpot(c, { ...size, height: 200 }, area);
    priceWindowSpot(c, { ...size, height: 800 }, area);
    expect(priceWindowSpot(c, { ...size, height: 200 }, area)).toEqual(before);
  });
  it("keeps the height to 80% of the work area", () => {
    expect(priceHeight(5000, 1000)).toBe(800);
    expect(priceHeight(10, 1000)).toBeGreaterThanOrEqual(80);
    expect(priceHeight(300.4, 1000)).toBe(300);
  });
});
