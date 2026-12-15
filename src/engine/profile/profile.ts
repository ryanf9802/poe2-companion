import { parseGem } from "../gem/parse";
import { parseItem } from "../item/parse";
import type { ParsedItem } from "../item/types";
import {
  PROFILE_SCHEMA_VERSION,
  SLOTS,
  type GearEntry,
  type LogEvent,
  type Profile,
  type SkillEntry,
  type SlotId,
  type StoredGear,
  type StoredSkill,
  type StoredProfile,
} from "./types";

/** Gear is "probably stale" after this many levels since it was synced... */
export const STALE_LEVELS = 5;
/** ...or this many days. */
export const STALE_DAYS = 7;
const DAY_MS = 86_400_000;

export const SLOT_LABELS: Record<SlotId, string> = {
  weapon1: "Weapon (set 1)",
  offhand1: "Off-hand (set 1)",
  weapon2: "Weapon (set 2)",
  offhand2: "Off-hand (set 2)",
  helmet: "Helmet",
  bodyArmour: "Body armour",
  gloves: "Gloves",
  boots: "Boots",
  amulet: "Amulet",
  ring1: "Ring 1",
  ring2: "Ring 2",
  belt: "Belt",
  lifeFlask: "Life flask",
  manaFlask: "Mana flask",
  charm1: "Charm 1",
  charm2: "Charm 2",
  charm3: "Charm 3",
};

const FIXED: Record<string, SlotId[]> = {
  Helmets: ["helmet"],
  "Body Armours": ["bodyArmour"],
  Gloves: ["gloves"],
  Boots: ["boots"],
  Amulets: ["amulet"],
  Rings: ["ring1", "ring2"],
  Belts: ["belt"],
  "Life Flasks": ["lifeFlask"],
  "Mana Flasks": ["manaFlask"],
  Charms: ["charm1", "charm2", "charm3"],
};
const OFFHAND = /^(Shields|Bucklers|Quivers|Foci|Focuses)$/;
const WEAPON =
  /^(One Hand|Two Hand|Bows?|Crossbows?|Quarterstaves|Staves|Staffs?|Spears?|Wands?|Sceptres?|Flails?|Claws?|Daggers?|Talismans?|Warstaves)/;
const TWO_HANDED = /^(Two Hand|Bows?|Crossbows?|Quarterstaves|Staves|Staffs?|Warstaves|Talismans?)/;

/** Which slots an item class can go in. More than one means the player picks (rings, weapon sets). Empty: not tracked. */
export function slotChoices(itemClass: string): SlotId[] {
  const fixed = FIXED[itemClass];
  if (fixed) return fixed;
  if (OFFHAND.test(itemClass)) return ["offhand1", "offhand2"];
  if (WEAPON.test(itemClass)) return ["weapon1", "weapon2"];
  return [];
}

export function isTwoHanded(itemClass: string): boolean {
  return TWO_HANDED.test(itemClass);
}

/**
 * Does a weapon of this class leave no room for this off-hand? Two-handers take both hands, except that a
 * bow is used with a quiver. With no off-hand class given, asks about off-hands in general (a quiver for bows).
 */
export function blocksOffhand(weaponClass: string, offhandClass?: string): boolean {
  if (!isTwoHanded(weaponClass)) return false;
  if (/^Bows?$/.test(weaponClass)) return offhandClass !== undefined && !/^Quivers?$/.test(offhandClass);
  return true;
}

/** A profile with no character yet: the player can describe their build and record gear before the log shows a level-up. */
export function emptyProfile(): Profile {
  return { schemaVersion: PROFILE_SCHEMA_VERSION, damageTags: [], defenceTags: [], skills: [], gear: {}, parked: {}, others: [] };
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
 * it was never seen joining or leaving the area and has levelled more than once. Nothing here ever deletes gear:
 * switching character parks the old one's gear and build, and brings back the new one's.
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
  // Gear and a build saved before any character was known belong to this one.
  if (!p.character) return { ...p, character };
  const { [character.name]: back, ...parked } = p.parked;
  const { build, ...rest } = p;
  return {
    ...rest,
    character,
    ...(back?.build ? { build: back.build } : {}),
    gear: back?.gear ?? {},
    skills: back?.skills ?? [],
    parked: { ...parked, [p.character.name]: { character: p.character, gear: p.gear, skills: p.skills, ...(build ? { build } : {}) } },
  };
}

