import { describe, expect, it } from "vitest";
import { panelPlacement, type Rect } from "./panelPlacement";
import { checkPanelDrift, PANEL_START_HEIGHT, PANEL_WIDTH, panelSize, placePanelWindow, requestPanelHeight } from "./panelSize";

/** A window on a fractional scale: whatever it is read for comes back a pixel larger. */
class RoundingWindow {
  bounds: Rect = { x: 0, y: 0, width: PANEL_WIDTH, height: PANEL_START_HEIGHT };
  setBounds(r: Rect): void {
    this.bounds = { ...r };
  }
  getSize(): [number, number] {
    return [this.bounds.width + 1, this.bounds.height + 1];
  }
  getBounds(): Rect {
    return { x: this.bounds.x, y: this.bounds.y, width: this.bounds.width + 1, height: this.bounds.height + 1 };
  }
}

const area: Rect = { x: 0, y: 0, width: 2048, height: 1152 };

describe("the panel's size", () => {
  it("does not grow over 1,000 moves with a window that rounds up on every read", () => {
    const win = new RoundingWindow();
    for (let n = 0; n < 1000; n++) {
      const icon = { x: (n * 7) % 1900, y: (n * 13) % 1000, width: 56, height: 56 };
      const spot = panelPlacement(icon, panelSize(), area);
      placePanelWindow(win, spot.x, spot.y);
    }
    expect(win.bounds.width).toBe(PANEL_WIDTH);
    expect(win.bounds.height).toBe(PANEL_START_HEIGHT);
  });

  it("keeps the height the page asked for through later moves", () => {
    const win = new RoundingWindow();
    expect(requestPanelHeight(500, area.height)).toBe(500);
    placePanelWindow(win, 10, 20);
    placePanelWindow(win, 11, 21);
    expect(win.bounds).toEqual({ x: 11, y: 21, width: PANEL_WIDTH, height: 500 });
  });

  it("clamps the height, and ignores a report that repeats it, so it can't loop with the page", () => {
    expect(requestPanelHeight(5000, area.height)).toBe(Math.round(area.height * 0.8));
    expect(requestPanelHeight(5000, area.height)).toBeUndefined();
    expect(requestPanelHeight(area.height * 0.8 + 1, area.height)).toBeUndefined();
    expect(requestPanelHeight(10, area.height)).toBe(80);
  });

  it("takes a growth of a single pixel (a dropped one left a line of the answer cut off)", () => {
    expect(requestPanelHeight(300, area.height)).toBe(300);
    expect(requestPanelHeight(301, area.height)).toBe(301);
    expect(requestPanelHeight(301, area.height)).toBeUndefined();
    expect(requestPanelHeight(300, area.height)).toBe(300);
  });

  it("corrects a window that drifted once per intended size, never in a loop", () => {
    const want = panelSize();
    expect(checkPanelDrift({ width: want.width + 1, height: want.height - 2 })).toBe("ok");
    expect(checkPanelDrift({ width: want.width + 30, height: want.height })).toBe("correct");
    expect(checkPanelDrift({ width: want.width + 30, height: want.height })).toBe("ignore");
  });

  it("corrects the same drift again once the window was seen right in between (a move between displays of other scales), still never in a loop", () => {
    const want = panelSize();
    checkPanelDrift(want); // the module remembers earlier tests: start from a window seen right
    const x125 = { width: Math.round(want.width * 1.25), height: Math.round(want.height * 1.25) };
    expect(checkPanelDrift(x125)).toBe("correct");
    expect(checkPanelDrift(x125)).toBe("ignore");
    expect(checkPanelDrift(x125)).toBe("ignore");
    expect(checkPanelDrift({ width: want.width, height: want.height })).toBe("ok");
    expect(checkPanelDrift(x125)).toBe("correct");
    expect(checkPanelDrift(x125)).toBe("ignore");
  });
});
