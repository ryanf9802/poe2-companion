// Decision 0026. What a kind of modifier says about an item's value, by the words of its text (no game numbers here).

/** Filters the search starts with. Every filter has to match at once, so more of them find fewer items. */
export const START_FILTERS = 2;
/** Filters on the card at all; the rest of the modifiers are listed as left out. */
export const MAX_FILTERS = 5;

/**
 * How much a kind of modifier says about what an item is worth, by the words of its text (no game numbers here).
 * The first pattern that matches decides. Filler modifiers weigh nothing and are left out.
 */
const WEIGHTS: Array<[RegExp, number]> = [
  [/Accuracy Rating|Light Radius|Attribute Requirements|to (Strength|Dexterity|Intelligence)$|Stun Threshold|Life Regeneration|Mana Regeneration|per enemy killed|Gain # (Life|Mana) per|Leech|Flask/i, 0],
  [/to Level of all|to Level of/i, 5],
  // Flat damage added to attacks is what jewellery and gloves are priced on, ahead of mana and its regeneration.
  [/^Adds # to # .*damage to Attacks/i, 4],
  [/maximum Mana/i, 1],
  [/increased Physical Damage|Attack Speed|Cast Speed|Critical Hit Chance|Critical Damage Bonus|Elemental Damage with Attacks/i, 5],
  [/Movement Speed|Spirit|maximum Life|Skill Speed/i, 4],
  [/Resistance/i, 3],
];
const DEFAULT_WEIGHT = 2;

/** Flat damage added to attacks, and the slots that are priced on it (the trade site's category ids). */
export const ATTACK_FLAT = /^Adds # to # (?:\w+ )?damage to Attacks$/i;
export const FLAT_CATEGORY = /^(accessory\.(ring|amulet)|armour\.(gloves|quiver))$/;

/** A "# to #" stat's minimum on the trade site applies to the average of its two numbers, so that is what is compared. */
export const average = (low: number, high: number): number => Math.round(((low + high) / 2) * 100) / 100;

export function weightOf(text: string): number {
  return WEIGHTS.find(([re]) => re.test(text))?.[1] ?? DEFAULT_WEIGHT;
}
