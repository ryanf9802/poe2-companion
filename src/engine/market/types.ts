/** What the Market card shows (decision 0025). Plain JSON, saved with the answer so history reopens it. */

export interface MarketRow {
  /** The text to type in the Market's stat search, with # for the number: "+# to maximum Life". */
  text: string;
  /** The smallest value to ask for. */
  min: number;
  /** Must-have rows are the first half of the order the model chose; the rest can go first when nothing is found. */
  need: "must" | "nice";
  /** The baseline item's value for this stat (0 when it has none). Absent when there is no baseline. */
  current?: number;
  /** Where `min` came from: the tier rule, the baseline item (min is one step above it), or "capped": the baseline item is already at the top of what their level can have. */
  basis: "tier" | "yours" | "capped" | "item";
  /** The best a character of this level can roll, for the card's "up to". */
  top: number;
  /** Tier of the lowest roll the minimum accepts, T1 being the best on the base. */
  tier: number;
  /** 0 when the stat has no tiers (a unique's roll). */
  tierCount: number;
  /** A price check (basis "item"): the item's own roll is `current`; this is the range it rolled in, when the copy showed it. */
  range?: [number, number];
  /**
   * A "# to #" roll as the item shows it ("Adds 3 to 56"). `current`, `min`, `lowerMin` and `range` are then averages of the two
   * numbers, which is what the trade site's minimum applies to.
   */
  roll?: string;
  /** A price check: the lowest roll of the next tier down, for the looser search (decision 0027). */
  lowerMin?: number;
  /**
   * A "reduced" or "less" line, shown in the site's usual "increased" or "more" wording with the sign flipped: `min` is then the
   * bound the value must stay under (-14 for a roll of "16% reduced"), the filter is a maximum, and `lowerMin` is the looser bound.
   * `copiedText` is the line as copied, tried when the site only has that wording (then with the bounds flipped back).
   */
  negative?: boolean;
  copiedText?: string;
  /** A desecrated or fractured modifier: the trade site lists those under their own stat ids, so the row is matched there. */
  kind?: "desecrated" | "fractured";
  /** A total over several modifiers (the site's pseudo stat), not one modifier: its `current` is the item's own total. */
  pseudo?: boolean;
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
  /** Armour, evasion, energy shield or a mix, from the baseline item. Absent when there is none or the category has no base type. */
  base?: { label: string; from: string };
  /** What `current` and "one above yours" refer to ("this item"). Absent when there was nothing to compare with. */
  baseline?: string;
  /** The player's own words, passed through. The app never checks a price. */
  maxPrice?: string;
  /** Set for a price check (decision 0026): the item's name or base type, for the card's title. */
  name?: string;
  /** A price check of a unique: the name to search for. */
  searchName?: string;
  /** A unique in hand: its base type, searched with the name. */
  searchType?: string;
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
  /** A check by name with no item in hand: the answer is the spread of what listings ask (cheapest, quartiles, the top of a sample across the cheapest hundred), not one estimate. */
  spread?: boolean;
  /** A unique whose every variable roll was left out as too low to matter: it is priced with the cheapest copies (decision 0027). */
  lowRolls?: boolean;
  /** A price check of anything that isn't searched by a category and the card's own rows alone (decision 0027): how the trade site is asked. */
  trade?: TradeSpec;
}

/** What a trade search needs beyond the card's rows: the base type or name, and the plain properties that matter. */
export interface TradeSpec {
  /** The base type (or, for a gem or a stackable, its name) to put in the search's type. Also shown on the card as a Copy line. */
  type?: string;
  /** The site's own category id ("flask.life", "jewel", "map.waystone"), when it isn't found from the card's category. */
  category?: string;
  /** The rarity option to ask for; absent for gems and stackables, which have none. */
  rarity?: "normal" | "magic" | "rare" | "nonunique";
  ilvl?: number;
  quality?: number;
  runeSockets?: number;
  gemLevel?: number;
  gemSockets?: number;
  /** A waystone's tier. */
  tier?: number;
  /** A stackable priced by name: how many the player holds (the listings' prices are per stack, so each is divided by its size). */
  amount?: number;
  /** The rows' modifiers were read from the copied text, not from the game data's tiers (the data has no flasks, charms or jewels). */
  fromText?: boolean;
  /**
   * A magic item of a kind that is equipped (decision 0027, amended): the first searches are the ceiling, not the same base: its category, non-unique,
   * the same modifier minimums and the displayed defence or DPS compared as for a rare. `valuableBase` (a high item level and top tiers): the base itself may
   * carry value as a crafting base, so one more search of the same base and rarity runs as a second opinion.
   */
  ceiling?: { valuableBase: boolean };
  /** The third search drops these (normal items: item level, quality, sockets; gems: quality and sockets). */
  relax?: Array<"ilvl" | "quality" | "runeSockets" | "gemSockets" | "mods">;
}

