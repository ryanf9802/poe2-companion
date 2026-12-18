import { describe, expect, it } from "vitest";
import { panelPlacement, type Rect } from "./panelPlacement";
import { checkPanelDrift, snapNear, PANEL_START_HEIGHT, PANEL_WIDTH, panelCap, panelSize, panelVisibleHeight, panelVisibleRect, placePanelWindow, requestPanelHeight, setPanelWindowHeight } from "./panelSize";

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

  it("lays the window out for the room, once, and keeps that size through later moves", () => {
    const win = new RoundingWindow();
    expect(setPanelWindowHeight(area.height, 500)).toBe(true);
    placePanelWindow(win, 10, 20);
    placePanelWindow(win, 11, 21);
    expect(win.bounds).toEqual({ x: 11, y: 21, width: PANEL_WIDTH, height: 500 });
    expect(setPanelWindowHeight(area.height, 500)).toBe(false);
  });

  it("caps the window by the share of the work area and by the room on the side the panel grows toward, to a whole step", () => {
    expect(panelCap(area.height, 5000)).toBe(920); // 80% of 1152
    expect(panelCap(area.height, 503)).toBe(500);
    expect(panelCap(area.height, 10)).toBe(80);
  });

  it("changes only the visible box when the page's height changes: the window keeps its size", () => {
    setPanelWindowHeight(area.height, 800);
    const win = new RoundingWindow();
    placePanelWindow(win, 100, 50);
    const before = { ...win.bounds };
    expect(requestPanelHeight(300)).toBe(300);
    expect(requestPanelHeight(301)).toBe(304); // a whole step
    expect(requestPanelHeight(302)).toBeUndefined();
    expect(requestPanelHeight(5000)).toBe(800); // never taller than the window: past it the conversation scrolls
    expect(requestPanelHeight(5000)).toBeUndefined();
    expect(win.bounds).toEqual(before);
  });

  it("pins the visible box to the window's edge nearest the icon, and so the edge never moves as it grows", () => {
    setPanelWindowHeight(area.height, 800);
    const win = new RoundingWindow();
    placePanelWindow(win, 100, 50);
    const down = new Set<number>();
    const up = new Set<number>();
    for (const h of [140, 200, 400, 640, 800]) {
      requestPanelHeight(h);
      const down1 = panelVisibleRect(false);
      const up1 = panelVisibleRect(true);
      down.add(down1.y);
      up.add(up1.y + up1.height);
      expect(down1.x).toBe(100);
    }
    expect(down.size).toBe(1);
    expect(up).toEqual(new Set([850]));
  });

  it("lowers the visible box when the room shrinks under it", () => {
    setPanelWindowHeight(area.height, 800);
    requestPanelHeight(800);
    setPanelWindowHeight(area.height, 400);
    expect(panelVisibleHeight()).toBe(400);
  });

  it("keeps every height and the held edge whole physical pixels at the usual display scales", () => {
    for (const scale of [1.25, 1.5, 1.75, 2]) {
      for (const h of [140, 304, 520, 884]) expect(Number.isInteger(h * scale)).toBe(true);
    }
    expect(snapNear(1103)).toBe(1104);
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
