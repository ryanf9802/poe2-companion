import { areaById, isNotAPlace, type AreaLookup } from "./areas";
import type { Visit } from "./tracker";

/** Where the player is, resolved: what the prompt line, the history label and the search hint are made from. */
export interface PlaceView {
  id: string;
  /** From the area table when it knows the id, otherwise the name the log gave. Undefined when neither has one. */
  name?: string;
  /** The log's area level: the instance the player is in. */
  level: number;
  act?: number;
  town?: boolean;
  hideout?: boolean;
  waypoint?: boolean;
  bosses?: string[];
  connections?: string[];
  /** Epoch ms of the move into this area, when the log line had a time. */
  enteredAt?: number;
  /** The areas before this one, most recent first, without repeats in a row. */
  before: Array<{ id: string; name?: string; town?: boolean; hideout?: boolean }>;
  /** Times the player died in this area (any visit of it) this session. */
  deaths: number;
}

const MAX_BEFORE = 3;
/** Kingsmarch, the widest, has 12. */
const MAX_CONNECTIONS = 13;

export interface ViewOptions {
  lookup?: AreaLookup;
  /** The player's character name, to count their deaths and no one else's. */
  playerName?: string;
}

/** The current area and what came before it, or undefined when the player isn't in the world (or nothing is known). */
export function placeView(visits: readonly Visit[], opts: ViewOptions = {}): PlaceView | undefined {
  const cur = visits.at(-1);
  if (!cur || isNotAPlace(cur.id)) return undefined;
  const info = (opts.lookup ?? areaById)(cur.id);
  const before: PlaceView["before"] = [];
  let last = cur.id;
  for (let i = visits.length - 2; i >= 0 && before.length < MAX_BEFORE; i--) {
    const v = visits[i]!;
    if (isNotAPlace(v.id) || v.id === last) continue;
    last = v.id;
    const i2 = (opts.lookup ?? areaById)(v.id);
    const name = i2?.name ?? v.name;
    before.push({ id: v.id, ...(name ? { name } : {}), ...(i2?.town ? { town: true } : {}), ...(i2?.hideout ? { hideout: true } : {}) });
  }
  const deaths = opts.playerName ? visits.filter((v) => v.id === cur.id).reduce((n, v) => n + (v.deaths[opts.playerName!] ?? 0), 0) : 0;
  const name = info?.name ?? cur.name;
  return {
    id: cur.id,
    ...(name ? { name } : {}),
    level: cur.level,
    ...(info?.act !== undefined ? { act: info.act } : {}),
    ...(info?.town ? { town: true } : {}),
    ...(info?.hideout ? { hideout: true } : {}),
    ...(info?.waypoint ? { waypoint: true } : {}),
    ...(info?.bosses?.length ? { bosses: info.bosses } : {}),
    ...(info?.connections?.length ? { connections: info.connections } : {}),
    ...(cur.at !== undefined ? { enteredAt: cur.at } : {}),
    before,
    deaths,
  };
}

