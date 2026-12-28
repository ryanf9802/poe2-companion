import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOLD_MS, pressTracker, type PressKind } from "./press";

function tracker() {
  const seen: string[] = [];
  const kinds: PressKind[] = [];
  const keys = pressTracker({
    press: (kind) => {
      seen.push("press");
      void kind.then((k) => kinds.push(k));
    },
    holdStart: () => seen.push("start"),
    holdEnd: () => seen.push("end"),
  });
  return { keys, seen, kinds };
}
const yes = () => true;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("pressTracker", () => {
  it("calls a quick release a tap, with no hold", async () => {
    const t = tracker();
    t.keys.down(yes);
    await vi.advanceTimersByTimeAsync(HOLD_MS - 50);
    t.keys.up();
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    expect(t.seen).toEqual(["press"]);
    expect(t.kinds).toEqual(["tap"]);
  });

  it("presses at once, then holds, and ends at the release", async () => {
    const t = tracker();
    t.keys.down(yes);
    expect(t.seen).toEqual(["press"]);
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    expect(t.seen).toEqual(["press", "start"]);
    expect(t.kinds).toEqual(["hold"]);
    t.keys.up();
    expect(t.seen).toEqual(["press", "start", "end"]);
  });

  it("ignores the key repeating while held", async () => {
    const t = tracker();
    t.keys.down(yes);
    for (let i = 0; i < 20; i++) {
      await vi.advanceTimersByTimeAsync(33);
      t.keys.down(yes);
    }
    t.keys.up();
    expect(t.seen).toEqual(["press", "start", "end"]);
  });

  it("does nothing for a press it shouldn't fire on, repeats included", async () => {
    const t = tracker();
    let asked = 0;
    const no = () => (asked++, false);
    t.keys.down(no);
    t.keys.down(yes);
    await vi.advanceTimersByTimeAsync(HOLD_MS);
    t.keys.up();
    expect([asked, t.seen]).toEqual([1, []]);
    t.keys.down(yes);
    t.keys.up();
    expect(t.seen).toEqual(["press"]);
  });

  it("takes a release with no press as nothing", () => {
    const t = tracker();
    t.keys.up();
    expect(t.seen).toEqual([]);
  });
});
