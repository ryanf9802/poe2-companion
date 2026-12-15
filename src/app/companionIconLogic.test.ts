import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { clampToArea, DEFAULT_POSITION, DragTracker, iconState, isSavedPosition, resolvePosition, toSaved, VisibilityGate, type DisplayInfo, type IconInputs } from "./companionIconLogic";

const base: IconInputs = { recording: false, answer: "none", problem: false };
const SIZE = 56;
const main: DisplayInfo = { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
const second: DisplayInfo = { id: 2, workArea: { x: 1920, y: -100, width: 2560, height: 1340 } };

describe("iconState", () => {
  it("is idle with nothing going on", () => expect(iconState(base)).toBe("idle"));
  it("is thinking while an answer is coming", () => expect(iconState({ ...base, answer: "waiting" })).toBe("thinking"));
  it("shows an unread answer as ready", () => expect(iconState({ ...base, answer: "unread" })).toBe("ready"));
  it("shows recording over everything", () => expect(iconState({ recording: true, answer: "waiting", problem: true })).toBe("recording"));
  it("shows a failed question over a ready answer (a failure also leaves one unread)", () => expect(iconState({ ...base, answer: "unread", problem: true })).toBe("problem"));
});

describe("DragTracker", () => {
  const press = () => {
    const t = new DragTracker();
    t.start({ x: 500, y: 500 }, { x: 100, y: 200 });
    return t;
  };

  it("treats a press with no movement as a click", () => {
    expect(press().end()).toEqual({ click: true, dragged: false });
  });

  it("treats a wobble under 4 px as a click that doesn't move the icon", () => {
    const t = press();
    expect(t.move({ x: 502, y: 502 })).toBeUndefined();
    expect(t.end().click).toBe(true);
  });

  it("starts a drag at 4 px and follows the cursor from then on", () => {
    const t = press();
    expect(t.move({ x: 504, y: 500 })).toEqual({ x: 104, y: 200 });
    expect(t.move({ x: 650, y: 480 })).toEqual({ x: 250, y: 180 });
    expect(t.end()).toEqual({ click: false, dragged: true });
  });

  it("is never a click once dragged, even if released where it began", () => {
    const t = press();
    t.move({ x: 600, y: 500 });
    t.move({ x: 500, y: 500 });
    expect(t.end().click).toBe(false);
  });

  it("ignores moves without a press and a release without one is no click", () => {
    const t = new DragTracker();
    expect(t.move({ x: 9, y: 9 })).toBeUndefined();
    expect(t.end().click).toBe(false);
  });

  it("starts fresh on the next press", () => {
    const t = press();
    t.move({ x: 900, y: 900 });
    t.end();
    t.start({ x: 0, y: 0 }, { x: 5, y: 5 });
    expect(t.end().click).toBe(true);
  });
});

describe("position", () => {
  it("clamps into the work area on every side", () => {
    const a = main.workArea;
    expect(clampToArea({ x: -50, y: -50, width: SIZE, height: SIZE }, a)).toMatchObject({ x: 0, y: 0 });
    expect(clampToArea({ x: 5000, y: 5000, width: SIZE, height: SIZE }, a)).toMatchObject({ x: 1920 - SIZE, y: 1040 - SIZE });
  });

  it("saves relative to the work area and gives the same place back", () => {
    const rect = { x: 960, y: 520, width: SIZE, height: SIZE };
    const saved = toSaved(rect, [main, second])!;
    expect(saved.display).toBe(1);
    expect(resolvePosition(saved, [main, second], 1, SIZE)).toEqual(rect);
  });

  it("keeps its relative place when the resolution changes", () => {
    const saved = toSaved({ x: 0, y: 572, width: SIZE, height: SIZE }, [main])!;
    const smaller = { id: 1, workArea: { x: 0, y: 0, width: 1280, height: 680 } };
    const r = resolvePosition(saved, [smaller], 1, SIZE);
    expect(r.x).toBe(0);
    expect(r.y + SIZE).toBeLessThanOrEqual(680);
    expect(r.y / (680 - SIZE)).toBeCloseTo(saved.fy, 1);
  });

  it("finds a position saved on a second display, offset and negative", () => {
    const rect = { x: 2400, y: 0, width: SIZE, height: SIZE };
    const saved = toSaved(rect, [main, second])!;
    expect(saved.display).toBe(2);
    expect(resolvePosition(saved, [main, second], 1, SIZE)).toEqual(rect);
  });

  it("falls back to the primary display when the saved one was unplugged", () => {
    const saved = { display: 2, fx: 1, fy: 1 };
    const r = resolvePosition(saved, [main], 1, SIZE);
    expect(r).toMatchObject({ x: Math.round(DEFAULT_POSITION.fx * (1920 - SIZE)), y: Math.round(DEFAULT_POSITION.fy * (1040 - SIZE)) });
  });

  it("uses the default on the primary display when nothing is saved, on screen", () => {
    const r = resolvePosition(undefined, [second, main], 1, SIZE);
    expect(r.x).toBe(0);
    expect(r.y).toBeGreaterThan(300);
    expect(r.y + SIZE).toBeLessThanOrEqual(1040);
  });

  it("clamps saved fractions that fell outside", () => {
    const r = resolvePosition({ display: 1, fx: 4, fy: -2 }, [main], 1, SIZE);
    expect(r).toMatchObject({ x: 1920 - SIZE, y: 0 });
  });

  it("recognises a valid saved position only", () => {
    expect(isSavedPosition({ display: 1, fx: 0.2, fy: 0.3 })).toBe(true);
    expect(isSavedPosition({ display: 1, fx: "a", fy: 0 })).toBe(false);
    expect(isSavedPosition(null)).toBe(false);
  });
});

describe("VisibilityGate", () => {
  it("shows at once", () => expect(new VisibilityGate().update(true)).toBe(true));

  it("doesn't flicker over a short gap", () => {
    const g = new VisibilityGate(3);
    g.update(true);
    expect(g.update(false)).toBe(true);
    expect(g.update(false)).toBe(true);
    expect(g.update(true)).toBe(true);
    expect(g.update(false)).toBe(true);
  });

  it("hides after a sustained gap and shows again at once", () => {
    const g = new VisibilityGate(3);
    g.update(true);
    g.update(false);
    g.update(false);
    expect(g.update(false)).toBe(false);
    expect(g.update(true)).toBe(true);
  });
});

describe("icon page", () => {
  it("has no native tooltip, which could stay up over the game", () => {
    const html = readFileSync(new URL("./renderer/icon.html", import.meta.url), "utf8");
    const body = html.slice(html.indexOf("<body"));
    expect(body).toContain('id="icon"');
    expect(body).not.toMatch(/<title|\stitle=/);
  });
});
