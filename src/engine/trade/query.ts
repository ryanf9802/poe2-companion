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
  /** What this search is, for the log and the hand-run check. */
  label: string;
  query: unknown;
  /** The item's stats were relaxed (a lower DPS or defence minimum, a lowered or dropped modifier): results can include worse items. */
  loosened: boolean;
  /** Corrupted items only: this search ignores corruption. */
  ignoredCorruption: boolean;
  /** Instant buyout only ("securable") or also in-person listings ("available"). */
  status: Status;
}

export type Status = "securable" | "available";

export interface PlanFailure {
  reason: string;
}

interface Filter {
  id: string;
  min: number;
}

/** Share of the item's own DPS the first search asks for, and the looser one. Defences: see DEFENCE_SHARE. */
export const DPS_SHARE = [0.9, 0.8];
export const DEFENCE_SHARE = [0.8, 0.7];
/** One kind of damage counts alone when it is at least this share of the item's DPS. */
export const DOMINANT = 0.8;
/** A defence counts when it is at least this share of the item's best defence. */
const DEFENCE_COUNTS = 0.5;
/** What DPS already captures: modifiers on damage and speed are not searched on top of it. */
const CAPTURED_BY_DPS = /physical damage|attack speed|cast speed|elemental damage|fire damage|cold damage|lightning damage|adds # to #/i;

type Equipment = Record<string, { min: number }>;

/** The equipment filters for one level of looseness (0 = first search). Undefined when the item has no DPS or defence to compare. */
function equipmentFor(card: MarketCardData, category: string | undefined, level: number): { filters: Equipment; label: string } | undefined {
  const m = card.metrics;
  if (!m || !category) return undefined;
  if (category.startsWith("weapon.") && m.dps) {
    const share = DPS_SHARE[Math.min(level, DPS_SHARE.length - 1)]!;
    const key = (m.pdps ?? 0) >= m.dps * DOMINANT ? "pdps" : (m.edps ?? 0) >= m.dps * DOMINANT ? "edps" : "dps";
    const own = key === "pdps" ? m.pdps! : key === "edps" ? m.edps! : m.dps;
    return { filters: { [key]: { min: Math.floor(own * share) } }, label: `${key} at least ${Math.round(share * 100)}% of its own` };
  }
  if (category.startsWith("armour.") && !/quiver/.test(category)) {
    const share = DEFENCE_SHARE[Math.min(level, DEFENCE_SHARE.length - 1)]!;
    const own: Array<[string, number | undefined]> = [["ar", m.ar], ["ev", m.ev], ["es", m.es]];
    const best = Math.max(...own.map(([, v]) => v ?? 0));
    if (!best) return undefined;
    const filters: Equipment = {};
    for (const [k, v] of own) if (v && v >= best * DEFENCE_COUNTS) filters[k] = { min: Math.floor(v * share) };
    return { filters, label: `its main defence at least ${Math.round(share * 100)}% of its own` };
  }
  return undefined;
}

interface Variant {
  status: Status;
  filters: Filter[];
  equipment?: Equipment;
  ignoreCorruption: boolean;
}

function body(card: MarketCardData, v: Variant, category: string | undefined, corrupted: boolean): unknown {
  const unique = !!card.searchName;
  const typeFilters: Record<string, unknown> = {};
  if (category && !unique) typeFilters.category = { option: category };
  // A rare is compared with other non-unique items of its category.
  if (!unique) typeFilters.rarity = { option: "nonunique" };
  const misc: Record<string, unknown> = v.ignoreCorruption ? {} : { corrupted: { option: String(corrupted) } };
  return {
    query: {
      status: { option: v.status },
      ...(unique ? { name: card.searchName } : {}),
      stats: [{ type: "and", filters: v.filters.map((f) => ({ id: f.id, value: { min: f.min } })) }],
      filters: {
        ...(Object.keys(typeFilters).length ? { type_filters: { filters: typeFilters } } : {}),
        ...(v.equipment ? { equipment_filters: { filters: v.equipment } } : {}),
        ...(Object.keys(misc).length ? { misc_filters: { filters: misc } } : {}),
        // One seller can't fill the sample.
        trade_filters: { filters: { collapse: { option: "true" } } },
      },
    },
    sort: { price: "asc" },
  };
}

