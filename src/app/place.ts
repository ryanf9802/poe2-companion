import { placeView, PlaceTracker, type PlaceView } from "../engine/place";
import type { LogTail, TailRead } from "./logTail";

// Where the player is, from Client.txt (decision 0023). Fed by the log reading in profile.ts on the same hotkey-driven reads.

const tracker = new PlaceTracker();

/** How far back to look for the start of the game session when the first window doesn't have it. */
const LOOK_BACK_STEP = 4 * 1024 * 1024;
const LOOK_BACK_MAX = 32 * 1024 * 1024;

/**
 * Take in what a read of the log found. A new window (first read after a start, a truncated or replaced file) rebuilds
 * everything. If the window has no line for the game starting, it goes back for it, so the session's areas are all there
 * and a session that ended before the window isn't taken for this one.
 */
export async function feedPlace(read: TailRead, tail: LogTail, file: string): Promise<void> {
  if (!read.reset) {
    tracker.feedText(read.text);
    return;
  }
  tracker.reset();
  let text = read.text;
  if (!/User agent: PoE /.test(text)) {
    let end = tail.windowStart;
    let back = 0;
    while (end > 0 && back < LOOK_BACK_MAX) {
      const chunk = await tail.readBefore(file, end, LOOK_BACK_STEP);
      back += end - chunk.start;
      end = chunk.start;
      text = chunk.text + text;
      if (/User agent: PoE /.test(chunk.text)) break;
    }
  }
  tracker.feedText(text);
}

export function forgetPlaces(): void {
  tracker.reset();
}

/** Where the player is now, or undefined when unknown (no area seen this game session, or at character select). */
export function currentPlace(playerName?: string): PlaceView | undefined {
  return placeView(tracker.visits, { playerName });
}

/** For tests and logging. */
export const placeSession = (): { visits: number; sawSessionStart: boolean } => ({ visits: tracker.visits.length, sawSessionStart: tracker.sawSessionStart });
