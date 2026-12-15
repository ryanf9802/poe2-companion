import { PROFILE_SCHEMA_VERSION, type LogEvent, type Profile } from "./types";

/** A profile with no character yet: the player can describe their build before the log shows a level-up. */
export function emptyProfile(): Profile {
  return { schemaVersion: PROFILE_SCHEMA_VERSION, parked: {}, others: [] };
}

/** Longest build description we keep. It is one line sent with every question. */
export const MAX_BUILD_LENGTH = 200;

/** Set the one-line build description. Whitespace is collapsed; empty clears it. */
export function setBuild(profile: Profile | undefined, text: string): Profile {
  const build = text.replace(/\s+/g, " ").trim().slice(0, MAX_BUILD_LENGTH).trim();
  const { build: _old, ...rest } = profile ?? emptyProfile();
  void _old;
  return build ? { ...rest, build } : rest;
}

export function createProfile(name: string, className: string, level: number, levelAt?: number): Profile {
  return {
    ...emptyProfile(),
    character: { name, className, level, ...(levelAt !== undefined ? { levelAt } : {}) },
  };
}

/** Level-ups needed before an unknown name counts as the player's character. Strangers in town show up once. */
const LEVELS_TO_ADOPT = 2;
/** To replace a character we already have, a name above this level needs more: the player's new characters start low. */
const NEW_CHARACTER_LEVEL = 10;
const LEVELS_TO_REPLACE = 5;
const MAX_OTHERS = 300;

/**
 * Apply new log lines. The log prints level-ups for everyone nearby, so a name is only taken as the player's when
 * it was never seen joining or leaving the area and has levelled more than once. Switching character parks the old
 * one's build and brings back the new one's.
 */
export function applyLogEvents(profile: Profile | undefined, events: LogEvent[]): Profile | undefined {
  if (!events.length) return profile;
  let p = profile ?? emptyProfile();
  const others = new Set(p.others);
  for (const e of events) if (e.type === "presence") others.add(e.name);
  if (others.size !== p.others.length) p = { ...p, others: [...others].slice(-MAX_OTHERS) };
  if (p.character && others.has(p.character.name)) p = forgetCharacter(p);

  // Find who the player ends up as before changing anything: one batch can span several characters.
  let who = p.character?.name;
  let candidate = p.candidate;
  let logAt = p.logAt;
  const latest = new Map<string, NonNullable<Profile["character"]>>();
  for (const e of events) {
    if (e.type !== "level" || others.has(e.name)) continue;
    if (e.at !== undefined && p.logAt !== undefined && e.at <= p.logAt) continue;
    if (e.at !== undefined) logAt = Math.max(logAt ?? 0, e.at);
    latest.set(e.name, { name: e.name, className: e.className, level: e.level, ...(e.at !== undefined ? { levelAt: e.at } : {}) });
    if (e.name === who) {
      candidate = undefined;
      continue;
    }
    // A character the player has used before is taken back at once.
    const needed = p.parked[e.name] ? 1 : who && e.level > NEW_CHARACTER_LEVEL ? LEVELS_TO_REPLACE : LEVELS_TO_ADOPT;
    const count = candidate?.name === e.name ? candidate.count + 1 : 1;
    candidate = { name: e.name, count };
    if (count >= needed) {
      who = e.name;
      candidate = undefined;
    }
  }
  if (!latest.size) return p;

  const { candidate: _old, ...rest } = p;
  void _old;
  p = { ...rest, ...(candidate ? { candidate } : {}), ...(logAt !== undefined ? { logAt } : {}) };
  const seen = who ? latest.get(who) : undefined;
  if (!seen) return p;
  if (p.character?.name === seen.name) {
    return { ...p, character: { ...p.character, ...seen, level: Math.max(p.character.level, seen.level) } };
  }
  return switchTo(p, seen);
}

