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

/**
 * Two heights. The window is as tall as the room allows (the cap: a share of the work area, and the room between the icon and the screen edge the panel
 * grows toward) and is laid out only when that room changes: the panel opens, the icon moves, the display or its scale changes. The visible panel is a box inside it,
 * as tall as the page last asked for, pinned to the edge nearest the icon: its height is the page's CSS, never a resize of the window, so adding a line or
 * streaming an answer can't show a stale frame of a resizing window. The window is click-through outside the visible box (see main.ts).
 */
let windowHeight = PANEL_START_HEIGHT;
let visibleHeight = PANEL_START_HEIGHT;
let spot = { x: 0, y: 0 };

/** The window's size: its width, and the height the room allows. */
export function panelSize(): { width: number; height: number } {
  return { width: PANEL_WIDTH, height: windowHeight };
}

/** The cap on the panel's height, to a whole step. */
export const panelCap = (areaHeight: number, roomOnGrowthSide: number): number =>
  Math.max(PANEL_MIN_HEIGHT, snapDown(Math.min(areaHeight * PANEL_MAX_HEIGHT_SHARE, roomOnGrowthSide)));

/** The room changed: the window's height follows it (the visible box can't be taller). Returns true when the window's height changed. */
export function setPanelWindowHeight(areaHeight: number, roomOnGrowthSide: number): boolean {
  const next = panelCap(areaHeight, roomOnGrowthSide);
  visibleHeight = Math.min(visibleHeight, next);
  if (next === windowHeight) return false;
  windowHeight = next;
  return true;
}

/**
 * The page reports the height it needs. Returns the new height of the visible box, or undefined when it is the one already held. Nothing is resized:
 * this is for the main process's own idea of where the visible box is (hit-testing, auto-hide, docking). Beyond the window's height only the conversation scrolls.
 */
export function requestPanelHeight(wanted: number): number | undefined {
  const h = Math.max(PANEL_MIN_HEIGHT, Math.min(snapUp(wanted), windowHeight));
  if (visibleHeight === h) return undefined;
  visibleHeight = h;
  for (const cb of placedListeners) cb();
  return h;
}

export const panelVisibleHeight = (): number => visibleHeight;

export interface BoundsWindow {
  setBounds(r: Rect): void;
}

const placedListeners: Array<() => void> = [];

/** Told whenever the visible panel moves or changes height: the document panel docks to it. */
export function onPanelPlaced(cb: () => void): void {
  placedListeners.push(cb);
}

/** Put the panel window at a position with its intended size. Nothing is read from the window. */
export function placePanelWindow(win: BoundsWindow, x: number, y: number): void {
  const { width, height: h } = panelSize();
  spot = { x, y };
  win.setBounds({ x, y, width, height: h });
  for (const cb of placedListeners) cb();
  for (const cb of placedListeners) cb();
}

/**
 * The visible panel: the box inside the window, pinned to the window's edge nearest the icon. What the cursor, auto-hide and a docked side panel mean by
 * "the panel". `growsUp` is true when the icon is in the lower half (the box is pinned to the window's bottom).
 */
export function panelVisibleRect(growsUp: boolean): Rect {
  return { x: spot.x, y: growsUp ? spot.y + windowHeight - visibleHeight : spot.y, width: PANEL_WIDTH, height: visibleHeight };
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
