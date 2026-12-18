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
/**
 * Heights and the edge the panel holds still are multiples of this many DIPs. At 125%, 150%, 175% and 200% that is a whole number of physical
 * pixels (5, 6, 7, 8), so the window's physical size and position never round differently from one height to the next: a rounding of one pixel
 * would move the edge that must hold still.
 */
export const PANEL_STEP = 4;
export const snapDown = (v: number): number => Math.floor(v / PANEL_STEP) * PANEL_STEP;
export const snapUp = (v: number): number => Math.ceil(v / PANEL_STEP) * PANEL_STEP;
export const snapNear = (v: number): number => Math.round(v / PANEL_STEP) * PANEL_STEP;

let height = PANEL_START_HEIGHT;

export function panelSize(): { width: number; height: number } {
  return { width: PANEL_WIDTH, height };
}

/**
 * The page reports the height it needs. Returns the new intended height, or undefined when it is the one already held
 * (so the same report twice does nothing, and a window that rounded its size can't set off another round).
 */
export function requestPanelHeight(wanted: number, areaHeight: number, roomOnGrowthSide = Infinity): number | undefined {
  // The cap is the share of the work area and also the room between the icon and the screen edge the panel grows toward: past that the panel would have to
  // move to fit, and the edge beside the icon must never move. Beyond the cap only the conversation scrolls.
  const max = snapDown(Math.min(areaHeight * PANEL_MAX_HEIGHT_SHARE, roomOnGrowthSide));
  const h = Math.max(PANEL_MIN_HEIGHT, Math.min(snapUp(wanted), max));
  // Any change counts, a pixel too: the page asks for the whole pixels it needs, and a growth of one dropped here left a line cut off.
  if (height === h) return undefined;
  height = h;
  return h;
}

/** The window is taller than the room allows (the icon moved, or the screen changed): the intended height is lowered to it. Returns it when it changed. */
export function capPanelHeight(roomOnGrowthSide: number, areaHeight: number): number | undefined {
  const max = Math.max(PANEL_MIN_HEIGHT, snapDown(Math.min(areaHeight * PANEL_MAX_HEIGHT_SHARE, roomOnGrowthSide)));
  if (height <= max) return undefined;
  height = max;
  return max;
}

export interface BoundsWindow {
  setBounds(r: Rect): void;
}

/** Put the panel at a position with its intended size. Nothing is read from the window. */
export function placePanelWindow(win: BoundsWindow, x: number, y: number): void {
  const { width, height: h } = panelSize();
  win.setBounds({ x, y, width, height: h });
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