function switchTo(p: Profile, character: NonNullable<Profile["character"]>): Profile {
  // A build written before any character was known belongs to this one.
  if (!p.character) return { ...p, character };
  const { [character.name]: back, ...parked } = p.parked;
  const { build, ...rest } = p;
  return {
    ...rest,
    character,
    ...(back?.build ? { build: back.build } : {}),
    parked: { ...parked, [p.character.name]: { character: p.character, ...(build ? { build } : {}) } },
  };
}

/** The character was someone else's. The build is the player's own, so it stays. */
function forgetCharacter(p: Profile): Profile {
  const { character: _gone, ...rest } = p;
  void _gone;
  return rest;
}

/** The player says the detected character isn't theirs. The log then has to be read again to find the right one. */
export function notMyCharacter(p: Profile): Profile {
  if (!p.character) return p;
  const { logAt: _at, candidate: _c, ...rest } = forgetCharacter({ ...p, others: [...new Set([...p.others, p.character.name])] });
  void _at;
  void _c;
  return rest;
}

// ---------- storage ----------

export function serialize(profile: Profile): string {
  return JSON.stringify(profile, null, 2);
}

/** Bring an older stored shape up to the current one. Add a case per schema bump. */
function migrate(data: Record<string, unknown>): Record<string, unknown> | undefined {
  const version = data.schemaVersion;
  if (typeof version !== "number" || version > PROFILE_SCHEMA_VERSION) return undefined;
  // v1 -> v2: `build` added and `character` became optional. Nothing to rewrite: v1 files are valid v2 files.
  // v2 -> v3: `parked`, `others`, `candidate` and `logAt` added. Before v3 the character could be anyone nearby, so it is
  // dropped and found again from the log.
  if (version < 3) delete data.character;
  // v3 -> v4: `skills` became the skill gems with their supports.
  // v4 -> v5: gear and skills are gone (decision 0009), so they are dropped, parked ones too. Everything else is kept. The
  // app keeps one copy of the old file first (profile.v4.json), so nothing is lost for good.
  delete data.gear;
  delete data.skills;
  delete data.damageTags;
  delete data.defenceTags;
  data.schemaVersion = PROFILE_SCHEMA_VERSION;
  return data;
}

/** The version number a stored file was written with, or undefined when it isn't a profile. */
export function storedVersion(text: string): number | undefined {
  try {
    const v = (JSON.parse(text) as { schemaVersion?: unknown } | null)?.schemaVersion;
    return typeof v === "number" ? v : undefined;
  } catch {
    return undefined;
  }
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

function readCharacter(v: unknown): Profile["character"] {
  const c = v as Partial<NonNullable<Profile["character"]>> | undefined | null;
  if (!c || typeof c.name !== "string" || typeof c.className !== "string" || typeof c.level !== "number") return undefined;
  return {
    name: c.name,
    className: c.className,
    level: c.level,
    ...(typeof c.levelAt === "number" ? { levelAt: c.levelAt } : {}),
    ...(typeof c.ascendancy === "string" ? { ascendancy: c.ascendancy } : {}),
  };
}

/** Read a stored profile. Returns undefined for anything unusable (corrupt, or written by a newer app). */
export function deserialize(text: string): Profile | undefined {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!data || typeof data !== "object") return undefined;
  const d = migrate(data as Record<string, unknown>);
  if (!d) return undefined;
  const character = readCharacter(d.character);
  let profile: Profile = { ...emptyProfile(), ...(character ? { character } : {}) };
  if (typeof d.build === "string") profile = setBuild(profile, d.build);
  profile.others = strings(d.others);
  if (typeof d.logAt === "number") profile.logAt = d.logAt;
  const cand = d.candidate as Profile["candidate"];
  if (cand && typeof cand.name === "string" && typeof cand.count === "number") profile.candidate = { name: cand.name, count: cand.count };
  for (const [name, v] of Object.entries((d.parked ?? {}) as Record<string, Record<string, unknown>>)) {
    const c = readCharacter(v?.character);
    if (c) profile.parked[name] = { character: c, ...(typeof v.build === "string" ? { build: v.build } : {}) };
  }
  return profile;
}