/** The character was someone else's. The gear and build are the player's own, so they stay. */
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

/** Record that the player wears this item in this slot. A two-hander empties that weapon set's off-hand (a bow keeps its quiver). */
export function setSlot(profile: Profile, slot: SlotId, raw: string, now: number, item?: ParsedItem): Profile {
  const parsed = item ?? parseItem(raw);
  if (!slotChoices(parsed.itemClass).includes(slot)) {
    throw new Error(`${parsed.itemClass} doesn't go in ${SLOT_LABELS[slot]}.`);
  }
  const entry: GearEntry = { raw, item: parsed, syncedAt: now, syncedLevel: profile.character?.level };
  const gear = { ...profile.gear, [slot]: entry };
  if (slot === "weapon1" || slot === "weapon2") {
    const offhand = slot === "weapon1" ? "offhand1" : "offhand2";
    const current = gear[offhand];
    if (current && blocksOffhand(parsed.itemClass, current.item.itemClass)) delete gear[offhand];
  }
  return { ...profile, gear };
}

export function clearSlot(profile: Profile, slot: SlotId): Profile {
  const gear = { ...profile.gear };
  delete gear[slot];
  return { ...profile, gear };
}

/** The equipped item(s) an item would replace: one entry per candidate slot that has something in it. */
export function equippedFor(profile: Profile, itemClass: string): Array<{ slot: SlotId; entry: GearEntry }> {
  const out: Array<{ slot: SlotId; entry: GearEntry }> = [];
  for (const slot of slotChoices(itemClass)) {
    const entry = profile.gear[slot];
    if (entry) out.push({ slot, entry });
  }
  return out;
}

/** Is this slot's gear likely out of date? Gear changes between syncs, so we only say "probably". */
export function isStale(profile: Profile, entry: { syncedAt: number; syncedLevel?: number }, now: number): boolean {
  if (now - entry.syncedAt > STALE_DAYS * DAY_MS) return true;
  return entry.syncedLevel !== undefined && profile.character !== undefined && profile.character.level - entry.syncedLevel >= STALE_LEVELS;
}

export function staleSlots(profile: Profile, now: number): SlotId[] {
  return SLOTS.filter((s) => {
    const e = profile.gear[s];
    return e && isStale(profile, e, now);
  });
}

