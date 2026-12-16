import { parseGem } from "../gem/parse";
import { parseItem } from "../item/parse";
import { isTiered, mayHaveChanged, provenanceText, tierOf, type Tier } from "./age";
import {
  BUILD_KEYS,
  CHARACTER_SECTIONS,
  EQUIPMENT_SLOTS,
  GOAL_KEYS,
  PASSIVE_KEYS,
  PREFERENCE_KEYS,
  SECTION_TITLES,
  entryId,
  entryLabel,
  type Entries,
  type Entry,
  type MemoryFile,
  type Owner,
  type Section,
} from "./types";

const ORDER: Record<Exclude<Section, "skills">, readonly string[]> = {
  preferences: PREFERENCE_KEYS,
  build: BUILD_KEYS,
  equipment: EQUIPMENT_SLOTS,
  passives: PASSIVE_KEYS,
  goals: GOAL_KEYS,
};

/** The entries of one section in the order they are shown: slots, keys and lists in their fixed order, skills by name. */
export function sectionEntries(entries: Entries, section: Section): Entry[] {
  const list = Object.values(entries).filter((e) => e.section === section);
  if (section === "skills") return list.sort((a, b) => a.key.localeCompare(b.key));
  const order = ORDER[section];
  return list.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
}

/** Which character's entries to use: the named one, or the unassigned bucket when none is known. */
export function entriesForCharacter(file: MemoryFile, name?: string): { entries: Entries; level?: number; className?: string; name?: string } {
  const character = name !== undefined ? file.characters[name] : undefined;
  if (!character) return { entries: name === undefined ? file.unassigned : {} };
  return { entries: character.entries, name: character.name, className: character.className, ...(character.level !== undefined ? { level: character.level } : {}) };
}

/** One line about what is remembered: an item as its name, base and mods, a skill with its supports. */
export function entrySummary(entry: Entry, maxLength = 160, withSupports = true): string {
  let text = entry.value;
  if (entry.section === "equipment") {
    const item = parseItem(entry.value);
    const head = [item.name, item.baseType].filter(Boolean).join(" ");
    const props = Object.entries(item.properties).map(([k, v]) => `${k}: ${v}`);
    text = [`${head} (${item.rarity} ${item.itemClass})`, ...props, ...item.mods.map((m) => m.text)].join("; ");
    if (item.corrupted) text += "; Corrupted";
  } else if (entry.section === "skills") {
    const gem = entry.copied ? parseGem(entry.value) : undefined;
    const bits = [entry.name, gem?.level !== undefined ? `level ${gem.level}` : "", gem?.quality ? `quality ${gem.quality}%` : ""].filter(Boolean);
    text = bits.join(", ") + (withSupports && entry.supports.length ? ` with ${entry.supports.join(", ")}` : "");
  }
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

export interface ViewEntry {
  /** Pass with `owner` to `forgetEntry`. Stable while the entry stays in place. */
  id: string;
  owner: Owner;
  label: string;
  /** One line. */
  summary: string;
  /** "shown 2 hours ago at level 42". */
  age: string;
  /** A skill's supports, when they were learned at a different time than the skill. */
  supports?: { age: string; tier: Tier };
  /** Equipment and skills only. "old" ones are marked, and the model never sees their value. */
  tier?: Tier;
  /** A build, passive or goal entry older than 30 days. */
  mayHaveChanged: boolean;
}

export interface ViewSection {
  section: Section;
  title: string;
  entries: ViewEntry[];
}

export interface MemoryView {
  companion: ViewSection[];
  /** The character being played (or the unassigned bucket when none is known). */
  character: { name?: string; className?: string; level?: number; sections: ViewSection[] };
  /** Everyone remembered, for choosing or forgetting one. */
  characters: Array<{ name: string; className: string; level?: number; entries: number }>;
}

function sectionsFor(entries: Entries, owner: Owner, sections: Section[], now: number, level?: number): ViewSection[] {
  const out: ViewSection[] = [];
  for (const section of sections) {
    const list = sectionEntries(entries, section);
    if (!list.length) continue;
    out.push({
      section,
      title: SECTION_TITLES[section],
      entries: list.map((e) => ({
        id: entryId(e),
        owner,
        label: entryLabel(e),
        summary: entrySummary(e),
        age: provenanceText(e, now),
        ...(isTiered(e) ? { tier: tierOf(e, now, level) } : {}),
        ...(e.section === "skills" && e.supports.length && e.supportsAt.learnedAt !== e.learnedAt
          ? { supports: { age: provenanceText(e.supportsAt, now), tier: tierOf(e.supportsAt, now, level) } }
          : {}),
        mayHaveChanged: !isTiered(e) && e.section !== "preferences" && mayHaveChanged(e, now),
      })),
    });
  }
  return out;
}

/** What a management screen shows: companion memory and one character's memory, by section, with ages. */
export function memoryView(file: MemoryFile, opts: { now: number; characterName?: string; level?: number }): MemoryView {
  const who = entriesForCharacter(file, opts.characterName);
  const owner: Owner = who.name !== undefined ? { scope: "character", name: who.name } : { scope: "unassigned" };
  const level = opts.level ?? who.level;
  return {
    companion: sectionsFor(file.companion, { scope: "companion" }, ["preferences"], opts.now),
    character: {
      ...(who.name !== undefined ? { name: who.name, className: who.className } : {}),
      ...(level !== undefined ? { level } : {}),
      sections: sectionsFor(who.entries, owner, CHARACTER_SECTIONS, opts.now, level),
    },
    characters: Object.values(file.characters).map((c) => ({ name: c.name, className: c.className, ...(c.level !== undefined ? { level: c.level } : {}), entries: Object.keys(c.entries).length })),
  };
}
