import { parseClientLogVersion } from "../version";

// What Client.txt says about where the player is (decision 0023). Only lines the game writes about the player's own moves:
//   [DEBUG Client 59020] Generating level 61 area "G6_1" with seed N     the id and area level, the reliable part
//   [INFO Client 59020] [SCENE] Set Source [Corrupted Expanse]           the display name, about a second later
//   [INFO Client 59020] [LOADING SCREEN] (Corrupted Expanse) Duration = 1.76036 seconds
//   [INFO Client 59020] : Name has been slain.
//   [INFO Client 59020] Closing game gracefully                          the player quit, so they are nowhere
// Chat is in the same file ("[INFO Client 59020] #Name: text"), so a line counts only when the game's own text follows the prefix.
// A party member's move is never logged this way. "[SCENE] Set Source [Act 5]" is the act map being opened, not a move.

export type PlaceEvent =
  | { type: "session"; at?: number }
  | { type: "closed"; at?: number }
  | { type: "area"; id: string; level: number; at?: number }
  | { type: "scene"; name: string; at?: number }
  | { type: "loaded"; name: string; at?: number }
  | { type: "death"; name: string; at?: number };

const STAMP = /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})/;
/** Everything before the text of a line: time, two ids and "[INFO Client 59020] ". */
const PREFIX = /^[^[]*\[[A-Z]+ Client \d+\] /;
const GENERATING = /^Generating level (\d+) area "([^"]+)"/;
const SCENE = /^\[SCENE\] Set Source \[([^\]]*)\]/;
const LOADED = /^\[LOADING SCREEN\] \((.+?)\) Duration = /;
const SLAIN = /^: (.+?) has been slain\.?\s*$/;

/** Epoch ms from the line's timestamp (local time, as the game writes it). */
export function lineTime(line: string): number | undefined {
  const t = STAMP.exec(line);
  if (!t) return undefined;
  const [y, mo, d, h, mi, s] = t.slice(1).map(Number) as [number, number, number, number, number, number];
  return new Date(y, mo - 1, d, h, mi, s).getTime();
}

/** Parse one line. Undefined for everything we don't use (which is almost every line). */
export function parsePlaceLine(line: string): PlaceEvent | undefined {
  // Cheap checks first: most lines of a large log are neither.
  const at = () => {
    const t = lineTime(line);
    return t === undefined ? {} : { at: t };
  };
  const body = (): string => line.replace(PREFIX, "");
  if (line.includes("User agent: PoE ") && !/^[#$%&@]/.test(body()) && parseClientLogVersion(line)) return { type: "session", ...at() };
  if (line.includes("Closing game gracefully")) return /^Closing game gracefully\s*$/.test(body()) ? { type: "closed", ...at() } : undefined;
  if (line.includes("Generating level")) {
    const m = GENERATING.exec(body());
    const level = m ? Number(m[1]) : NaN;
    if (!m || !Number.isInteger(level) || level < 1 || level > 100) return undefined;
    return { type: "area", id: m[2]!, level, ...at() };
  }
  if (line.includes("[SCENE]")) {
    const name = SCENE.exec(body())?.[1]?.trim();
    // "(null)" is the scene being torn down before the next one is set.
    return name && name !== "(null)" ? { type: "scene", name, ...at() } : undefined;
  }
  if (line.includes("[LOADING SCREEN]")) {
    const name = LOADED.exec(body())?.[1]?.trim();
    return name ? { type: "loaded", name, ...at() } : undefined;
  }
  if (line.includes("has been slain")) {
    const name = SLAIN.exec(body())?.[1]?.trim();
    return name ? { type: "death", name, ...at() } : undefined;
  }
  return undefined;
}

/** Parse a chunk of log text. Lines are separated by \n or \r\n. */
export function parsePlaceText(text: string): PlaceEvent[] {
  const events: PlaceEvent[] = [];
  for (const line of text.split("\n")) {
    const e = parsePlaceLine(line.endsWith("\r") ? line.slice(0, -1) : line);
    if (e) events.push(e);
  }
  return events;
}
