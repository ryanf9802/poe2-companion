/** What the Market card shows (decision 0025). Plain JSON, saved with the answer so history reopens it. */

export interface MarketRow {
  /** The text to type in the Market's stat search, with # for the number: "+# to maximum Life". */
  text: string;
  /** The smallest value to ask for. */
  min: number;
  /** Must-have rows are the first half of the order the model chose; the rest can go first when nothing is found. */
  need: "must" | "nice";
  /** The recorded item's value for this stat (0 when it has none). Absent when nothing is recorded in the slot. */
  current?: number;
  /** Which slot `current` is from, when it isn't the only candidate ("Ring 2"). */
  currentSlot?: string;
  /** Where `min` came from: the tier rule, the player's own item (min is one step above it), or "capped": the player's item is already at the top of what their level can have. */
  basis: "tier" | "yours" | "capped" | "item";
  /** The best a character of this level can roll, for the card's "up to". */
  top: number;
  /** Tier of the lowest roll the minimum accepts, T1 being the best on the base. */
  tier: number;
  /** 0 when the stat has no tiers (a unique's roll). */
  tierCount: number;
  /** A price check (basis "item"): the item's own roll is `current`; this is the range it rolled in, when the copy showed it. */
  range?: [number, number];
  /** A price check: the lowest roll of the next tier down, for the looser search (decision 0027). */
  lowerMin?: number;
}

export interface MarketPseudo {
  /** Words to search for. The Market's exact wording for pseudo stats isn't verified, so the card says so. */
  text: string;
  min: number;
}

export interface MarketCardData {
  type: "market";
  /** "Helmet", "Ring". */
  slot: string;
  /** The item category to pick in the Market. */
  category: string;
  /** The character's level, when known. Without it the minimums come from every tier and the card says so. */
  level?: number;
  /** The highest level requirement to filter on. Absent when the level is unknown or the category has no requirement. */
  maxLevel?: number;
  /** Armour, evasion, energy shield or a mix, from the saved gear. Absent when the slot has no base type or gear isn't recorded. */
  base?: { label: string; from: string };
  /** The player's own words, passed through. The app never checks a price. */
  maxPrice?: string;
  /** Set for a price check (decision 0026): the item's name or base type, for the card's title. */
  name?: string;
  /** A price check of a unique: the name to search for. */
  searchName?: string;
  /** Plain facts about the item to show above the rows: its DPS, its defences. */
  facts?: string[];
  rows: MarketRow[];
  /** Modifiers left out on purpose (low tier, filler, tier unknown), each with the reason. */
  leftOut?: string[];
  /** Rolls with two numbers ("Adds # to # Physical Damage"): they roll, but a filter needs one minimum, so they are named here. */
  twoNumber?: string[];
  pseudo?: MarketPseudo;
  /** What to change first when nothing is found, best first. */
  loosen: string[];
  /** Short lines the card must show: what isn't known, what couldn't be matched. */
  notes: string[];
  gameVersion: string;
  /** A price check (decision 0027): whether the item is corrupted, so the trade search can match it. */
  corrupted?: boolean;
  /** A price check (decision 0027): the item's own damage per second and defences, as the trade site's filters take them. */
  metrics?: { dps?: number; pdps?: number; edps?: number; ar?: number; ev?: number; es?: number };
  /** The card sits behind a "Show filters" control because the answer above it is a price. */
  collapsed?: boolean;
}
