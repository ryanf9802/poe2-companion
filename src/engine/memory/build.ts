import { BUILD_KEYS, entryId, type Entry, type MemoryFile } from "./types";
import { MAX_TEXT, cleanText } from "./validate";
import { entriesOf } from "./store";
import { tierOf } from "./age";

/** An old one-line build text as a Build "archetype" entry. It was the player's own words, so it is its own quote. */
export function buildEntryFromText(text: string, learnedAt: number, level?: number): Entry | undefined {
  const value = cleanText(text);
  if (!value || value.length > MAX_TEXT) return undefined;
  return { section: "build", key: "archetype", value, learnedAt, ...(level !== undefined ? { level } : {}), source: "told", quote: value };
}

/** Move an old build text into a character's memory (or the unassigned bucket). An archetype already there stays. */
export function importBuildText(file: MemoryFile, text: string, learnedAt: number, characterName?: string, level?: number): MemoryFile {
  const entry = buildEntryFromText(text, learnedAt, level);
  if (!entry) return file;
  const id = entryId(entry);
  if (characterName !== undefined) {
    const character = file.characters[characterName];
    if (!character || entriesOf(file, { scope: "character", name: characterName })[id]) return file;
    return { ...file, characters: { ...file.characters, [characterName]: { ...character, entries: { ...character.entries, [id]: entry } } } };
  }
  return file.unassigned[id] ? file : { ...file, unassigned: { ...file.unassigned, [id]: entry } };
}

/**
 * What the player said about their build, as one line of their own words (archetype, ascendancy, main skill, defences, play style) for
 * the character being played, or for what no character owns when none is known. For the gear review, which reads the build text for what
 * its damage is made of. Undefined when nothing is remembered.
 */
export function buildLine(file: MemoryFile, characterName?: string): string | undefined {
  const entries = entriesOf(file, characterName !== undefined ? { scope: "character", name: characterName } : { scope: "unassigned" });
  const values = BUILD_KEYS.map((k) => entries[`build:${k}`]?.value).filter((v): v is string => !!v);
  return values.length ? values.join(", ") : undefined;
}

/**
 * The names of the skills on file for the character being played (or for what no character owns), for the build advice. An entry too old to
 * use gives nothing away, as in the prompt.
 */
export function rememberedSkills(file: MemoryFile, now: number, characterName?: string, level?: number): string[] {
  const entries = entriesOf(file, characterName !== undefined ? { scope: "character", name: characterName } : { scope: "unassigned" });
  const current = level ?? (characterName !== undefined ? file.characters[characterName]?.level : undefined);
  return [...new Set(Object.values(entries).flatMap((e) => (e.section === "skills" && tierOf(e, now, current) !== "old" ? [e.name] : [])))];
}
