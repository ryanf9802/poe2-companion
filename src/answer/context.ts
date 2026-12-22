import { analyzeItem, type ItemReport } from "../engine/analyze";
import type { RefLookup } from "../engine/components";
import type { GameDataIndex } from "../engine/data/gamedata";
import { parseItem } from "../engine/item/parse";
import type { ParsedGem } from "../engine/gem/types";
import { memoryPrompt, type MemoryFile } from "../engine/memory";
import { memoryRefs } from "./memoryTools";
import { profileSummary, type Profile } from "../engine/profile";
import { summarizeReport } from "../engine/summary";

// What the app and the eval runner both tell the model about an item and the player's character.

/** The item's name and base type: weaker wiki search hints beside the question itself. Empty when the text isn't an item. */
export function itemTerms(itemText: string | undefined): string[] {
  if (!itemText) return [];
  try {
    const item = parseItem(itemText);
    return [item.name, item.baseType].filter((t): t is string => !!t);
  } catch {
    return [];
  }
}

export function analyzeText(itemText: string, index: GameDataIndex): ItemReport {
  return analyzeItem(parseItem(itemText), index);
}

export const factsOf = (report: ItemReport): string => summarizeReport(report);

/** An item of the conversation as components and tools see it: its ref, name and, for anything but a gem, the engine's analysis. */
export interface RefItem {
  ref: string;
  name: string;
  report?: ItemReport;
  /** A gem has no report, but a price check can still be made of it. */
  gem?: { gem: ParsedGem; gameVersion: string };
  /** When it was copied (epoch ms). */
  at?: number;
}

/**
 * Reports for the refs a component may name: the conversation's items by ref (item1, item2...), and "hovered" while there is just one.
 * An item that is a gem, or can't be analysed, has no component.
 */
export function makeRefLookup(items: readonly RefItem[]): RefLookup {
  // "hovered" is the conversation's one item; remembered items (memory:helmet) don't count.
  const own = items.filter((i) => !i.ref.startsWith("memory:"));
  const alias = own.length === 1 ? own[0] : undefined;
  return (ref) => {
    const found = ref === "hovered" ? alias : items.find((i) => i.ref === ref);
    if (!found?.report) return undefined;
    // Items that share a name are told apart in words the player can match to their question: "Doom Saw (first)", "Doom Saw (second)".
    const same = items.filter((i) => i.name.toLowerCase() === found.name.toLowerCase());
    const ordinals = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
    return { report: found.report, label: same.length > 1 ? `${found.name} (${ordinals[same.indexOf(found)] ?? same.indexOf(found) + 1})` : found.name };
  };
}

/** The character the log shows, as one line. */
export function characterText(profile: Profile | undefined): string | undefined {
  return profile ? profileSummary(profile) || undefined : undefined;
}

/**
 * The character block of the prompt (decision 0030): what the player said about themselves, with its ages (memoryPrompt), after the character the
 * log shows when memory doesn't name one yet. Aging values come with their dates, old ones without their value.
 */
export function memoryText(file: MemoryFile, profile: Profile | undefined, now: number, who?: { name: string; level?: number }): string | undefined {
  const prompt = memoryPrompt(file, { now, ...(who ? { characterName: who.name } : {}), ...(who?.level !== undefined ? { level: who.level } : {}) });
  const line = prompt.includes("\nCharacter: ") || prompt.startsWith("Character: ") ? "" : characterText(profile) ?? "";
  const refs = memoryRefs(file, { now, ...(who ? { characterName: who.name } : {}), ...(who?.level !== undefined ? { level: who.level } : {}) });
  const compare = refs.length ? `Recent items from memory can stand in [[item:REF]] and [[compare:REF_A,REF_B]] by these refs (never write the ref in text): ${refs.map((r) => `${r.ref} (${r.label})`).join(", ")}.` : "";
  return [line, prompt, compare].filter(Boolean).join("\n") || undefined;
}

/** The item a tool call is about, and what the result tells the model about the choice. */
export interface PickedItem extends RefItem {
  /** How the Market card names it as the baseline: "this item" when the conversation has one item, else its name. */
  label: string;
  /** Set when there is more than one item in play: which one was used and why. */
  note?: string;
}

/**
 * The item for a tool call. A given ref names it ("hovered" while there is just one item); without one it is `fallback`, the item added last
 * in the latest question that had items. When the conversation holds several items the result names the one used and the others of that question.
 */
export function pickItem(items: readonly RefItem[], latest: readonly string[], fallback: string | undefined, requested?: string): PickedItem | { error: string } | undefined {
  if (!items.length) return requested ? { error: `The player hasn't added any item, so there is no ${requested}.` } : undefined;
  const many = items.length > 1;
  const label = (i: RefItem): string => (many ? i.name : "this item");
  if (requested) {
    const found = requested === "hovered" && !many ? items[0] : items.find((i) => i.ref === requested);
    if (!found) return { error: `There is no item ${requested}. The items are: ${items.map((i) => `${i.ref} (${i.name})`).join(", ")}.` };
    return { ...found, label: label(found), ...(many ? { note: `Item used: ${found.ref} "${found.name}".` } : {}) };
  }
  const found = items.find((i) => i.ref === fallback) ?? items.at(-1)!;
  const others = latest.filter((r) => r !== found.ref).map((r) => items.find((i) => i.ref === r)).filter((i): i is RefItem => !!i);
  const note = many
    ? `Item used: ${found.ref} "${found.name}", the item added last${others.length ? `. The question also holds ${others.map((i) => `${i.ref} "${i.name}"`).join(", ")}: if the player meant one of those, call again with item set to its ref` : ""}.`
    : undefined;
  return { ...found, label: label(found), ...(note ? { note } : {}) };
}
