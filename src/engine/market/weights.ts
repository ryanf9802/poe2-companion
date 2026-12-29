// Decision 0026. What a kind of modifier says about an item's value, by the words of its text (no game numbers here).

/**
 * Filters the first search asks for on a rare the game data has tiers for (decision 0027, amended): as much of the item's value
 * as can be searched at once. The searches after it lower the minimums and drop the weakest. Every filter has to match.
 */
export const START_FILTERS = 4;
/** The same for items read by their copied text (magic items, jewels, waystones, tablets), which have no tiers to choose by. */
export const TEXT_START_FILTERS = 2;
/** With nothing in the top half of its tiers (and no DPS or defence), how many of the best low rolls the search starts from. */
export const FALLBACK_FILTERS = 2;
/** Filters on the card at all; the rest of the modifiers are listed as left out. */
export const MAX_FILTERS = 5;

/** Slots (the trade site's category ids) priced on damage to attacks: flat damage, accuracy and what hits give back. */
const ATTACK_GEAR = /^(accessory\.(ring|amulet)|armour\.(gloves|quiver))$/;
/** Armour and jewellery: life and attributes are worth something on all of it. */
const WORN = /^(armour|accessory)\./;

/**
 * How much a kind of modifier says about what an item is worth, by the words of its text (no game numbers here).
 * The first pattern that matches (and whose slots include the item's) decides. Filler modifiers weigh nothing and are left out.
 */
const WEIGHTS: Array<{ is: RegExp; weight: number; on?: RegExp }> = [
  // Hitting at all: attack builds look for it on the slots that carry attack stats; elsewhere it is filler.
  { is: /Accuracy Rating/i, weight: 2, on: ATTACK_GEAR },
  // Sustain from hits, a minor want on attack gear.
  { is: /Leech|Life per enemy hit|Life per Hit/i, weight: 1.5, on: ATTACK_GEAR },
  // Attributes meet gear and gem requirements, so they count a little on anything worn.
  { is: /to (all Attributes|(Strength|Dexterity|Intelligence)( and (Strength|Dexterity|Intelligence))?)$|total to (Attributes|Strength|Dexterity|Intelligence)$/i, weight: 1.5, on: WORN },
  // Filler: nobody pays for these.
  { is: /Accuracy Rating|Light Radius|Attribute Requirements|to (Strength|Dexterity|Intelligence)$|Stun Threshold|Life Regeneration|Mana Regeneration|per enemy killed|Gain # (Life|Mana) per|Leech|Flask/i, weight: 0 },
  // Skill levels are the most wanted modifier there is.
  { is: /to Level of/i, weight: 5 },
  // Flat damage added to attacks is what jewellery and gloves are priced on, ahead of mana and its regeneration.
  { is: /^Adds # to # .*damage to Attacks/i, weight: 4 },
  // Mana: wanted by some, rarely what sells an item.
  { is: /maximum Mana/i, weight: 1 },
  // Damage and attack or cast speed: what weapons and damage gear are bought for.
  { is: /increased Physical Damage|Attack Speed|Cast Speed|Critical Hit Chance|Critical Damage Bonus|Elemental Damage with Attacks/i, weight: 5 },
  // Movement speed, spirit, life and skill speed: most builds want them.
  { is: /Movement Speed|Spirit|maximum Life|Skill Speed/i, weight: 4 },
  // Resistances: needed by everyone, but plentiful.
  { is: /Resistance/i, weight: 3 },
];
/** Anything not named above. */
const DEFAULT_WEIGHT = 2;

/**
 * Modifiers that still matter when they rolled in the lower half of their tiers: kept to fill the starting filters when
 * nothing better is there.
 */
export const KEPT_WHEN_LOW = /maximum Life|Accuracy Rating|Leech|Life per enemy hit|Life per Hit|to (all Attributes|(Strength|Dexterity|Intelligence)( and (Strength|Dexterity|Intelligence))?)$|total (maximum Life|to (Attributes|Strength|Dexterity|Intelligence))$/i;

/** Flat damage added to attacks, and the slots that are priced on it (the trade site's category ids). */
export const ATTACK_FLAT = /^Adds # to # (?:\w+ )?damage to Attacks$/i;
export const FLAT_CATEGORY = /^(accessory\.(ring|amulet)|armour\.(gloves|quiver))$/;

/** A "# to #" stat's minimum on the trade site applies to the average of its two numbers, so that is what is compared. */
export const average = (low: number, high: number): number => Math.round(((low + high) / 2) * 100) / 100;

export function weightOf(text: string, category = ""): number {
  return WEIGHTS.find((w) => w.is.test(text) && (!w.on || w.on.test(category)))?.weight ?? DEFAULT_WEIGHT;
}
