/** Decides when the unfocused panel should close because the cursor went elsewhere. */

type Point = { x: number; y: number };
type Rect = { x: number; y: number; width: number; height: number };

/** Moves shorter than this from where the panel opened, or from the panel once it was reached, never close it. */
export const HIDE_DISTANCE = 260;
/** Of the distance moved, the share that has to be towards the panel to count as heading for it. */
const TOWARDS = 0.4;

export function distanceTo(r: Rect, p: Point): number {
  return Math.hypot(Math.max(r.x - p.x, 0, p.x - (r.x + r.width)), Math.max(r.y - p.y, 0, p.y - (r.y + r.height)));
}

/** The distance to the nearest of several rectangles: the panel and the document panel beside it are one area. */
export const distanceToAny = (rects: Rect[], p: Point): number => Math.min(...rects.map((r) => distanceTo(r, p)));

export class AutoHide {
  private reached = false;

  /** @param from where the cursor was when the panel opened: usually over an item, far from the panel. */
  constructor(private readonly from: Point) {}

  /** True when the panel should close. Call with each new cursor position. */
  moved(cursor: Point, panel: Rect | Rect[]): boolean {
    const area = Array.isArray(panel) ? panel : [panel];
    const gap = distanceToAny(area, cursor);
    if (gap === 0) this.reached = true;
    if (this.reached) return gap > HIDE_DISTANCE;
    const travelled = Math.hypot(cursor.x - this.from.x, cursor.y - this.from.y);
    if (travelled <= HIDE_DISTANCE) return false;
    return distanceToAny(area, this.from) - gap < travelled * TOWARDS;
  }
}
