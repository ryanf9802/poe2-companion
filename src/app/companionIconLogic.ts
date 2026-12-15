/** The companion icon's pure logic: its state, click versus drag, where it lives, and when it shows. No Electron here. */
import type { Rect } from "./panelPlacement";

export type IconState = "idle" | "thinking" | "ready" | "recording" | "problem";

export interface IconInputs {
  recording: boolean;
  /** The last question: still coming, finished and not yet read, or nothing waiting. */
  answer: "none" | "waiting" | "unread";
  /** The last question failed and the panel hasn't been opened since. */
  problem: boolean;
}

/** What the player sees at a glance. The order is what matters most right now. */
export function iconState(i: IconInputs): IconState {
  if (i.recording) return "recording";
  if (i.problem) return "problem";
  if (i.answer === "waiting") return "thinking";
  if (i.answer === "unread") return "ready";
  return "idle";
}

export const STATE_LABELS: Record<IconState, string> = {
  idle: "poe2c",
  thinking: "poe2c: thinking",
  ready: "poe2c: answer ready",
  recording: "poe2c: recording gear",
  problem: "poe2c: the last question failed",
};

// ---------- click versus drag ----------

type Point = { x: number; y: number };

/** Moves shorter than this are a click, not a drag. */
export const DRAG_DISTANCE = 4;

/** Follows one press on the icon. The window moves by how far the cursor moved from where the press began. */
export class DragTracker {
  private cursor0?: Point;
  private pos0?: Point;
  private dragging = false;

  get active(): boolean {
    return !!this.cursor0;
  }

  start(cursor: Point, windowPos: Point): void {
    this.cursor0 = cursor;
    this.pos0 = windowPos;
    this.dragging = false;
  }

  /** Where the window should be now, or undefined while it is still just a press. */
  move(cursor: Point): Point | undefined {
    if (!this.cursor0 || !this.pos0) return undefined;
    const dx = cursor.x - this.cursor0.x;
    const dy = cursor.y - this.cursor0.y;
    if (!this.dragging && Math.hypot(dx, dy) < DRAG_DISTANCE) return undefined;
    this.dragging = true;
    return { x: this.pos0.x + dx, y: this.pos0.y + dy };
  }

  /** Ends the press. `click` is true only if it never became a drag. */
  end(): { click: boolean; dragged: boolean } {
    const result = { click: this.active && !this.dragging, dragged: this.dragging };
    this.cursor0 = this.pos0 = undefined;
    this.dragging = false;
    return result;
  }
}

// ---------- position ----------

export interface DisplayInfo {
  id: number;
  workArea: Rect;
}

/** Saved relative to a display's work area, so it survives a change of resolution: 0 is the left or top edge, 1 the right or bottom. */
export interface SavedPosition {
  display: number;
  fx: number;
  fy: number;
}

/**
 * The default, chosen to keep clear of PoE2's own HUD: the life and mana globes are in the bottom corners, the flasks and skill
 * bar run along the bottom, the minimap is top right, the quest tracker is on the right and the party list top left. The left
 * edge a little below the middle of the screen is empty in the default layout. The chat window opens lower on the left.
 */
export const DEFAULT_POSITION: Omit<SavedPosition, "display"> = { fx: 0, fy: 0.55 };

export function clampToArea(r: Rect, area: Rect): Rect {
  const x = Math.min(Math.max(r.x, area.x), Math.max(area.x, area.x + area.width - r.width));
  const y = Math.min(Math.max(r.y, area.y), Math.max(area.y, area.y + area.height - r.height));
  return { ...r, x: Math.round(x), y: Math.round(y) };
}

/** The display with the most overlap with `r`, else the one nearest its centre. */
export function displayFor(r: Rect, displays: DisplayInfo[]): DisplayInfo | undefined {
  let best: DisplayInfo | undefined;
  let bestArea = 0;
  for (const d of displays) {
    const w = Math.min(r.x + r.width, d.workArea.x + d.workArea.width) - Math.max(r.x, d.workArea.x);
    const h = Math.min(r.y + r.height, d.workArea.y + d.workArea.height) - Math.max(r.y, d.workArea.y);
    if (w > 0 && h > 0 && w * h > bestArea) {
      best = d;
      bestArea = w * h;
    }
  }
  if (best) return best;
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  const dist = (d: DisplayInfo) => Math.hypot(Math.max(d.workArea.x - cx, 0, cx - (d.workArea.x + d.workArea.width)), Math.max(d.workArea.y - cy, 0, cy - (d.workArea.y + d.workArea.height)));
  return [...displays].sort((a, b) => dist(a) - dist(b))[0];
}

export function toSaved(r: Rect, displays: DisplayInfo[]): SavedPosition | undefined {
  const d = displayFor(r, displays);
  if (!d) return undefined;
  const a = d.workArea;
  const frac = (v: number, span: number) => (span > 0 ? Math.min(Math.max(v / span, 0), 1) : 0);
  return { display: d.id, fx: frac(r.x - a.x, a.width - r.width), fy: frac(r.y - a.y, a.height - r.height) };
}

export function isSavedPosition(v: unknown): v is SavedPosition {
  const p = v as SavedPosition | null;
  return !!p && typeof p === "object" && [p.display, p.fx, p.fy].every((n) => typeof n === "number" && Number.isFinite(n));
}

/** Turn a saved position (or the default) into a window rectangle that is fully on a connected display. */
export function resolvePosition(saved: SavedPosition | undefined, displays: DisplayInfo[], primaryId: number, size: number): Rect {
  const d = displays.find((x) => x.id === saved?.display) ?? displays.find((x) => x.id === primaryId) ?? displays[0];
  if (!d) return { x: 0, y: 0, width: size, height: size };
  const a = d.workArea;
  const p = saved && displays.some((x) => x.id === saved.display) ? saved : { ...DEFAULT_POSITION, display: d.id };
  const rect = { x: a.x + p.fx * (a.width - size), y: a.y + p.fy * (a.height - size), width: size, height: size };
  return clampToArea({ ...rect, x: Math.round(rect.x), y: Math.round(rect.y) }, a);
}

// ---------- visibility ----------

/**
 * The icon shows at once when the game or the panel becomes active, and hides only after it has been inactive for a few checks
 * in a row: the brief gap while focus moves between the game and the panel must not make it flicker.
 */
export class VisibilityGate {
  private shown = false;
  private misses = 0;

  constructor(private readonly holdChecks = 3) {}

  update(wanted: boolean): boolean {
    if (wanted) {
      this.misses = 0;
      this.shown = true;
    } else if (this.shown && ++this.misses >= this.holdChecks) {
      this.shown = false;
    }
    return this.shown;
  }
}
