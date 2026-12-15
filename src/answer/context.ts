import { analyzeItem, type ItemReport } from "../engine/analyze";
import type { RefLookup } from "../engine/components";
import type { GameDataIndex } from "../engine/data/gamedata";
import { parseItem } from "../engine/item/parse";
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

/** Reports for the refs a component may name. Today that is "hovered", the attached item. */
export function makeRefLookup(o: { report: ItemReport | undefined }): RefLookup {
  return (ref) => (ref === "hovered" ? o.report && { report: o.report, label: "This" } : undefined);
}

/** The character block of the prompt. */
export function characterText(profile: Profile | undefined): string | undefined {
  return profile ? profileSummary(profile) || undefined : undefined;
}
