import { uIOhook, UiohookKey } from "uiohook-napi";
import { pressTracker, type PressHandlers } from "./press";

/**
 * The app's one hotkey, watched with a low-level keyboard hook that never consumes keys.
 * Unlike a registered Windows hotkey, the key keeps working normally in other apps;
 * the callback only runs when `shouldFire()` says so (game or panel active).
 */

export interface ParsedHotkey {
  keycode: number;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

const PUNCTUATION: Record<string, string> = {
  "`": "Backquote",
  "-": "Minus",
  "=": "Equal",
  "[": "BracketLeft",
  "]": "BracketRight",
  "\\": "Backslash",
  ";": "Semicolon",
  "'": "Quote",
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
};

/** Parse "Alt+`", "`", "Control+Shift+F2" (Electron accelerator style). */
export function parseHotkey(text: string): ParsedHotkey | undefined {
  // Split on "+" but keep a literal "+" key out of scope: not supported.
  const parts = text.split("+").map((p) => p.trim()).filter(Boolean);
  const keyName = parts.pop();
  if (!keyName) return undefined;
  const mods = new Set(parts.map((p) => p.toLowerCase()));
  let name: string | undefined = PUNCTUATION[keyName];
  if (!name && /^[a-z]$/i.test(keyName)) name = keyName.toUpperCase();
  if (!name && /^[0-9]$/.test(keyName)) name = keyName;
  if (!name && /^F([1-9]|1[0-9]|2[0-4])$/i.test(keyName)) name = keyName.toUpperCase();
  if (!name && /^num[0-9]$/i.test(keyName)) name = `Numpad${keyName.slice(3)}`;
  if (!name && ["Space", "Tab", "Insert", "Delete", "Home", "End", "PageUp", "PageDown"].includes(keyName)) name = keyName;
  const keycode = name ? (UiohookKey as Record<string, number>)[name] : undefined;
  if (keycode === undefined) return undefined;
  return {
    keycode,
    ctrl: mods.has("control") || mods.has("ctrl"),
    alt: mods.has("alt"),
    shift: mods.has("shift"),
  };
}

let current: ParsedHotkey | undefined;
let paused = false;
let started = false;

export function setHotkey(text: string): boolean {
  const parsed = parseHotkey(text);
  if (!parsed) return false;
  current = parsed;
  return true;
}

export function pauseHotkey(value: boolean): void {
  paused = value;
}

export function startHotkey(shouldFire: () => boolean, handlers: PressHandlers): void {
  if (started) return;
  started = true;
  const keys = pressTracker(handlers);
  uIOhook.on("keydown", (e) => {
    if (!current || paused || e.keycode !== current.keycode) return;
    if (e.ctrlKey !== current.ctrl || e.altKey !== current.alt || e.shiftKey !== current.shift) return;
    keys.down(shouldFire); // key repeat while held is ignored there
  });
  uIOhook.on("keyup", (e) => {
    if (current && e.keycode === current.keycode) keys.up();
  });
  uIOhook.start();
}

/**
 * Call `onEscape` when Esc is pressed (without modifiers). Like the hotkey, this never consumes the key.
 * The callback checks for itself whether the game or the panel is the active window.
 */
export function watchEscape(onEscape: () => void): void {
  uIOhook.on("keydown", (e) => {
    if (e.keycode === UiohookKey.Escape && !e.ctrlKey && !e.altKey && !e.shiftKey) onEscape();
  });
}

export function stopHotkey(): void {
  if (started) uIOhook.stop();
  started = false;
}
