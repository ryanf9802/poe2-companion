// The hotkey's tap and hold, told apart (decision 0034). Pure: the keyboard hook and the app test's simulated keyboard both feed it.

/** A key still down after this long is being held to talk. */
export const HOLD_MS = 300;

export type PressKind = "tap" | "hold";

export interface PressHandlers {
  /** The key went down. `kind` says what the press turned out to be: at release, or once it has been down `HOLD_MS`. */
  press(kind: Promise<PressKind>): void;
  holdStart?(): void;
  holdEnd?(): void;
}

export interface PressTracker {
  /** A key-down event. Repeats while the key is held do nothing; nor does a press `shouldFire` refuses. */
  down(shouldFire: () => boolean): void;
  up(): void;
}

export function pressTracker(handlers: PressHandlers, holdMs = HOLD_MS): PressTracker {
  let held = false;
  let holding = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settle: ((kind: PressKind) => void) | undefined;
  return {
    down(shouldFire) {
      if (held) return;
      held = true;
      if (!shouldFire()) return;
      const kind = new Promise<PressKind>((resolve) => (settle = resolve));
      timer = setTimeout(() => {
        timer = undefined;
        holding = true;
        settle?.("hold");
        handlers.holdStart?.();
      }, holdMs);
      handlers.press(kind);
    },
    up() {
      if (!held) return;
      held = false;
      if (timer) clearTimeout(timer);
      timer = undefined;
      if (holding) handlers.holdEnd?.();
      else settle?.("tap");
      holding = false;
      settle = undefined;
    },
  };
}
