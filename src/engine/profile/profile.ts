import { parseItem } from "../item/parse";
import type { ParsedItem } from "../item/types";
import {
  PROFILE_SCHEMA_VERSION,
  SLOTS,
  type GearEntry,
  type LogEvent,
  type Profile,
  type SlotId,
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
};

const FIXED: Record<string, SlotId[]> = {
  Helmets: ["helmet"],
  "Body Armours": ["bodyArmour"],
  Gloves: ["gloves"],
  Boots: ["boots"],
  Amulets: ["amulet"],
  Rings: ["ring1", "ring2"],
  Belts: ["belt"],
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
  return { schemaVersion: PROFILE_SCHEMA_VERSION, damageTags: [], defenceTags: [], skills: [], gear: {} };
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
    schemaVersion: PROFILE_SCHEMA_VERSION,
    character: { name, className, level, ...(levelAt !== undefined ? { levelAt } : {}) },
    damageTags: [],
    defenceTags: [],
    skills: [],
    gear: {},
  };
}

/**
 * Apply a log event. A level line for a different character starts a fresh profile (gear belongs to one
 * character). Levels never go down for the same character.
 */
export function applyLogEvent(profile: Profile | undefined, event: LogEvent): Profile {
  if (!profile?.character) {
    // Gear and the build recorded before any character was known belong to this one.
    return { ...(profile ?? emptyProfile()), character: createProfile(event.name, event.className, event.level, event.at).character };
  }
  if (profile.character.name !== event.name) {
    // Gear belongs to one character. The build line is the player's own words, so it carries over.
    const fresh = createProfile(event.name, event.className, event.level, event.at);
    return profile.build ? { ...fresh, build: profile.build } : fresh;
  }
  return {
    ...profile,
    character: {
      ...profile.character,
      className: event.className,
      level: Math.max(profile.character.level, event.level),
      ...(event.at !== undefined ? { levelAt: event.at } : {}),
    },
  };
}

export function applyLogEvents(profile: Profile | undefined, events: LogEvent[]): Profile | undefined {
  let p = profile;
  for (const e of events) p = applyLogEvent(p, e);
  return p;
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
export function isStale(profile: Profile, entry: GearEntry, now: number): boolean {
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

export function serialize(profile: Profile): string {
  const gear: StoredProfile["gear"] = {};
  for (const slot of SLOTS) {
    const e = profile.gear[slot];
    if (e) gear[slot] = { raw: e.raw, syncedAt: e.syncedAt, ...(e.syncedLevel !== undefined ? { syncedLevel: e.syncedLevel } : {}) };
  }
  const stored: StoredProfile = { ...profile, gear };
  return JSON.stringify(stored, null, 2);
}

/** Bring an older stored shape up to the current one. Add a case per schema bump. */
function migrate(data: Record<string, unknown>): Record<string, unknown> | undefined {
  const version = data.schemaVersion;
  if (typeof version !== "number" || version > PROFILE_SCHEMA_VERSION) return undefined;
  // v1 -> v2: `build` added and `character` became optional. Nothing to rewrite: v1 files are valid v2 files.
  if (version < 2) data.schemaVersion = 2;
  return data;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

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
  const c = d.character as Profile["character"] | undefined;
  let profile = emptyProfile();
  if (c !== undefined && c !== null) {
    if (typeof c.name !== "string" || typeof c.className !== "string" || typeof c.level !== "number") return undefined;
    profile = { ...profile, character: createProfile(c.name, c.className, c.level, c.levelAt).character };
    if (typeof c.ascendancy === "string") profile.character!.ascendancy = c.ascendancy;
  }
  if (typeof d.build === "string") profile = setBuild(profile, d.build);
  profile.damageTags = strings(d.damageTags);
  profile.defenceTags = strings(d.defenceTags);
  profile.skills = strings(d.skills);
  const gear = (d.gear ?? {}) as Record<string, { raw?: unknown; syncedAt?: unknown; syncedLevel?: unknown }>;
  for (const slot of SLOTS) {
    const g = gear[slot];
    if (!g || typeof g.raw !== "string" || typeof g.syncedAt !== "number") continue;
    try {
      profile.gear[slot] = {
        raw: g.raw,
        item: parseItem(g.raw),
        syncedAt: g.syncedAt,
        ...(typeof g.syncedLevel === "number" ? { syncedLevel: g.syncedLevel } : {}),
      };
    } catch {
      // A copy the parser no longer accepts is dropped rather than failing the whole profile.
    }
  }
  return profile;
}
