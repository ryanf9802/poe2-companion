// Where the document panel docks (decision 0030): beside the main panel with the same top edge, on the side that has room. Pure, so it is unit-tested.

import { PANEL_GAP, type Rect } from "./panelPlacement";

/** Wide enough for Done, Name, Lv, Arm, Eva, ES and Copy without scrolling sideways. */
export const SIDE_WIDTH = 440;
/** Narrower than this and the panel would be a sliver: it takes what room there is, but not less. */
export const SIDE_MIN_WIDTH = 260;
export const SIDE_START_HEIGHT = 200;
export const SIDE_MIN_HEIGHT = 120;
/** The most of the work area's height it may take: the same share as the main panel. */
export const SIDE_MAX_HEIGHT_SHARE = 0.8;

let height = SIDE_START_HEIGHT;

export function sideHeight(): number {
  return height;
}

/** The page reports the height it needs; main clamps it and holds it. Undefined when it is the one already held. */
export function requestSideHeight(wanted: number, areaHeight: number): number | undefined {
  const h = Math.max(SIDE_MIN_HEIGHT, Math.min(Math.round(wanted), Math.round(areaHeight * SIDE_MAX_HEIGHT_SHARE)));
  if (h === height) return undefined;
  height = h;
  return h;
}

export interface SidePlacement extends Rect {
  /** The side of the main panel it sits on. */
  side: "left" | "right";
}

/**
 * `panel` is the main panel's intended rectangle, `area` the work area of its display, `icon` the companion icon when it is shown (it sits beside the
 * panel and must not be covered). The preferred side is the one away from the icon, then the one with more room. The width is `SIDE_WIDTH`, or
 * what fits on that side (never under `SIDE_MIN_WIDTH`); the top edge is the panel's, moved up only as far as keeps the window inside the area.
 */
export function sidePlacement(panel: Rect, area: Rect, h: number, icon?: Rect): SidePlacement {
  const gap = PANEL_GAP;
  const right = { from: panel.x + panel.width + gap, to: area.x + area.width };
  const left = { from: area.x, to: panel.x - gap };
  // The icon is on the panel's near side: a panel on that side starts beyond it.
  if (icon) {
    if (icon.x >= panel.x + panel.width - 1) right.from = Math.max(right.from, icon.x + icon.width + gap);
    else if (icon.x + icon.width <= panel.x + 1) left.to = Math.min(left.to, icon.x - gap);
  }
  const room = (s: { from: number; to: number }): number => s.to - s.from;
  const awayFromIcon: "left" | "right" = icon ? (icon.x + icon.width / 2 < panel.x + panel.width / 2 ? "right" : "left") : "right";
  let side = awayFromIcon;
  const other = side === "right" ? "left" : "right";
  const span = (s: "left" | "right") => (s === "right" ? right : left);
  if (room(span(side)) < SIDE_WIDTH && room(span(other)) > room(span(side))) side = other;
  const s = span(side);
  const width = Math.max(SIDE_MIN_WIDTH, Math.min(SIDE_WIDTH, room(s)));
  const x = side === "right" ? s.from : Math.max(area.x, s.to - width);
  // The same top edge as the panel, and as tall as is wanted down to the bottom of the area; only when that leaves too little does it move up.
  const top = Math.max(area.y, panel.y);
  const below = area.y + area.height - top;
  const tall = below >= SIDE_MIN_HEIGHT ? Math.min(h, below) : Math.min(h, area.height);
  const y = below >= SIDE_MIN_HEIGHT ? top : area.y + area.height - tall;
  return { x: Math.min(x, area.x + area.width - width), y, width, height: tall, side };
}
