import { parseGem } from "../gem/parse";
import { looksLikeItem, parseItem } from "../item/parse";
import {
  BUILD_KEYS,
  CHARACTER_SECTIONS,
  EQUIPMENT_SLOTS,
  GOAL_KEYS,
  MEMORY_VERSION,
  PASSIVE_KEYS,
  PREFERENCE_KEYS,
  emptyMemory,
  entryId,
  slotChoices,
  type Entries,
  type Entry,
  type EquipmentSlot,
  type MemoryFile,
  type Section,
  type Source,
} from "./types";
import { MAX_NAME, MAX_QUOTE, MAX_RAW, MAX_SUPPORTS, MAX_TEXT, cleanRaw, cleanText } from "./validate";
import { skillKey } from "./store";

export type LoadResult =
  | { ok: true; file: MemoryFile; /** Entries that were malformed and left out. */ dropped: number }
  /** "newer": written by a later version, so it must be left alone, not wiped. "unreadable": not a memory file. */
  | { ok: false; reason: "newer" | "unreadable"; version?: number };

export function serializeMemory(file: MemoryFile): string {
  return JSON.stringify(file, null, 2);
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** One stored entry, or undefined when anything about it is wrong. Everything is re-checked: the file may be edited by hand. */
export function normalizeEntry(value: unknown, allowed: readonly Section[]): Entry | undefined {
  if (!isRecord(value)) return undefined;
  const { section, key } = value;
  if (typeof section !== "string" || !(allowed as readonly string[]).includes(section) || typeof key !== "string") return undefined;
  if (typeof value.learnedAt !== "number" || !Number.isFinite(value.learnedAt) || typeof value.value !== "string") return undefined;
  if (value.source !== "shown" && value.source !== "told") return undefined;
  const base = {
    learnedAt: value.learnedAt,
    source: value.source as Source,
    ...(typeof value.level === "number" && Number.isInteger(value.level) && value.level >= 0 ? { level: value.level } : {}),
    ...(typeof value.quote === "string" && cleanText(value.quote) && cleanText(value.quote).length <= MAX_QUOTE ? { quote: cleanText(value.quote) } : {}),
  };
  const text = cleanText(value.value);
  const keyIn = (keys: readonly string[]) => keys.includes(key);
  switch (section) {
    case "equipment": {
      const raw = cleanRaw(value.value);
      if (!keyIn(EQUIPMENT_SLOTS) || raw.length > MAX_RAW || !looksLikeItem(raw)) return undefined;
      if (!slotChoices(parseItem(raw).itemClass).includes(key as EquipmentSlot)) return undefined;
      return { ...base, value: raw, section, key: key as EquipmentSlot };
    }
    case "skills": {
      const name = typeof value.name === "string" ? cleanText(value.name) : "";
      const weaponSet = value.weaponSet === 1 || value.weaponSet === 2 ? value.weaponSet : undefined;
      if (!name || name.length > MAX_NAME || key !== skillKey(name, weaponSet) || !Array.isArray(value.supports)) return undefined;
      const supports = value.supports.filter((s): s is string => typeof s === "string").map(cleanText).filter(Boolean);
      if (supports.length > MAX_SUPPORTS || supports.some((s) => s.length > MAX_NAME)) return undefined;
      const at = value.supportsAt;
      if (!isRecord(at) || typeof at.learnedAt !== "number" || !Number.isFinite(at.learnedAt) || (at.source !== "shown" && at.source !== "told")) return undefined;
      const supportsAt = {
        learnedAt: at.learnedAt,
        ...(typeof at.level === "number" && Number.isInteger(at.level) && at.level >= 0 ? { level: at.level } : {}),
        source: at.source as Source,
      };
      const copied = value.copied === true;
      const raw = copied ? cleanRaw(value.value) : text;
      if (copied ? raw.length > MAX_RAW || parseGem(raw).kind !== "skill" : !raw || raw.length > MAX_TEXT) return undefined;
      return { ...base, value: raw, section, key, name, ...(weaponSet ? { weaponSet } : {}), supports, supportsAt, copied };
    }
    case "preferences":
    case "build":
    case "passives":
    case "goals": {
      const keys = section === "preferences" ? PREFERENCE_KEYS : section === "build" ? BUILD_KEYS : section === "passives" ? PASSIVE_KEYS : GOAL_KEYS;
      if (!keyIn(keys) || !text || text.length > MAX_TEXT) return undefined;
      return { ...base, value: text, section, key } as Entry;
    }
    default:
      return undefined;
  }
}

function normalizeEntries(value: unknown, allowed: readonly Section[]): { entries: Entries; dropped: number } {
  const entries: Entries = {};
  let dropped = 0;
  if (value === undefined) return { entries, dropped };
  if (!isRecord(value)) return { entries, dropped: 1 };
  for (const stored of Object.values(value)) {
    const entry = normalizeEntry(stored, allowed);
    if (entry) entries[entryId(entry)] = entry;
    else dropped += 1;
  }
  return { entries, dropped };
}

/** Check a parsed file. Malformed entries are dropped one by one; a file from a later version is refused whole. */
export function normalizeMemory(value: unknown): LoadResult {
  if (!isRecord(value) || typeof value.version !== "number") return { ok: false, reason: "unreadable" };
  if (value.version > MEMORY_VERSION) return { ok: false, reason: "newer", version: value.version };
  if (value.version !== MEMORY_VERSION) return { ok: false, reason: "unreadable", version: value.version };
  const file = emptyMemory();
  let dropped = 0;
  const companion = normalizeEntries(value.companion, ["preferences"]);
  file.companion = companion.entries;
  dropped += companion.dropped;
  const unassigned = normalizeEntries(value.unassigned, CHARACTER_SECTIONS);
  file.unassigned = unassigned.entries;
  dropped += unassigned.dropped;
  if (isRecord(value.characters)) {
    for (const [name, stored] of Object.entries(value.characters)) {
      if (!isRecord(stored) || !name) {
        dropped += 1;
        continue;
      }
      const entries = normalizeEntries(stored.entries, CHARACTER_SECTIONS);
      dropped += entries.dropped;
      const level = typeof stored.level === "number" && Number.isInteger(stored.level) && stored.level >= 0 ? stored.level : undefined;
      file.characters[name] = {
        name,
        className: typeof stored.className === "string" ? cleanText(stored.className).slice(0, MAX_NAME) : "",
        ...(level !== undefined ? { level } : {}),
        entries: entries.entries,
      };
    }
  }
  return { ok: true, file, dropped };
}

/** Load from the stored text. Text that isn't JSON is "unreadable": keep the file, don't replace it. */
export function parseMemory(text: string): LoadResult {
  try {
    return normalizeMemory(JSON.parse(text));
  } catch {
    return { ok: false, reason: "unreadable" };
  }
}
