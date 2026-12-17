import { uIOhook, UiohookKey } from "uiohook-napi";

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
/** The price check key (priceKey.ts): the hotkey with Ctrl, or undefined when the hotkey already has it. */
let price: ParsedHotkey | undefined;
let paused = false;
let held = false;
let priceHeld = false;
let started = false;
/** Is a Ctrl key down right now, as the keyboard hook last saw it? Only meant for the moments right after a Ctrl+key press (see copyKeys.ts). */
let ctrlDown = false;
export const ctrlHeld = (): boolean => ctrlDown;

export function setHotkey(text: string): boolean {
  const parsed = parseHotkey(text);
  if (!parsed) return false;
  current = parsed;
  return true;
}

export function setPriceHotkey(text: string | undefined): void {
  price = text ? parseHotkey(text) : undefined;
}

export function pauseHotkey(value: boolean): void {
  paused = value;
}

/** The two keys as the hook holds them now (for the app test, and the unit test of what each one fires). */
export const hotkeysNow = (): { hotkey?: ParsedHotkey; price?: ParsedHotkey } => ({ hotkey: current, price });

export const matches = (k: ParsedHotkey, e: { keycode: number; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }): boolean =>
  e.keycode === k.keycode && e.ctrlKey === k.ctrl && e.altKey === k.alt && e.shiftKey === k.shift;

/** `onPress` is the hotkey, `onPrice` the price check key. Neither fires for the other: the modifiers must match exactly. */
export function startHotkey(shouldFire: () => boolean, onPress: () => void, onPrice: () => void = () => undefined): void {
  if (started) return;
  started = true;
  uIOhook.on("keydown", (e) => {
    if (e.keycode === UiohookKey.Ctrl || e.keycode === UiohookKey.CtrlRight) ctrlDown = true;
    if (paused) return;
    if (current && matches(current, e)) {
      if (held) return; // ignore key repeat while held
      held = true;
      if (shouldFire()) onPress();
    } else if (price && matches(price, e)) {
      if (priceHeld) return;
      priceHeld = true;
      if (shouldFire()) onPrice();
    }
  });
  uIOhook.on("keyup", (e) => {
    if (e.keycode === UiohookKey.Ctrl || e.keycode === UiohookKey.CtrlRight) ctrlDown = false;
    if (current && e.keycode === current.keycode) held = false;
    if (price && e.keycode === price.keycode) priceHeld = false;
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
