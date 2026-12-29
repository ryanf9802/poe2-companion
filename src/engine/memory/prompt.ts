import { isTiered, mayHaveChanged, provenanceText, ageText, tierOf } from "./age";
import { CHARACTER_SECTIONS, SECTION_TITLES, entryLabel, type Entry, type MemoryFile, type Section } from "./types";
import { entriesForCharacter, entrySummary, sectionEntries } from "./view";

export interface PromptOptions {
  now: number;
  /** The character being played. Without one, the unassigned bucket stands in. */
  characterName?: string;
  /** The current level when the log knows it; defaults to the one stored for the character. */
  level?: number;
}

/** How one remembered entry reads to the model. An old one gives away nothing but that it exists. */
export function promptLine(entry: Entry, now: number, level?: number): string {
  const label = entryLabel(entry);
  if (!isTiered(entry)) {
    const note = entry.section === "preferences" ? "" : ` (${provenanceText(entry, now)}${mayHaveChanged(entry, now) ? "; may have changed" : ""})`;
    return `- ${label}: ${entrySummary(entry, 200)}${note}`;
  }
  const tier = tierOf(entry, now, level);
  if (tier === "old") {
    // Nothing from the entry may appear here: not its name, a stat or the value. Only the place and the date.
    const place = entry.section === "skills" ? `Skill${entry.weaponSet ? ` (weapon set ${entry.weaponSet})` : ""}` : label;
    return `- ${place}: something is on file from ${ageText(entry.learnedAt, now)}, too old to use`;
  }
  const summary = entrySummary(entry, 400, false);
  const line =
    tier === "recent"
      ? `- ${label}: ${summary} (${provenanceText(entry, now)})`
      : `- ${label}: ${summary} (last seen: ${provenanceText(entry, now)}${level !== undefined ? `, now level ${level}` : ""}; check before relying on it)`;
  return entry.section === "skills" ? line + supportsPart(entry, now, level) : line;
}

/** The supports age on their own: a skill saved again without them doesn't make old ones recent. */
function supportsPart(entry: Extract<Entry, { section: "skills" }>, now: number, level?: number): string {
  if (!entry.supports.length) return "";
  const tier = tierOf(entry.supportsAt, now, level);
  if (tier === "old") return "; supports on file are too old to use";
  const names = entry.supports.join(", ");
  return tier === "recent"
    ? `; supports: ${names}`
    : `; supports last seen: ${provenanceText(entry.supportsAt, now)}${level !== undefined ? `, now level ${level}` : ""}; check before relying on them: ${names}`;
}

/**
 * The memory block for the model: companion preferences, then the current character. Empty when nothing is on file.
 * Recent equipment and skills are given in full, aging ones as "last seen" to be checked, old ones not at all.
 */
export function memoryPrompt(file: MemoryFile, opts: PromptOptions): string {
  const who = entriesForCharacter(file, opts.characterName);
  const level = opts.level ?? who.level;
  const blocks: string[] = [];
  const section = (entries: Record<string, Entry>, name: Section) => {
    const list = sectionEntries(entries, name);
    return list.length ? [`${SECTION_TITLES[name]}:`, ...list.map((e) => promptLine(e, opts.now, level))] : [];
  };
  const companion = section(file.companion, "preferences");
  if (companion.length) blocks.push(["Companion:", ...companion.slice(1)].join("\n"));
  const character = CHARACTER_SECTIONS.flatMap((s) => section(who.entries, s));
  if (character.length) {
    const head = who.name ? `${who.name}${who.className ? ` (${who.className}${level !== undefined ? `, level ${level}` : ""})` : ""}` : "not known yet";
    blocks.push([`Character: ${head}`, ...character].join("\n"));
  }
  if (!blocks.length) return "";
  return [
    "What the player has said about themselves. Anything attached to the question wins over it. Entries marked to check or too old are not to be relied on: say so, or ask the player to show the item again.",
    ...blocks,
  ].join("\n");
}
