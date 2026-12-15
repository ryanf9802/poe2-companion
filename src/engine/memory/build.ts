import { entryId, type Entry, type MemoryFile } from "./types";
import { MAX_TEXT, cleanText } from "./validate";
import { entriesOf } from "./store";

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
