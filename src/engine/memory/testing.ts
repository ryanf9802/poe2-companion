import { RARE_HELM, RARE_SWORD_SIMPLE, MAGIC_RING, UNIQUE_BOOTS, RARE_VEST } from "../item/fixtures";
import { GEM_BLOODIED_BLADE, GEM_SUPPORT_EFFICIENCY_II } from "../gem/fixtures";
import { remember, type Proposal, type RememberContext } from "./store";
import { emptyMemory, type MemoryFile } from "./types";

export { RARE_HELM, RARE_SWORD_SIMPLE, MAGIC_RING, UNIQUE_BOOTS, RARE_VEST, GEM_BLOODIED_BLADE, GEM_SUPPORT_EFFICIENCY_II };

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);

export const SECOND_RING = `Item Class: Rings
Rarity: Rare
Doom Loop
Prismatic Ring
--------
Requires: Level 40
--------
Item Level: 60
--------
+30% to Fire Resistance
+25 to Strength`;

export const SHIELD = `Item Class: Shields
Rarity: Rare
Glyph Guard
Blazon Crest Shield
--------
Armour: 120
--------
Requires: Level 40
--------
Item Level: 60
+12% to Chaos Resistance`;

export const QUIVER = `Item Class: Quivers
Rarity: Rare
Gale Quiver
Fire Quiver
--------
Item Level: 60
--------
+10% to Cold Resistance`;

export const BOW = `Item Class: Bows
Rarity: Rare
Gale Bow
Short Bow
--------
Physical Damage: 20-40
--------
Item Level: 60
--------
10% increased Attack Speed`;

export const ONE_HAND_SWORD = `Item Class: One Hand Swords
Rarity: Rare
Grim Edge
Broad Sword
--------
Physical Damage: 10-20
--------
Item Level: 60
--------
+5 to Strength`;

export const CHAR = { name: "Bob", className: "Duelist", level: 42 };

export function ctx(over: Partial<RememberContext> = {}): RememberContext {
  return { now: NOW, character: CHAR, playerMessages: ["I am wearing this helmet and my ring, and I want better boots"], attached: [], ...over };
}

/** A file with entries saved through the real path, so tests see what the app would. */
export function save(file: MemoryFile, proposals: Proposal[], over: Partial<RememberContext> = {}): MemoryFile {
  const raws = proposals.flatMap((p) => ("raw" in p && p.raw ? [p.raw] : []));
  const result = remember(file, proposals, ctx({ attached: raws, ...over }));
  if (result.refused.length) throw new Error(JSON.stringify(result.refused));
  return result.file;
}

export const QUOTE = "I am wearing this helmet";
export function helm(): Extract<Proposal, { section: "equipment" }> {
  return { section: "equipment", slot: "helmet", raw: RARE_HELM, source: "told", quote: QUOTE };
}

export { emptyMemory };
