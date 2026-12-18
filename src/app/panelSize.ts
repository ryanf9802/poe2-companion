/**
 * The panel's size, kept by the app and never read back from the window. On a fractional display scale a window's size,
 * read in logical pixels, can come back a pixel larger than it was set; writing that back on every move made the panel
 * grow without end. The width is a constant, the height is what the page last asked for (after clamping), and both are
 * handed to the window every time it is moved or resized.
 */

import type { Rect } from "./panelPlacement";

export const PANEL_WIDTH = 440;
/** The window starts as tall as an empty question box; the page then fits it to its content. */
export const PANEL_START_HEIGHT = 140;
export const PANEL_MIN_HEIGHT = 80;
/** The most of the work area's height the panel may take. */
export const PANEL_MAX_HEIGHT_SHARE = 0.8;

let height = PANEL_START_HEIGHT;

export function panelSize(): { width: number; height: number } {
  return { width: PANEL_WIDTH, height };
}

/**
 * The page reports the height it needs. Returns the new intended height, or undefined when it is the one already held
 * (so the same report twice does nothing, and a window that rounded its size can't set off another round).
 */
export function requestPanelHeight(wanted: number, areaHeight: number): number | undefined {
  const h = Math.max(PANEL_MIN_HEIGHT, Math.min(Math.round(wanted), Math.round(areaHeight * PANEL_MAX_HEIGHT_SHARE)));
  // Any change counts, a pixel too: the page asks for the whole pixels it needs, and a growth of one dropped here left a line cut off.
  if (height === h) return undefined;
  height = h;
  return h;
}

export interface BoundsWindow {
  setBounds(r: Rect): void;
}

let at = { x: 0, y: 0 };
const placedListeners: Array<() => void> = [];

/** Told after every placement of the panel (it opened, grew, followed the icon, was corrected): the document panel docks to it. */
export function onPanelPlaced(cb: () => void): void {
  placedListeners.push(cb);
}

/** Where the panel is meant to be, with its intended size: never read from the window. */
export function panelRect(): Rect {
  return { ...at, ...panelSize() };
}

/** Put the panel at a position with its intended size. Nothing is read from the window. */
export function placePanelWindow(win: BoundsWindow, x: number, y: number): void {
  const { width, height: h } = panelSize();
  win.setBounds({ x, y, width, height: h });
  at = { x, y };
  for (const cb of placedListeners) cb();
}

let checked = "";

/**
 * The window's real size, compared with the intended one. Returns "ok", or "correct" the first time a given intended size
 * is found off by more than 2 px (the caller logs it once and sets the size again), or "ignore" when it was already
 * corrected for this size and is still off: it never corrects in a loop. Seeing the size right again starts it over.
 */
export function checkPanelDrift(actual: { width: number; height: number }): "ok" | "correct" | "ignore" {
  const want = panelSize();
  if (Math.abs(actual.width - want.width) <= 2 && Math.abs(actual.height - want.height) <= 2) {
    // Right again: a later drift at this same size (a window moved between displays of different scales) is corrected once more.
    checked = "";
    return "ok";
  }
  const key = `${want.width}x${want.height}`;
  if (checked === key) return "ignore";
  checked = key;
  return "correct";
}