/** "just now", "5 min ago", "3 h ago", "2 d ago". */
export function formatAge(syncedAt: number, now: number): string {
  const s = Math.max(0, Math.round((now - syncedAt) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
}

/** Defence types of the equipped gear, from base properties. Explicit `defenceTags` win when set. */
export function deriveDefenceTags(profile: Profile): string[] {
  if (profile.defenceTags.length) return profile.defenceTags;
  const found = new Set<string>();
  for (const slot of SLOTS) {
    const props = profile.gear[slot]?.item.properties;
    if (!props) continue;
    for (const key of Object.keys(props)) {
      if (/^Armour$/i.test(key)) found.add("armour");
      else if (/^Evasion/i.test(key)) found.add("evasion");
      else if (/^Energy Shield$/i.test(key)) found.add("energy shield");
    }
  }
  return [...found];
}

// ---------- storage ----------

function storeGear(gear: Profile["gear"]): StoredGear {
  const out: StoredGear = {};
  for (const slot of SLOTS) {
    const e = gear[slot];
    if (e) out[slot] = { raw: e.raw, syncedAt: e.syncedAt, ...(e.syncedLevel !== undefined ? { syncedLevel: e.syncedLevel } : {}) };
  }
  return out;
}

function storeSkills(skills: SkillEntry[]): StoredSkill[] {
  return skills.map((s) => ({
    raw: s.gem.raw,
    syncedAt: s.gem.syncedAt,
    ...(s.gem.syncedLevel !== undefined ? { syncedLevel: s.gem.syncedLevel } : {}),
    supports: s.supports.map((x) => ({ name: x.name, ...(x.raw ? { raw: x.raw } : {}), syncedAt: x.syncedAt, ...(x.syncedLevel !== undefined ? { syncedLevel: x.syncedLevel } : {}) })),
  }));
}

export function serialize(profile: Profile): string {
  const parked = Object.fromEntries(Object.entries(profile.parked).map(([name, c]) => [name, { ...c, gear: storeGear(c.gear), skills: storeSkills(c.skills) }]));
  const stored: StoredProfile = { ...profile, gear: storeGear(profile.gear), skills: storeSkills(profile.skills), parked };
  return JSON.stringify(stored, null, 2);
}

/** Bring an older stored shape up to the current one. Add a case per schema bump. */
function migrate(data: Record<string, unknown>): Record<string, unknown> | undefined {
  const version = data.schemaVersion;
  if (typeof version !== "number" || version > PROFILE_SCHEMA_VERSION) return undefined;
  // v1 -> v2: `build` added and `character` became optional. Nothing to rewrite: v1 files are valid v2 files.
  // v2 -> v3: `parked`, `others`, `candidate` and `logAt` added. Before v3 the character could be anyone nearby, so it is
  // dropped and found again from the log. Gear and the build are kept.
  if (version < 3) delete data.character;
  // v3 -> v4: `skills` was a list of plain names that nothing ever filled in. It becomes the skill gems with their
  // supports, so an old list is read as empty. Everything else is kept as is, and nothing is deleted.
  data.schemaVersion = PROFILE_SCHEMA_VERSION;
  return data;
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

function readSkills(v: unknown): SkillEntry[] {
  const out: SkillEntry[] = [];
  if (!Array.isArray(v)) return out;
  for (const item of v as Array<Record<string, unknown> | null>) {
    // Anything that isn't a saved gem (the plain names of schema 3) is skipped.
    if (!item || typeof item !== "object" || typeof item.raw !== "string" || typeof item.syncedAt !== "number") continue;
    const supports: SkillEntry["supports"] = [];
    for (const x of Array.isArray(item.supports) ? (item.supports as Array<Record<string, unknown> | null>) : []) {
      if (!x || typeof x.name !== "string" || typeof x.syncedAt !== "number") continue;
      const raw = typeof x.raw === "string" ? x.raw : undefined;
      supports.push({
        name: x.name,
        ...(raw ? { raw, gem: parseGem(raw) } : {}),
        syncedAt: x.syncedAt,
        ...(typeof x.syncedLevel === "number" ? { syncedLevel: x.syncedLevel } : {}),
      });
    }
    out.push({
      gem: { raw: item.raw, gem: parseGem(item.raw), syncedAt: item.syncedAt, ...(typeof item.syncedLevel === "number" ? { syncedLevel: item.syncedLevel } : {}) },
      supports,
    });
  }
  return out;
}

function readGear(v: unknown): Profile["gear"] {
  const gear = (v ?? {}) as Record<string, { raw?: unknown; syncedAt?: unknown; syncedLevel?: unknown }>;
  const out: Profile["gear"] = {};
  for (const slot of SLOTS) {
    const g = gear[slot];
    if (!g || typeof g.raw !== "string" || typeof g.syncedAt !== "number") continue;
    try {
      out[slot] = { raw: g.raw, item: parseItem(g.raw), syncedAt: g.syncedAt, ...(typeof g.syncedLevel === "number" ? { syncedLevel: g.syncedLevel } : {}) };
    } catch {
      // A copy the parser no longer accepts is dropped rather than failing the whole profile.
    }
  }
  return out;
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
  profile.damageTags = strings(d.damageTags);
  profile.defenceTags = strings(d.defenceTags);
  profile.skills = readSkills(d.skills);
  profile.gear = readGear(d.gear);
  profile.others = strings(d.others);
  if (typeof d.logAt === "number") profile.logAt = d.logAt;
  const cand = d.candidate as Profile["candidate"];
  if (cand && typeof cand.name === "string" && typeof cand.count === "number") profile.candidate = { name: cand.name, count: cand.count };
  for (const [name, v] of Object.entries((d.parked ?? {}) as Record<string, Record<string, unknown>>)) {
    const c = readCharacter(v?.character);
    if (c) profile.parked[name] = { character: c, gear: readGear(v.gear), skills: readSkills(v.skills), ...(typeof v.build === "string" ? { build: v.build } : {}) };
  }
  return profile;
}
