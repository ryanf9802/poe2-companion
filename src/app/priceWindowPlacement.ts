// Where the price check window goes: beside the cursor, never over it (so never over the item the player points at), inside the work area of the
// display the cursor is on. Pure, so it is unit-tested. The size is kept by the app, like the panel's (panelSize.ts): never read back from the window.

import type { Rect } from "./panelPlacement";
import { PANEL_MAX_HEIGHT_SHARE, PANEL_MIN_HEIGHT } from "./panelSize";

export const PRICE_WIDTH = 400;
/** The window starts this tall (the page then fits it to its content). */
export const PRICE_START_HEIGHT = 140;
/** Space between the cursor and the window. The game's own item tooltip sits right beside the item, so this is deliberately not small. */
export const PRICE_GAP = 40;
/** How far above the cursor the window's top edge starts, so it reads as beside the item rather than below it. */
export const PRICE_LIFT = 24;
/** Kept this far inside the work area's edges: at a fractional display scale the window's real bounds can land a pixel outside the ones set. */
export const PRICE_INSET = 2;

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** The height the page asked for, kept to the work area (the page never knows the cap). */
export function priceHeight(wanted: number, areaHeight: number): number {
  return Math.max(PANEL_MIN_HEIGHT, Math.min(Math.round(wanted), Math.round(areaHeight * PANEL_MAX_HEIGHT_SHARE)));
}

/**
 * To the right of the cursor, or to the left when there is no room on the right; its top a little above the cursor, moved up when the bottom would
 * leave the work area. Always worked out from the cursor, never from where the window was, so a tall view that had to shift doesn't leave it shifted.
 */
export function priceWindowSpot(cursor: { x: number; y: number }, size: { width: number; height: number }, area: Rect): { x: number; y: number } {
  const left = area.x + PRICE_INSET;
  const top = area.y + PRICE_INSET;
  const right = cursor.x + PRICE_GAP;
  const x = right + size.width <= area.x + area.width - PRICE_INSET ? right : cursor.x - PRICE_GAP - size.width;
  return { x: clamp(x, left, area.x + area.width - PRICE_INSET - size.width), y: clamp(cursor.y - PRICE_LIFT, top, area.y + area.height - PRICE_INSET - size.height) };
}
