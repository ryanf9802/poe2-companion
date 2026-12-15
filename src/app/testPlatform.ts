import { screen, type BrowserWindow } from "electron";
import { writeFileSync } from "node:fs";
import type { Platform } from "./platform";

/**
 * The simulated desktop for the app test (scripts/app-test), used only with POE2C_APP_TEST set.
 * The test runner sends commands over the process's IPC channel. Nothing here reads or sends real input,
 * touches the clipboard, or shows or focuses a window.
 */

let cursor = { x: 300, y: 300 };
let hovered: string | undefined;
/** The game answers the copy only after the app stopped waiting for it. */
let slowGame = false;
/** Which window the simulated player is typing into. */
let active: "game" | "panel" | "other" = "game";
let gameWindowKnown = false;
let panel: BrowserWindow | undefined;
let input: { shouldFire: () => boolean; onHotkey: () => void; onEscape: () => void } | undefined;

/** Windows reports the panel losing focus a moment after the fact, not during the call that caused it. */
function activate(next: typeof active): void {
  const blurred = active === "panel" && next !== "panel";
  active = next;
  if (blurred) setTimeout(() => panel?.emit("blur"), 10);
}

/** Commands other modules add to the test control channel (the companion icon's, for one). */
const extraCommands = new Map<string, (c: Command) => unknown>();
export const registerTestCommand = (name: string, run: (c: Command) => unknown): void => void extraCommands.set(name, run);
export const setSimulatedCursor = (x: number, y: number): void => void (cursor = { x, y });

export const testPlatform: Platform = {
  simulated: true,
  cursor: () => ({ ...cursor }),
  gameIsForeground: () => active === "game",
  rememberGameWindow: () => {
    if (active === "game") gameWindowKnown = true;
  },
  focusGame: () => {
    if (gameWindowKnown) activate("game");
  },
  focusPanel: () => activate("panel"),
  panelFocused: () => active === "panel",
  present: () => undefined,
  copyItem: async (onLate) => {
    await new Promise((r) => setTimeout(r, 30));
    if (slowGame && hovered) {
      const text = hovered;
      setTimeout(() => onLate?.(text), 150);
      return undefined;
    }
    return hovered;
  },
  startInput: (shouldFire, onHotkey, onEscape) => {
    input = { shouldFire, onHotkey, onEscape };
  },
  stopInput: () => {
    input = undefined;
  },
};

export type Command = { id: number; cmd: string; arg?: string; x?: number; y?: number };

export function startTestControl(win: BrowserWindow, state: () => Record<string, unknown>): void {
  panel = win;
  const js = (code: string) => win.webContents.executeJavaScript(code) as Promise<unknown>;
  const run = async (c: Command): Promise<unknown> => {
    switch (c.cmd) {
      case "hover": // put the cursor somewhere, over this item text or over nothing
        cursor = { x: c.x ?? cursor.x, y: c.y ?? cursor.y };
        hovered = c.arg;
        return true;
      case "slowGame":
        slowGame = c.arg === "on";
        return true;
      case "hotkey":
        if (input?.shouldFire()) input.onHotkey();
        return true;
      case "escape": // reaches the panel page only when the panel has focus; the key hook always sees it
        if (active === "panel") await js(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))`);
        input?.onEscape();
        return true;
      case "key": // a key typed into the focused control; types the character unless the page handled it
        return js(`(() => { const el = document.activeElement; const key = ${JSON.stringify(c.arg)};
          if (el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })) && "value" in el) {
            el.value += key; el.dispatchEvent(new Event("input", { bubbles: true })); }
          return el.value ?? null; })()`);
      case "ask": // type a question and press Enter
        return js(`(() => { const el = document.getElementById("question"); if (!el) return false; el.value = ${JSON.stringify(c.arg)};
          el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); return true; })()`);
      case "click": // clicking the panel gives it focus, as on the desktop
        if (!(await js(`!!document.querySelector(${JSON.stringify(c.arg)})`))) return false;
        activate("panel");
        return js(`(document.querySelector(${JSON.stringify(c.arg)}).click(), true)`);
      case "clickGame":
        activate("game");
        return true;
      case "clickOther": // some other app becomes the active window
        activate("other");
        return true;
      case "look":
        return {
          ...state(),
          active,
          text: await js(`document.body.innerText.replace(/\\s+/g, " ").trim()`),
          contentHeight: await js("document.body.scrollHeight"),
          bounds: win.getBounds(),
          workArea: screen.getDisplayMatching(win.getBounds()).workArea,
        };
      case "screenshot":
        writeFileSync(c.arg!, (await win.webContents.capturePage()).toPNG());
        return true;
      default: {
        const extra = extraCommands.get(c.cmd);
        if (!extra) throw new Error(`Unknown command ${c.cmd}`);
        return extra(c);
      }
    }
  };
  process.on("message", (c: Command) => {
    run(c).then(
      (result) => process.send?.({ id: c.id, result }),
      (err: unknown) => process.send?.({ id: c.id, error: String(err) }),
    );
  });
  // Never outlive the test.
  process.on("disconnect", () => process.exit(0));
}
