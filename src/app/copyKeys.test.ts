import { describe, expect, it } from "vitest";
import { CTRL_WAIT_MS, pressCtrl, type CtrlIO } from "./copyKeys";

/** A fake keyboard: the player's Ctrl (released at `releaseAt` ms, or never) and the keys the app sent. */
function keyboard(releaseAt: number | undefined) {
  let t = 0;
  const sent: string[] = [];
  let sentDown = false;
  const io: CtrlIO = {
    ctrlHeld: () => (releaseAt === undefined ? true : t < releaseAt) && !sentDown,
    toggleCtrl: (dir) => {
      sent.push(`ctrl ${dir}`);
      sentDown = dir === "down";
    },
    sleep: async (ms) => void (t += ms),
    now: () => t,
  };
  return { io, sent, at: () => t };
}

describe("the Ctrl of the copy keypress", () => {
  it("presses and releases its own Ctrl when the player isn't holding one", async () => {
    const k = keyboard(0);
    const release = await pressCtrl(k.io, true);
    release();
    expect(k.sent).toEqual(["ctrl down", "ctrl up"]);
  });
  it("waits for the player to let go of Ctrl, then presses its own and releases it: nothing is left down or let go early", async () => {
    const k = keyboard(120);
    const release = await pressCtrl(k.io, true);
    expect(k.at()).toBeGreaterThanOrEqual(120);
    expect(k.at()).toBeLessThan(CTRL_WAIT_MS);
    release();
    expect(k.sent).toEqual(["ctrl down", "ctrl up"]);
  });
  it("sends no Ctrl at all when the player keeps holding it", async () => {
    const k = keyboard(undefined);
    const release = await pressCtrl(k.io, true);
    release();
    expect(k.sent).toEqual([]);
    expect(k.at()).toBeGreaterThanOrEqual(CTRL_WAIT_MS);
  });
  it("doesn't look at the keyboard for an ordinary hotkey press", async () => {
    const k = keyboard(undefined);
    const release = await pressCtrl(k.io, false);
    release();
    expect(k.sent).toEqual(["ctrl down", "ctrl up"]);
    expect(k.at()).toBe(0);
  });
});
