import { analyzeItem, type ItemReport } from "../engine/analyze";
import { compareFacts, compareItems, type RefLookup } from "../engine/components";
import type { GameDataIndex } from "../engine/data/gamedata";
import { parseItem } from "../engine/item/parse";
import { equippedFor, profileSummary, SLOT_LABELS, SLOTS, type GearEntry, type Profile, type SlotId } from "../engine/profile";
import { summarizeReport } from "../engine/summary";

// What the app and the eval runner both tell the model about an item and the player's saved gear.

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

/** Gear the item in the box could replace, not counting the same item. */
export function wornComparisons(profile: Profile | undefined, report: ItemReport | undefined, itemText: string | undefined): Array<{ slot: SlotId; entry: GearEntry }> {
  if (!profile || !report || !itemText) return [];
  return equippedFor(profile, report.item.itemClass).filter((e) => e.entry.raw !== itemText);
}

/** The engine's comparison text for the model, so its verdict matches the component the player sees. */
export function comparisonFacts(profile: Profile | undefined, report: ItemReport | undefined, itemText: string | undefined, index: GameDataIndex | undefined): string | undefined {
  if (!report || !index) return undefined;
  const parts = wornComparisons(profile, report, itemText)
    .slice(0, 2)
    .map(({ slot, entry }) => compareFacts(compareItems(report, analyzeItem(entry.item, index), { a: "This", b: "Worn", slot: SLOT_LABELS[slot] })));
  return parts.length ? parts.join("\n\n") : undefined;
}

/** Reports for the refs a component may name: "hovered" or a gear slot id. */
export function makeRefLookup(o: { report: ItemReport | undefined; profile: Profile | undefined; index: GameDataIndex | undefined }): RefLookup {
  return (ref) => {
    if (ref === "hovered") return o.report && { report: o.report, label: "This" };
    const slot = SLOTS.find((s) => s === ref);
    const entry = slot && o.profile?.gear[slot];
    return entry && o.index && slot ? { report: analyzeItem(entry.item, o.index), label: SLOT_LABELS[slot] } : undefined;
  };
}

/** Slot ids that hold recorded gear: the refs a component may use besides "hovered". */
export function gearSlotIds(profile: Profile | undefined): SlotId[] {
  return SLOTS.filter((s) => profile?.gear[s]);
}

/** The character block of the prompt. */
export function characterText(profile: Profile | undefined): string | undefined {
  return profile ? profileSummary(profile) || undefined : undefined;
}
