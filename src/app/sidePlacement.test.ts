import { describe, expect, it } from "vitest";
import { requestSideHeight, SIDE_MIN_WIDTH, SIDE_WIDTH, sidePlacement } from "./sidePlacement";

const area = { x: 0, y: 0, width: 1920, height: 1040 };
const panel = (x: number, y = 100) => ({ x, y, width: 440, height: 400 });
const icon = (x: number, y = 100) => ({ x, y, width: 56, height: 56 });

describe("where the document panel docks", () => {
  it("sits right of the panel, with its top edge, when the icon is on the left", () => {
    const p = sidePlacement(panel(100), area, 500, icon(30));
    expect(p).toMatchObject({ side: "right", x: 100 + 440 + 10, y: 100, width: SIDE_WIDTH, height: 500 });
  });

  it("sits left of the panel when the panel is near the right edge and the icon is on its right", () => {
    const p = sidePlacement(panel(1920 - 440 - 80), area, 500, icon(1920 - 70));
    expect(p.side).toBe("left");
    expect(p.x + p.width + 10).toBe(1920 - 440 - 80);
    expect(p.width).toBe(SIDE_WIDTH);
  });

  it("flips to the icon's side when the far side has no room, and starts beyond the icon", () => {
    // Panel flush right with its icon on the left: nothing to the right, so the left, past the icon.
    const p = sidePlacement(panel(1920 - 440), area, 300, icon(1920 - 440 - 66));
    expect(p.side).toBe("left");
    expect(p.x + p.width).toBeLessThanOrEqual(1920 - 440 - 66 - 10);
  });

  it("takes what room there is, never less than the minimum, and stays inside the work area", () => {
    const narrow = { x: 0, y: 0, width: 800, height: 600 };
    const p = sidePlacement({ x: 100, y: 50, width: 440, height: 300 }, narrow, 700, undefined);
    expect(p.width).toBe(Math.max(SIDE_MIN_WIDTH, 800 - 550 - 10));
    expect(p.x + p.width).toBeLessThanOrEqual(800);
    expect(p.y + p.height).toBeLessThanOrEqual(600);
  });

  it("keeps the panel's top edge and is only as tall as the area below it allows, moving up only when that leaves too little", () => {
    expect(sidePlacement(panel(100, 700), area, 500)).toMatchObject({ y: 700, height: 340 });
    expect(sidePlacement(panel(100, 20), area, 500)).toMatchObject({ y: 20, height: 500 });
    expect(sidePlacement(panel(100, 980), area, 500)).toMatchObject({ y: 1040 - 500, height: 500 });
  });

  it("holds the height it is given, clamped to a share of the area, and ignores a repeat", () => {
    expect(requestSideHeight(5000, 1000)).toBe(800);
    expect(requestSideHeight(5000, 1000)).toBeUndefined();
    expect(requestSideHeight(10, 1000)).toBe(120);
  });
});
