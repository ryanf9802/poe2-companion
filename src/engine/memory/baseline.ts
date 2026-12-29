import { provenanceText, tierOf } from "./age";
import { SLOT_LABELS, slotChoices, type EquipmentSlot, type MemoryFile } from "./types";
import { entriesForCharacter } from "./view";

export interface Baseline {
  slot: EquipmentSlot;
  label: string;
  /** The remembered item text, to parse and compare with. */
  raw: string;
  /** "shown 2 hours ago at level 42". */
  age: string;
}

/**
 * What a new item can honestly be compared with: the recent remembered item(s) for a slot, or for every slot an item
 * class fits. Aging and old entries are never a baseline.
 */
export function baselineFor(
  file: MemoryFile,
  target: { slot?: EquipmentSlot; itemClass?: string },
  opts: { now: number; characterName?: string; level?: number },
): Baseline[] {
  const who = entriesForCharacter(file, opts.characterName);
  const level = opts.level ?? who.level;
  const slots = target.slot ? [target.slot] : target.itemClass ? slotChoices(target.itemClass) : [];
  const out: Baseline[] = [];
  for (const slot of slots) {
    const entry = who.entries[`equipment:${slot}`];
    if (entry && tierOf(entry, opts.now, level) === "recent") {
      out.push({ slot, label: SLOT_LABELS[slot], raw: entry.value, age: provenanceText(entry, opts.now) });
    }
  }
  return out;
}
