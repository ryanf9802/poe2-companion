/** Where the panel opens: beside the companion icon, never over it, fully inside the work area. Pure, so it is unit-tested. */

export type Rect = { x: number; y: number; width: number; height: number };
export type Size = { width: number; height: number };

/** Space between the icon and the panel. */
export const PANEL_GAP = 10;

import { snapNear } from "./panelSize";

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** The panel sits to the right of the icon, or to the left when there is more room there. */
export function panelOnRight(icon: Rect, area: Rect): boolean {
  return area.x + area.width - (icon.x + icon.width) >= icon.x - area.x;
}

/**
 * The panel grows taller as answers arrive. It keeps its top edge when the icon is in the upper half of the work area
 * (and grows downward), and its bottom edge when the icon is in the lower half (and grows upward). The side edge nearest
 * the icon never moves either way.
 */
export function growsUp(icon: Rect, area: Rect): boolean {
  return icon.y + icon.height / 2 > area.y + area.height / 2;
}

/**
 * `origin` is the point in panel coordinates nearest the icon: the panel scales out of it when it opens.
 */
export function panelPlacement(icon: Rect, size: Size, area: Rect): { x: number; y: number; origin: { x: number; y: number } } {
  const right = panelOnRight(icon, area);
  const wanted = right ? icon.x + icon.width + PANEL_GAP : icon.x - PANEL_GAP - size.width;
  const x = clamp(wanted, area.x, area.x + area.width - size.width);
  const wantedY = growsUp(icon, area) ? snapNear(icon.y + icon.height) - size.height : snapNear(icon.y);
  const y = clamp(wantedY, area.y, area.y + area.height - size.height);
  const originX = right ? 0 : size.width;
  const originY = clamp(icon.y + icon.height / 2 - y, 0, size.height);
  return { x, y, origin: { x: originX, y: originY } };
}

/**
 * The panel's top edge at a given height. Always worked out from the icon, never from where the panel was: a tall view
 * that had to shift to fit on screen must not leave the panel shifted when it shrinks again.
 */
export function panelTopFor(height: number, icon: Rect, area: Rect, margin = 8): number {
  const y = growsUp(icon, area) ? snapNear(icon.y + icon.height) - height : snapNear(icon.y);
  return clamp(y, area.y, area.y + area.height - height - margin);
}
