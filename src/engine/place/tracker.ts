import { isNotAPlace } from "./areas";
import { parsePlaceText, type PlaceEvent } from "./parse";

/** One stay in an area. Entering the same area again is a new visit. */
export interface Visit {
  id: string;
  /** The area level the log gave for this instance. */
  level: number;
  /** The name the log gave, a moment after the area was generated. */
  name?: string;
  /** Epoch ms of the line that generated it. */
  at?: number;
  /** Deaths by who died (everyone nearby is logged, so the caller picks the player's own name). */
  deaths: Record<string, number>;
}

/** Visits kept. A session is a few hundred area changes at most, and only the last few are ever shown. */
const MAX_VISITS = 60;
const MAX_DEATH_NAMES = 12;
/** The name line follows the generating line by about a second. After this, a name line is something else (the act map). */
const NAME_WINDOW_MS = 60_000;

/**
 * The areas the player has been in this game session, in order. Feed it log lines in order; a line for the client
 * starting (a new game session) clears everything, so an area from an earlier session is never current.
 */
export class PlaceTracker {
  /** Every visit this session, oldest first; the last one is the current area. */
  visits: Visit[] = [];
  /** Time of the line that started this session, when the log we read had it. */
  sessionAt: number | undefined;
  /** A session start has been seen (as opposed to a log read from the middle of a session). */
  sawSessionStart = false;
  private nameWanted = false;

  reset(): void {
    this.visits = [];
    this.sessionAt = undefined;
    this.sawSessionStart = false;
    this.nameWanted = false;
  }

  get current(): Visit | undefined {
    return this.visits.at(-1);
  }

  feedText(text: string): void {
    this.feed(parsePlaceText(text));
  }

  feed(events: readonly PlaceEvent[]): void {
    for (const e of events) this.apply(e);
  }

  private apply(e: PlaceEvent): void {
    const cur = this.current;
    switch (e.type) {
      case "session":
        this.reset();
        this.sawSessionStart = true;
        this.sessionAt = e.at;
        return;
      case "closed":
        this.visits = [];
        this.nameWanted = false;
        return;
      case "area":
        if (isNotAPlace(e.id)) {
          // Character select: the player is nowhere until the next area is generated.
          this.nameWanted = false;
          this.visits.push({ id: e.id, level: e.level, at: e.at, deaths: {} });
        } else {
          this.visits.push({ id: e.id, level: e.level, ...(e.at !== undefined ? { at: e.at } : {}), deaths: {} });
          this.nameWanted = true;
        }
        if (this.visits.length > MAX_VISITS) this.visits.splice(0, this.visits.length - MAX_VISITS);
        return;
      case "scene":
      case "loaded":
        // Only the name that follows a move belongs to it. Later ones (the act map, a loading screen of something else) don't.
        if (cur && this.nameWanted && withinWindow(cur.at, e.at) && (e.type === "scene" || !cur.name)) {
          cur.name = e.name;
          this.nameWanted = false;
        }
        return;
      case "death":
        if (cur && !isNotAPlace(cur.id) && (cur.deaths[e.name] !== undefined || Object.keys(cur.deaths).length < MAX_DEATH_NAMES)) cur.deaths[e.name] = (cur.deaths[e.name] ?? 0) + 1;
        return;
    }
  }
}

const withinWindow = (from: number | undefined, to: number | undefined): boolean => from === undefined || to === undefined || (to >= from && to - from <= NAME_WINDOW_MS);
