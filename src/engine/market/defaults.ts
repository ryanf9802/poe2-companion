// Stats to ask for when the model names none, in order of importance, by item category (data class).
// These are words matched against the stats that can roll on the slot, so one the slot can't roll is skipped. They hold no game numbers.

const RESISTS = ["Fire Resistance", "Cold Resistance", "Lightning Resistance"];

export const DEFAULT_STATS: Record<string, string[]> = {
  Helmet: ["maximum Life", ...RESISTS, "Rarity"],
  "Body Armour": ["maximum Life", ...RESISTS, "maximum Mana"],
  Gloves: ["maximum Life", ...RESISTS, "Attack Speed"],
  Boots: ["Movement Speed", "maximum Life", ...RESISTS],
  Ring: ["maximum Life", ...RESISTS, "Rarity"],
  Amulet: ["maximum Life", "Spirit", ...RESISTS],
  Belt: ["maximum Life", ...RESISTS, "Strength"],
  Quiver: ["increased Physical Damage", "Attack Speed", "Critical Hit Chance"],
  Focus: ["maximum Life", "Energy Shield", "Cast Speed"],
  Jewel: ["Critical Damage Bonus", "Attack Speed", "Cast Speed", "Area of Effect"],
};

const WEAPON_DEFAULT = ["increased Physical Damage", "Attack Speed", "Critical Hit Chance", "Accuracy"];
const SHIELD_DEFAULT = ["maximum Life", ...RESISTS, "Block"];

export function defaultStatsFor(dataClass: string): string[] {
  if (DEFAULT_STATS[dataClass]) return DEFAULT_STATS[dataClass]!;
  if (/Shield|Buckler|Targe/.test(dataClass)) return SHIELD_DEFAULT;
  return WEAPON_DEFAULT;
}
