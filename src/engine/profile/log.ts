import type { LogEvent } from "./types";

const STAMP = /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})/;
// "2026/12/14 19:23:45 123456 abc [INFO Client 1234] : Name (Class) is now level 12"
const LEVEL = /\] : (.+?) \(([^()]+)\) is now level (\d+)\s*$/;

// "... [INFO Client 1234] : Name has joined the area."
const PRESENCE = /\] : (\S+) has (?:joined|left) the area\.?\s*$/;

// "... [INFO Client 1234] Connected to lon01.login.pathofexile2.com in 13ms.": starting the game, or back at character select.
const LOGIN = /Connected to \S+\.login\.pathofexile2\.com/;

const stampOf = (line: string): number | undefined => {
  const t = STAMP.exec(line);
  if (!t) return undefined;
  const [y, mo, d, h, mi, s] = t.slice(1).map(Number) as [number, number, number, number, number, number];
  return new Date(y, mo - 1, d, h, mi, s).getTime();
};

/** Parse one `Client.txt` line. Returns undefined for lines we don't use. */
export function parseLogLine(line: string): LogEvent | undefined {
  const other = PRESENCE.exec(line);
  if (other) return { type: "presence", name: other[1]! };
  if (LOGIN.test(line)) {
    const at = stampOf(line);
    return at === undefined ? undefined : { type: "login", at };
  }
  const m = LEVEL.exec(line);
  if (!m) return undefined;
  const level = Number(m[3]);
  if (!Number.isInteger(level) || level < 1 || level > 100) return undefined;
  const event: LogEvent = { type: "level", name: m[1]!, className: m[2]!, level };
  const at = stampOf(line);
  if (at !== undefined) event.at = at;
  return event;
}

/** Parse a chunk of log text; unknown lines are skipped. */
export function parseLogText(text: string): LogEvent[] {
  const events: LogEvent[] = [];
  for (const line of text.split(/\r?\n/)) {
    const e = parseLogLine(line);
    if (e) events.push(e);
  }
  return events;
}
