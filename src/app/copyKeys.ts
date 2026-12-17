// The Ctrl of the copy keypress (decision 0005: one Ctrl+C per press). The price check key is Ctrl plus the hotkey, so the player is usually still
// holding Ctrl when the copy starts. Sending Ctrl down and up then would let go of their Ctrl under their finger. Instead the copy waits for them to
// let go (a moment), and only if they keep holding it does it leave Ctrl alone altogether: either way no Ctrl is left down and none is released early.

export interface CtrlIO {
  /** Is a Ctrl key down right now (the keyboard hook's view of the player's keys)? */
  ctrlHeld(): boolean;
  toggleCtrl(dir: "down" | "up"): void;
  sleep(ms: number): Promise<void>;
  now(): number;
}

/** How long the copy waits for a held Ctrl to be let go. */
export const CTRL_WAIT_MS = 500;

/**
 * Press Ctrl for the copy. `mayBeHeld` is true after a Ctrl+key press of ours (the price key), when it is worth checking. Resolves to the function that
 * releases what this pressed (nothing, when the player's own Ctrl is the one being held).
 */
export async function pressCtrl(io: CtrlIO, mayBeHeld: boolean): Promise<() => void> {
  if (mayBeHeld) {
    const until = io.now() + CTRL_WAIT_MS;
    while (io.ctrlHeld() && io.now() < until) await io.sleep(10);
    if (io.ctrlHeld()) return () => undefined;
  }
  io.toggleCtrl("down");
  return () => io.toggleCtrl("up");
}