/** "4 min ago", "1 h 5 min ago". A clock that ran backwards reads as "less than a minute ago". */
export function agoText(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return "less than a minute ago";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min ago` : `${h} h ago`;
  return `${Math.floor(h / 24)} d ago`;
}

const labelOf = (p: { id: string; name?: string; town?: boolean; hideout?: boolean }): string => `${p.name ?? `an unnamed area (${p.id})`}${p.town ? " (town)" : p.hideout ? " (hideout)" : ""}`;

/** The one compact line the model gets. */
export function placeLine(v: PlaceView, now: number): string {
  const facts = [v.act !== undefined ? `Act ${v.act}` : undefined, v.town ? "town" : v.hideout ? "hideout" : undefined, `area level ${v.level}`].filter(Boolean).join(", ");
  const where = v.name ?? `an unnamed area, id ${v.id}`;
  const parts = [`The player is in ${where} (${facts})${v.enteredAt !== undefined ? `, entered ${agoText(now - v.enteredAt)}` : ""}.`];
  if (v.before.length) parts.push(`Before that: ${v.before[0] ? labelOf(v.before[0]) : ""}${v.before.length > 1 ? `, and earlier ${v.before.slice(1).map(labelOf).join(", ")}` : ""}.`);
  if (v.waypoint) parts.push("There is a waypoint here.");
  if (v.bosses?.length) parts.push(`Bosses here: ${v.bosses.join(", ")}.`);
  if (v.connections?.length) parts.push(`Connects to: ${v.connections.slice(0, MAX_CONNECTIONS).join(", ")}.`);
  if (v.deaths > 0) parts.push(`The player has died ${v.deaths === 1 ? "once" : `${v.deaths} times`} here this session.`);
  return parts.join(" ");
}

/** What the model is told about how to use the line. It sits with the line, so it costs nothing when the area is unknown. */
export const PLACE_NOTE = "Context only: use it when the question is about a place, a route, a quest step, a boss or drops here; ignore it for everything else. Never open an answer with where the player is, and don't repeat it unless it is the answer.";

export function placeBlock(line: string): string {
  return `<place>\n${line}\n${PLACE_NOTE}\n</place>`;
}

/** The area as one short label for the history list: "Corrupted Expanse". */
export const placeLabel = (v: PlaceView): string | undefined => v.name;

// ---------- the first wiki search ----------

const NOUNS = "exit|exits|waypoint|boss|bosses|door|room|chest|shrine|npc|portal|checkpoint|altar|lever|objective|entrance|stairs|staircase|ladder|passage|secret|key|switch|ritual|quest";
const PLACE_QUESTION: RegExp[] = [
  /\bwhere (?:do i|should i|can i|to|am i|are we|do we) ?(?:go|head|travel|turn|start|continue|progress|walk|run|explore)\b/,
  new RegExp(`\\bwhere(?: is| are| do i find| can i find| do i get)\\b[^.?!]{0,30}\\b(?:${NOUNS})\\b`),
  /\b(?:way|path|route|road) (?:ahead|forward|on|out|onward|through)\b|\bwhich way\b/,
  /\bwhat(?:s| is) next\s*[?!.]*\s*$|\bwhat (?:do|should) i do (?:next|here|now)\b|\bwhat now\b|\bnext (?:area|zone|objective|step|quest|waypoint)\b/,
  /\bhow do i (?:get|go) (?:to|out|past|through|into|across|up|down|back|there|here|in|inside)\b|\bhow do i (?:leave|exit|progress|proceed)\b/,
  /\bhow do i (?:beat|kill|defeat|clear|finish|complete) (?:this|the|that)\b[^.?!]{0,25}\b(?:boss|area|zone|map|quest|encounter|act)\b/,
  /\b(?:boss|bosses)\b[^.?!]{0,30}\b(?:here|this (?:area|zone|map|level|place)|in this)\b|\b(?:here|this (?:area|zone|map|place))\b[^.?!]{0,30}\b(?:boss|bosses)\b|\bwhat boss\b/,
  /\b(?:area|zone|map) level\b|\bwhat level is (?:this|the) (?:area|zone|map|place)\b/,
  /\bhidden (?:room|area|path|passage|door|chest|treasure)s?\b|\bsecret (?:room|area|path|passage|door|chest)s?\b|\bdead end\b|\bi(?:m| am) (?:stuck|lost)\b|\bcant (?:find|get past|progress)\b[^.?!]{0,20}\b(?:exit|way|door|boss|waypoint|objective)\b/,
  /\b(?:drop|drops|loot)\b[^.?!]{0,20}\b(?:here|this (?:area|zone|boss))\b|\bwhat (?:monsters|enemies|mobs) (?:are )?(?:here|in this)\b|\b(?:current|this) (?:quest|objective)\b/,
  /\b(?:pois?|points? of interest|(?:side|optional|bonus|map) (?:objective|encounter|content|area|quest)s?|objectives)\b|\bwhat(?:s| is| else is)(?: there)?(?: to do)? (?:here|in this (?:area|zone))\b|\b(?:miss|missed|missing) (?:anything|something) (?:here|in this)\b/,
];

/** Is the question about the place the player is in, or the way ahead? Wording only: no area is looked at. */
export function isPlaceQuestion(question: string): boolean {
  const q = question.toLowerCase().replace(/['’]/g, "").replace(/\s+/g, " ").trim();
  return PLACE_QUESTION.some((re) => re.test(q));
}

/** A capitalised word after the first: the player is naming something ("the Grelwood", "Act 3"). */
const NAMES_SOMETHING = /(?<!^)(?<![.?!]\s)\b[A-Z][a-z]{2,}/;

/**
 * The area's name as a hint for the automatic wiki search, like an item's name, but only for a question about a place
 * and not when it names something itself (then the question's own words are the better search).
 */
export function placeHint(question: string, v: PlaceView | undefined): string[] {
  if (!v?.name || !isPlaceQuestion(question) || NAMES_SOMETHING.test(question)) return [];
  return [v.name];
}