/**
 * The searches for a card, at most three, each asking for items at least as good as this one:
 * 1. instant buyout only ("securable"), the item's own stats;
 * 2. instant buyout or in person ("available"), the same stats, when there are too few;
 * 3. "available" with the stats relaxed: weapons ask for 80% of the DPS instead of 90%, armour 70% of the defence instead of 80%
 *    (a minimum is lowered, never dropped); other items lower the last starting filter, or drop it if another remains.
 *    For a corrupted item this last search also ignores corruption.
 * A weapon is compared on DPS and only the modifiers DPS doesn't capture; armour on its main defence plus the card's filters.
 * Uniques: by name with the important rolls, then by name alone.
 */
export function planSearches(card: MarketCardData, corrupted: boolean, stats: StatIndex): SearchStep[] | PlanFailure {
  const category = categoryFor(card.category);
  const unique = !!card.searchName;
  if (!unique && !category) return { reason: `the trade site's category for ${card.category} isn't known here` };
  const hasEquipment = !unique && !!equipmentFor(card, category, 0);
  const musts: Array<{ row: MarketRow; id: string }> = [];
  let unmatched = 0;
  for (const row of card.rows) {
    if (row.need !== "must") continue;
    if (hasEquipment && category!.startsWith("weapon.") && CAPTURED_BY_DPS.test(row.text)) continue;
    const id = stats.idFor(row.text, category ?? "");
    if (id) musts.push({ row, id });
    else unmatched++;
  }
  if (!unique && !hasEquipment && !musts.length) return { reason: unmatched ? "the trade site has no matching stat for the item's modifiers" : "no modifier stands out to compare on" };

  const full: Filter[] = musts.map((m) => ({ id: m.id, min: m.row.min }));
  // The looser stats: for items with DPS or defence the minimum drops; others lower the last filter or drop it.
  let looserFilters = full;
  const looserEquipment = hasEquipment ? equipmentFor(card, category, 1) : undefined;
  let looserLabel = looserEquipment?.label ?? "";
  if (unique) {
    looserFilters = [];
    looserLabel = "by name alone";
  } else if (!hasEquipment && musts.length) {
    const last = musts[musts.length - 1]!;
    if (last.row.lowerMin !== undefined && last.row.lowerMin < last.row.min) {
      looserFilters = full.map((f) => (f.id === last.id ? { ...f, min: last.row.lowerMin! } : f));
      looserLabel = `${last.row.text} lowered to the next tier`;
    } else if (musts.length > 1) {
      looserFilters = full.slice(0, -1);
      looserLabel = `without ${last.row.text}`;
    }
  }
  const looser = looserLabel !== "" && (hasEquipment || unique || looserFilters !== full);
  const first = hasEquipment ? equipmentFor(card, category, 0) : undefined;
  const make = (status: Status, loose: boolean, ignoreCorruption: boolean, label: string): SearchStep => {
    const v: Variant = {
      status,
      filters: loose ? looserFilters : full,
      ...(loose ? (looserEquipment ? { equipment: looserEquipment.filters } : {}) : first ? { equipment: first.filters } : {}),
      ignoreCorruption,
    };
    return { label, query: body(card, v, category, corrupted), loosened: loose, ignoredCorruption: ignoreCorruption, status };
  };
  const what = unique ? "by name and its best rolls" : first ? first.label : "the starting filters";
  const steps: SearchStep[] = [make("securable", false, false, `instant buyout, ${what}`), make("available", false, false, `buyout or in person, ${what}`)];
  const ignore = corrupted;
  if (looser) steps.push(make("available", true, ignore, `buyout or in person, ${looserLabel}${ignore ? ", corruption ignored" : ""}`));
  else if (ignore) steps.push(make("available", false, true, "buyout or in person, corruption ignored"));
  return steps;
}
