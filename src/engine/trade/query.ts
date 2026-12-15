import type { MarketCardData, MarketRow } from "../market/types";
import type { StatEntry } from "./client";

// Decision 0027. A price check card becomes up to three trade searches, loosest last.
// Request shape (documented by public tools, not by GGG): query.status, query.stats[{type, filters[{id, value:{min}}]}],
// query.filters.type_filters.filters.category / rarity, query.filters.misc_filters.filters.corrupted, sort.price.

/** The site's category for an item class, by the class name as the game data writes it (plural or singular). */
const CATEGORIES: Array<[RegExp, string]> = [
  [/^helmets?$/, "armour.helmet"],
  [/^body armou?rs?$/, "armour.chest"],
  [/^gloves?$/, "armour.gloves"],
  [/^boots?$/, "armour.boots"],
  [/^shields?$/, "armour.shield"],
  [/^foci$|^focus$/, "armour.focus"],
  [/^bucklers?$/, "armour.buckler"],
  [/^quivers?$/, "armour.quiver"],
  [/^rings?$/, "accessory.ring"],
  [/^amulets?$/, "accessory.amulet"],
  [/^belts?$/, "accessory.belt"],
  [/^bows?$/, "weapon.bow"],
  [/^crossbows?$/, "weapon.crossbow"],
  [/^wands?$/, "weapon.wand"],
  [/^sceptres?$/, "weapon.sceptre"],
  [/^staves$|^staff$/, "weapon.staff"],
  [/^quarterstaves$|^quarterstaff$/, "weapon.warstaff"],
  [/^spears?$/, "weapon.spear"],
  [/^flails?$/, "weapon.flail"],
  [/^daggers?$/, "weapon.dagger"],
  [/^one hand(ed)? swords?$/, "weapon.onesword"],
  [/^two hand(ed)? swords?$/, "weapon.twosword"],
  [/^one hand(ed)? maces?$/, "weapon.onemace"],
  [/^two hand(ed)? maces?$/, "weapon.twomace"],
  [/^one hand(ed)? axes?$/, "weapon.oneaxe"],
  [/^two hand(ed)? axes?$/, "weapon.twoaxe"],
  [/^talismans?$/, "weapon.talisman"],
];

export const categoryFor = (itemClass: string): string | undefined => {
  const k = itemClass.trim().toLowerCase();
  return CATEGORIES.find(([re]) => re.test(k))?.[1];
};

const norm = (text: string): string =>
  text
    .replace(/\((local|Local)\)/g, "")
    .replace(/^\+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const isLocalText = (text: string): boolean => /\(local\)/i.test(text);
/** Stats the game makes local to a weapon (damage, speed, crit, accuracy) or to armour (its own defences). */
const WEAPON_LOCAL = /physical damage|attack speed|critical|accuracy|adds # to #/i;
const ARMOUR_LOCAL = /armour|evasion|energy shield|block/i;

export class StatIndex {
  private readonly byText = new Map<string, StatEntry[]>();

  constructor(entries: StatEntry[]) {
    for (const e of entries) {
      if (e.type !== "explicit") continue;
      const k = norm(e.text);
      const list = this.byText.get(k);
      if (list) list.push(e);
      else this.byText.set(k, [e]);
    }
  }

  /** The stat id for a modifier text with #, or undefined. When the site has a local and a global form, the item's category decides. */
  idFor(text: string, category: string): string | undefined {
    const found = this.byText.get(norm(text));
    if (!found?.length) return undefined;
    if (found.length === 1) return found[0]!.id;
    const weapon = category.startsWith("weapon.");
    const armour = category.startsWith("armour.") && !/quiver/.test(category);
    const wantLocal = (weapon && WEAPON_LOCAL.test(text)) || (armour && ARMOUR_LOCAL.test(text));
    return (found.find((e) => isLocalText(e.text) === wantLocal) ?? found[0]!).id;
  }
}

export interface SearchStep {
  /** What this search is, for the log and the line under the price. */
  label: string;
  query: unknown;
  /** True for every step after the first. */
  loosened: boolean;
}

export interface PlanFailure {
  reason: string;
}

interface Filter {
  id: string;
  min: number;
}

function body(card: MarketCardData, filters: Filter[], category: string | undefined, corrupted: boolean): unknown {
  const unique = !!card.searchName;
  const typeFilters: Record<string, unknown> = {};
  if (category && !unique) typeFilters.category = { option: category };
  return {
    query: {
      status: { option: "online" },
      ...(unique ? { name: card.searchName } : {}),
      stats: [{ type: "and", filters: filters.map((f) => ({ id: f.id, value: { min: f.min } })) }],
      filters: {
        ...(Object.keys(typeFilters).length ? { type_filters: { filters: typeFilters } } : {}),
        misc_filters: { filters: { corrupted: { option: String(corrupted) } } },
      },
    },
    sort: { price: "asc" },
  };
}

/**
 * The searches for a card, in the order the card already says to loosen: the starting filters at their minimums, then the
 * last starting filter lowered to the next tier down, then dropped (only if another starting filter remains).
 * Uniques: by name with the important rolls, then by name alone. The corrupted state always matches the item's.
 */
export function planSearches(card: MarketCardData, corrupted: boolean, stats: StatIndex): SearchStep[] | PlanFailure {
  const category = categoryFor(card.category);
  const unique = !!card.searchName;
  if (!unique && !category) return { reason: `the trade site's category for ${card.category} isn't known here` };
  const musts: Array<{ row: MarketRow; id: string }> = [];
  let unmatched = 0;
  for (const row of card.rows) {
    if (row.need !== "must") continue;
    const id = stats.idFor(row.text, category ?? "");
    if (id) musts.push({ row, id });
    else unmatched++;
  }
  if (!unique && !musts.length) return { reason: unmatched ? "the trade site has no matching stat for the item's modifiers" : "no modifier stands out to compare on" };
  const make = (list: Array<{ id: string; min: number }>, label: string, loosened: boolean): SearchStep => ({ label, query: body(card, list, category, corrupted), loosened });
  const full = musts.map((m) => ({ id: m.id, min: m.row.min }));
  const steps: SearchStep[] = [make(full, unique ? "by name and its best rolls" : "all starting filters", false)];
  if (unique) {
    if (full.length) steps.push(make([], "by name alone", true));
    return steps;
  }
  const last = musts[musts.length - 1]!;
  if (last.row.lowerMin !== undefined && last.row.lowerMin < last.row.min) {
    steps.push(make(full.map((f) => (f.id === last.id ? { ...f, min: last.row.lowerMin! } : f)), `${last.row.text} lowered to the next tier`, true));
  }
  if (musts.length > 1) steps.push(make(full.slice(0, -1), `without ${last.row.text}`, true));
  return steps;
}
