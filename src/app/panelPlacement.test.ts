import { describe, expect, it } from "vitest";
import { growsUp, PANEL_GAP, panelOnRight, panelPlacement, panelTopFor } from "./panelPlacement";

const area = { x: 0, y: 0, width: 1920, height: 1040 };
const size = { width: 440, height: 560 };
const icon = (x: number, y: number) => ({ x, y, width: 56, height: 56 });
const inside = (p: { x: number; y: number }) => p.x >= area.x && p.y >= area.y && p.x + size.width <= area.x + area.width && p.y + size.height <= area.y + area.height;

describe("panelPlacement", () => {
  it("sits right of an icon on the left, with a gap, and scales out of its left edge", () => {
    const p = panelPlacement(icon(0, 560), size, area);
    expect(p.x).toBe(56 + PANEL_GAP);
    expect(p.origin.x).toBe(0);
    expect(inside(p)).toBe(true);
  });

  it("sits left of an icon on the right side, scaling out of its right edge", () => {
    const p = panelPlacement(icon(1860, 300), size, area);
    expect(p.x).toBe(1860 - PANEL_GAP - size.width);
    expect(p.origin.x).toBe(size.width);
  });

  it("takes the side with more room", () => {
    expect(panelOnRight(icon(900, 100), area)).toBe(true);
    expect(panelOnRight(icon(1000, 100), area)).toBe(false);
  });

  it("is fully inside the work area in every corner and edge, also on a second monitor offset", () => {
    for (const a of [area, { x: -1920, y: -200, width: 1920, height: 1040 }, { x: 1920, y: 0, width: 1280, height: 720 }]) {
      for (const fx of [0, 0.5, 1]) {
        for (const fy of [0, 0.5, 1]) {
          const i = icon(a.x + fx * (a.width - 56), a.y + fy * (a.height - 56));
          const p = panelPlacement(i, size, a);
          expect(p.x).toBeGreaterThanOrEqual(a.x);
          expect(p.y).toBeGreaterThanOrEqual(a.y);
          expect(p.x + size.width).toBeLessThanOrEqual(a.x + a.width);
          expect(p.y + size.height).toBeLessThanOrEqual(a.y + a.height);
          expect(p.origin.y).toBeGreaterThanOrEqual(0);
          expect(p.origin.y).toBeLessThanOrEqual(size.height);
        }
      }
    }
  });

  it("aligns with the icon's top in the upper half and its bottom in the lower half", () => {
    expect(panelPlacement(icon(0, 100), size, area).y).toBe(100);
    expect(panelPlacement(icon(0, 800), size, area).y + size.height).toBe(856);
  });

  it("puts the origin level with the icon", () => {
    const p = panelPlacement(icon(0, 560), size, area);
    expect(p.y + p.origin.y).toBe(560 + 28);
  });

  it("copes with a panel taller than the area", () => {
    const p = panelPlacement(icon(0, 500), { width: 440, height: 2000 }, area);
    expect(p.y).toBe(0);
  });
});

describe("growing", () => {
  it("grows down for an icon in the upper half, keeping the top", () => {
    const i = icon(0, 200);
    expect(growsUp(i, area)).toBe(false);
    expect(panelTopFor(200, i, area)).toBe(i.y);
    expect(panelTopFor(500, i, area)).toBe(i.y);
  });

  it("grows up for an icon in the lower half, keeping the bottom", () => {
    const i = icon(0, 800);
    expect(growsUp(i, area)).toBe(true);
    expect(panelTopFor(200, i, area) + 200).toBe(856);
    expect(panelTopFor(500, i, area) + 500).toBe(856);
  });

  it("stays on screen when the answer is very tall", () => {
    expect(panelTopFor(1000, icon(0, 800), area)).toBe(0);
    expect(panelTopFor(960, icon(0, 100), area)).toBe(72);
  });
});

describe("the edge nearest the icon holds still at every height the cap allows", () => {
  const a = { x: 0, y: 0, width: 2048, height: 1152 };
  it("grows down from an icon in the upper half", () => {
    for (const y of [30, 301, 433, 500]) {
      const i = icon(66, y);
      const room = a.y + a.height - 8 - Math.round(y / 4) * 4;
      const tops = new Set<number>();
      for (let h = 140; h <= Math.min(room, 921); h += 4) tops.add(panelTopFor(h, i, a));
      expect(tops.size, `icon at ${y}`).toBe(1);
    }
  });
  it("grows up from an icon in the lower half", () => {
    for (const y of [600, 732, 900, 1090]) {
      const i = icon(66, y);
      const room = Math.round((y + i.height) / 4) * 4 - a.y;
      const bottoms = new Set<number>();
      for (let h = 140; h <= Math.min(room, 921); h += 4) bottoms.add(panelTopFor(h, i, a) + h);
      expect(bottoms.size, `icon at ${y}`).toBe(1);
    }
  });
  it("puts the held edge on a whole step, so a fractional scale rounds it the same at every height", () => {
    expect(panelTopFor(300, icon(0, 301), a) % 4).toBe(0);
    expect((panelTopFor(300, icon(0, 901), a) + 300) % 4).toBe(0);
  });
});
