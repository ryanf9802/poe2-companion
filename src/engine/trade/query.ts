import type { MarketCardData, MarketRow, TradeSpec } from "../market/types";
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
  [/^quarterstaves$|^quarterstaff$|^warstaff$|^warstaves$/, "weapon.warstaff"],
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
  [/^claws?$/, "weapon.claw"],
  [/^fishing rods?$|^fishingrod$/, "weapon.rod"],
  [/^traps?$|^traptool$/, "weapon.trap"],
  [/^(tower|crest)\s?shields?$|^targes?$/, "armour.shield"],
  // Items the game data has no bases for. The class names are the game's, in singular or plural; unverified for the ones with no sample.
  [/^life flasks?$/, "flask.life"],
  [/^mana flasks?$/, "flask.mana"],
  [/^charms?$/, "flask.charm"],
  [/^jewels?$/, "jewel"],
  [/^waystones?$/, "map.waystone"],
  [/^tablets?$/, "map.tablet"],
  [/^relics?$/, "sanctum.relic"],
  [/^logbooks?$/, "map.logbook"],
  [/^breachstones?$/, "map.breachstone"],
  [/^(pinnacle|boss) keys?$/, "map.bosskey"],
  [/^ultimatum keys?$/, "map.ultimatum"],
  [/^map fragments?$/, "map.fragment"],
  [/^omens?$/, "currency.omen"],
  [/^runes?$/, "currency.rune"],
  [/^soul cores?$/, "currency.soulcore"],
  [/^idols?$/, "currency.idol"],
  [/^divination cards?$/, "card"],
  [/^support gems?$/, "gem.supportgem"],
  [/^skill gems?$/, "gem.activegem"],
  [/^meta gems?$/, "gem.metagem"],
];

/** The game data's item class as a player calls it: the data says Warstaff and Targe where the game says Quarterstaff and Shield. */
export const playerClass = (itemClass: string): string => (/^warstaff$/i.test(itemClass.trim()) ? "Quarterstaff" : /^targe$/i.test(itemClass.trim()) ? "Shield" : itemClass);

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
  /** By the stat's kind ("explicit", "desecrated", "fractured") and its text. */
  private readonly byText = new Map<string, StatEntry[]>();
  private readonly extra = new Map<string, StatEntry[]>();
  private readonly pseudo: Array<{ text: string; id: string }> = [];

  constructor(entries: StatEntry[]) {
    for (const e of entries) {
      if (e.type === "pseudo") this.pseudo.push({ text: norm(e.text), id: e.id });
      if (e.type === "desecrated" || e.type === "fractured") {
        const key = `${e.type}:${norm(e.text)}`;
        this.extra.set(key, [...(this.extra.get(key) ?? []), e]);
        continue;
      }
      if (e.type !== "explicit") continue;
      const k = norm(e.text);
      const list = this.byText.get(k);
      if (list) list.push(e);
      else this.byText.set(k, [e]);
    }
  }

  /** The site's pseudo stat (a total of several modifiers) whose text ends with these words, or undefined when its list has none. */
  pseudoFor(text: string): string | undefined {
    const t = norm(text);
    return this.pseudo.find((p) => p.text === t || p.text.endsWith(` ${t}`))?.id;
  }

  /**
   * The stat ids for a modifier text with #, empty when the site's list has none. When the site has a local and a global form, the item's
   * category decides. The list also has different stats under one text ("#% more Spell Damage" is three), and the text can't tell them
   * apart: all of them are returned, and the search asks for any one.
   */
  idsFor(text: string, category: string, kind?: "desecrated" | "fractured"): string[] {
    // A desecrated or fractured modifier has a stat of its own on the site (desecrated.stat_..., fractured.stat_...): the explicit one would never match it.
    // Flask and charm stats that exist for both are told apart in the site's list by a suffix: "#% increased Duration (Charm)".
    const suffix = category === "flask.charm" ? " (charm)" : category.startsWith("flask.") ? " (flask)" : "";
    const found =
      (kind ? this.extra.get(`${kind}:${norm(text)}`) : (this.byText.get(norm(text)) ?? (suffix ? this.byText.get(norm(text) + suffix) : undefined))) ?? [];
    const weapon = category.startsWith("weapon.");
    const armour = category.startsWith("armour.") && !/quiver/.test(category);
    const wantLocal = (weapon && WEAPON_LOCAL.test(text)) || (armour && ARMOUR_LOCAL.test(text));
    const preferred = found.filter((e) => isLocalText(e.text) === wantLocal);
    return (preferred.length ? preferred : found).map((e) => e.id);
  }
}

export interface SearchStep {
  /** A unique searched with its base type: the site refusing that type counts as finding nothing. */
  base?: boolean;
  /** "found": skipped when the searches before found nothing. "nothing": only when they all found nothing and a search is left. */
  when?: "found" | "nothing";
  /** "opinion": the same base and rarity as the item, asked after the ceiling is known (magic items). It never sets the price. */
  role?: "opinion";
  /** What this search is, for the log and the hand-run check. */
  label: string;
  query: unknown;
  /** The item's stats were relaxed (a lower DPS or defence minimum, a lowered or dropped modifier): results can include worse items. */
  loosened: boolean;
  /** Corrupted items only: this search ignores corruption. */
  ignoredCorruption: boolean;
  /** Instant buyout only ("securable") or also in-person listings ("available"). */
  status: Status;
  /** A search on modifiers (not a unique's): the filters as sent (rows with the bounds asked for) and its DPS or defence minimums. */
  searched?: { rows: MarketRow[]; equipment?: Record<string, number> };
}

export type Status = "securable" | "available";

export interface PlanFailure {
  reason: string;
}

interface Filter {
  /** One stat, or several the line's text can't tell apart: then any one of them matches. */
  ids: string[];
  /** The bound: a minimum, or with `negative` a maximum (the roll of a "reduced" line, sign flipped). */
  min: number;
  negative?: boolean;
}

interface Must {
  row: MarketRow;
  ids: string[];
  min: number;
  /** The looser bound, when it is looser than `min`. */
  lower?: number;
  negative: boolean;
}

/** A row matched on the site's list: in its wording if it has it, else in the copied (reduced) wording with the bounds flipped back. */
function match(row: MarketRow, stats: StatIndex, category: string): Must | undefined {
  // A total over several modifiers is the site's pseudo stat.
  if (row.pseudo) {
    const total = stats.pseudoFor(row.text);
    return total ? { row, ids: [total], min: row.min, negative: false, ...(row.lowerMin !== undefined && row.lowerMin < row.min ? { lower: row.lowerMin } : {}) } : undefined;
  }
  let ids = stats.idsFor(row.text, category, row.kind);
  let sign = 1;
  if (!ids.length && row.negative && row.copiedText) {
    ids = stats.idsFor(row.copiedText, category);
    sign = -1;
  }
  if (!ids.length) return undefined;
  const negative = !!row.negative && sign === 1;
  const min = sign * row.min;
  const lower = row.lowerMin === undefined ? undefined : sign * row.lowerMin;
  return { row, ids, min, negative, ...(lower !== undefined && (negative ? lower > min : lower < min) ? { lower } : {}) };
}

const asFilter = (m: Must, lower = false): Filter => ({ ids: m.ids, min: lower && m.lower !== undefined ? m.lower : m.min, ...(m.negative ? { negative: true } : {}) });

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
  /** A unique without its base type: the fallback when nothing is listed on the base. */
  anyBase?: boolean;
  /** The plain properties of an item searched by type (item level, quality, gem level, tier...), possibly relaxed. */
  spec?: TradeSpec;
}

/** The modifier filters: one "and" group, and for each line with several stats a group of its own asking for at least one. Groups are ANDed. */
function statGroups(filters: Filter[]): unknown[] {
  const value = (f: Filter) => (f.negative ? { max: f.min } : { min: f.min });
  const anyOf = (f: Filter) => ({ type: "count", value: { min: 1 }, filters: f.ids.map((id) => ({ id, value: value(f) })) });
  return [{ type: "and", filters: filters.filter((f) => f.ids.length === 1).map((f) => ({ id: f.ids[0]!, value: value(f) })) }, ...filters.filter((f) => f.ids.length > 1).map(anyOf)];
}

const atLeast = (n: number | undefined): { min: number } | undefined => (n === undefined ? undefined : { min: n });

function body(card: MarketCardData, v: Variant, category: string | undefined, corrupted: boolean): unknown {
  const unique = !!card.searchName;
  const spec = v.spec;
  const typeFilters: Record<string, unknown> = {};
  // An item searched by its base type or name needs no category; the rest are compared with others of their category.
  if (category && !unique && !spec?.type) typeFilters.category = { option: category };
  // A rare is compared with other non-unique items of its category; a magic or normal item with its own rarity.
  if (!unique && (!spec || spec.rarity)) typeFilters.rarity = { option: spec?.rarity ?? "nonunique" };
  if (spec?.ilvl !== undefined) typeFilters.ilvl = atLeast(spec.ilvl);
  if (spec?.quality) typeFilters.quality = atLeast(spec.quality);
  const misc: Record<string, unknown> = {};
  if (!v.ignoreCorruption && card.corrupted !== undefined) misc.corrupted = { option: String(corrupted) };
  if (spec?.gemLevel !== undefined) misc.gem_level = atLeast(spec.gemLevel);
  if (spec?.gemSockets) misc.gem_sockets = atLeast(spec.gemSockets);
  const equipment: Record<string, unknown> = { ...(v.equipment ?? {}) };
  if (spec?.runeSockets) equipment.rune_sockets = atLeast(spec.runeSockets);
  return {
    query: {
      status: { option: v.status },
      ...(unique ? { name: card.searchName } : {}),
      ...(unique && card.searchType && !v.anyBase ? { type: card.searchType } : {}),
      ...(spec?.type ? { type: spec.type } : {}),
      stats: statGroups(v.filters),
      filters: {
        ...(Object.keys(typeFilters).length ? { type_filters: { filters: typeFilters } } : {}),
        ...(Object.keys(equipment).length ? { equipment_filters: { filters: equipment } } : {}),
        ...(spec?.tier !== undefined ? { map_filters: { filters: { map_tier: atLeast(spec.tier) } } } : {}),
        ...(Object.keys(misc).length ? { misc_filters: { filters: misc } } : {}),
        // One seller can't fill the sample.
        trade_filters: { filters: { collapse: { option: "true" } } },
      },
    },
    sort: { price: "asc" },
  };
}

/** What a third search relaxes in an item searched by its type: the plain properties named in the spec. */
function relaxed(spec: TradeSpec): TradeSpec {
  const out: TradeSpec = { ...spec };
  for (const k of spec.relax ?? []) if (k !== "mods") delete out[k];
  return out;
}

/**
 * Items searched by their type or name (decision 0027, "every item a player can list"): magic items and rares the game data has no
 * tiers for, normal items, gems, waystones, tablets and stackables. Up to three searches:
 * - with modifiers (matched on the copied text): instant buyout; then buyout or in person with the least important modifier lowered;
 *   then without it. With one modifier: the same, then lowered. Waystones and tablets keep their tier and drop all modifiers last.
 * - without: instant buyout; buyout or in person; then without the properties that were only a nicety (item level, quality, sockets).
 */
function planSpec(card: MarketCardData, spec: TradeSpec, corrupted: boolean, category: string | undefined, musts: Must[]): SearchStep[] {
  const full: Filter[] = musts.map((m) => asFilter(m));
  const last = musts[musts.length - 1];
  const lowered = (): Filter[] => musts.map((m) => asFilter(m, m === last));
  const canLower = !!last && last.lower !== undefined;
  const make = (status: Status, filters: Filter[], v: TradeSpec, loose: boolean, ignore: boolean, label: string): SearchStep => ({
    label,
    query: body(card, { status, filters, ignoreCorruption: ignore, spec: v }, category, corrupted),
    loosened: loose,
    ignoredCorruption: ignore,
    status,
    searched: { rows: musts.filter((m) => filters.some((f) => f.ids === m.ids)).map((m) => m.row) },
  });
  const ignore = corrupted && card.corrupted !== undefined;
  const what = musts.length ? "the item's type and modifiers" : spec.gemLevel !== undefined ? "the gem's name, level, quality and sockets" : "the item's type and properties";
  const steps: SearchStep[] = [make("securable", full, spec, false, false, `instant buyout, ${what}`)];
  const dropsMods = spec.relax?.includes("mods");
  if (musts.length && !dropsMods) {
    if (musts.length >= 2) {
      steps.push(make("available", canLower ? lowered() : full, spec, canLower, false, canLower ? `buyout or in person, ${last!.row.text} lowered` : "buyout or in person, the same filters"));
      steps.push(make("available", full.slice(0, -1), spec, true, ignore, `buyout or in person, without ${last!.row.text}${ignore ? ", corruption ignored" : ""}`));
    } else {
      steps.push(make("available", full, spec, false, false, "buyout or in person, the same filters"));
      if (canLower) steps.push(make("available", lowered(), spec, true, ignore, `buyout or in person, ${last!.row.text} lowered${ignore ? ", corruption ignored" : ""}`));
    }
    return steps;
  }
  steps.push(make("available", full, spec, false, false, "buyout or in person, the same filters"));
  const looser = relaxed(spec);
  const changed = (spec.relax?.length ?? 0) > 0;
  if (changed) steps.push(make("available", dropsMods ? [] : full, looser, true, ignore, `buyout or in person, ${spec.gemLevel !== undefined ? "the name and level only" : dropsMods && spec.tier !== undefined ? "its tier only" : "the base type only"}${ignore ? ", corruption ignored" : ""}`));
  else if (ignore) steps.push(make("available", full, spec, false, true, "buyout or in person, corruption ignored"));
  return steps;
}

/**
 * The searches for a card, at most three, each asking for items at least as good as this one:
 * 1. instant buyout only ("securable"), every starting filter at once (up to START_FILTERS) at the item's own stats;
 * 2. instant buyout or in person ("available"), every minimum lowered, when there are too few;
 * 3. "available", lowered, without the weakest filter; weapons ask for 80% of the DPS instead of 90%, armour 70% of the defence
 *    instead of 80% (a minimum is lowered, never dropped). For a corrupted item this last search also ignores corruption.
 * A weapon is compared on DPS and only the modifiers DPS doesn't capture; armour on its main defence plus the card's filters.
 * Uniques: by name and base type with the important rolls, then without them; with nothing on that base, by name alone. A search with the rolls
 * that found nothing is not repeated in person: the base is tested first. Items searched by type or name: see planSpec.
 * A rare with no starting filter the site can match falls back to the total elemental resistance, when the site's list has one.
 */
export function planSearches(card: MarketCardData, corrupted: boolean, stats: StatIndex): SearchStep[] | PlanFailure {
  if (card.trade?.ceiling) return planCeiling(card, corrupted, stats);
  const spec = card.trade;
  const category = spec?.category ?? categoryFor(card.category);
  const unique = !!card.searchName;
  if (!unique && !category && !spec?.type) return { reason: `the trade site's category for ${card.category} isn't known here` };
  const hasEquipment = !unique && !spec && !!equipmentFor(card, category, 0);
  const musts: Must[] = [];
  let unmatched = 0;
  for (const row of card.rows) {
    if (row.need !== "must") continue;
    if (hasEquipment && category!.startsWith("weapon.") && CAPTURED_BY_DPS.test(row.text)) continue;
    const m = match(row, stats, category ?? "");
    if (m) musts.push(m);
    else unmatched++;
  }
  if (spec) {
    const modless = !spec.fromText || spec.tier !== undefined || spec.relax?.includes("mods");
    if (!musts.length && !modless) return { reason: unmatched ? "the trade site has no matching stat for the item's modifiers" : "no modifier to compare on" };
    return planSpec(card, spec, corrupted, category, musts);
  }
  // No modifier of its own to start from: the total elemental resistance, if the site's list has it.
  const total = !unique && !hasEquipment && !musts.length && card.pseudo ? stats.pseudoFor(card.pseudo.text) : undefined;
  if (total) musts.push({ row: { text: card.pseudo!.text, min: card.pseudo!.min, need: "must", basis: "item", top: card.pseudo!.min, tier: 0, tierCount: 0 }, ids: [total], min: card.pseudo!.min, negative: false });
  if (!unique && !hasEquipment && !musts.length) return { reason: unmatched ? "the trade site has no matching stat for the item's modifiers" : "no modifier stands out to compare on" };

  const full: Filter[] = musts.map((m) => asFilter(m));
  // Loosening, a step at a time: first every minimum is lowered, then the weakest filter goes too (and the DPS or defence minimum drops).
  const canLower = !unique && musts.some((m) => m.lower !== undefined);
  const lowered: Filter[] = canLower ? musts.map((m) => asFilter(m, true)) : full;
  const dropped = !unique && musts.length > 1 ? musts.slice(0, -1) : musts;
  const looserEquipment = hasEquipment ? equipmentFor(card, category, 1) : undefined;
  const first = hasEquipment ? equipmentFor(card, category, 0) : undefined;
  const searched = (used: Must[], lower: boolean, equipment: Equipment | undefined): NonNullable<SearchStep["searched"]> => ({
    rows: used.map((m) => ({ ...m.row, min: lower && m.row.lowerMin !== undefined && m.lower !== undefined ? m.row.lowerMin : m.row.min })),
    ...(equipment ? { equipment: Object.fromEntries(Object.entries(equipment).map(([k, v]) => [k, v.min])) } : {}),
  });
  const make = (status: Status, used: Must[], lower: boolean, equipment: Equipment | undefined, loosened: boolean, ignoreCorruption: boolean, label: string): SearchStep => ({
    label,
    query: body(card, { status, filters: used.map((m) => asFilter(m, lower)), ...(equipment ? { equipment } : {}), ignoreCorruption }, category, corrupted),
    loosened,
    ignoredCorruption: ignoreCorruption,
    status,
    ...(unique ? {} : { searched: searched(used, lower, equipment) }),
  });
  const what = unique ? "by name and its best rolls" : first ? first.label : total ? "the total elemental resistance" : "the starting filters";
  const ignore = corrupted;
  const steps: SearchStep[] = [make("securable", musts, false, first?.filters, false, false, `instant buyout, ${what}`)];
  if (unique) {
    steps.push(make("available", musts, false, undefined, false, false, `buyout or in person, ${what}`));
    // Without rolls, "by name alone" is the second search again.
    if (!(card.searchType && !full.length && !ignore)) steps.push(make("available", [], false, undefined, true, ignore, `buyout or in person, by name alone${ignore ? ", corruption ignored" : ""}`));
  } else {
    const second = lowered !== full;
    steps.push(make("available", musts, canLower, first?.filters, second, false, second ? "buyout or in person, every minimum lowered" : `buyout or in person, ${what}`));
    const shorter = dropped.length < musts.length;
    const gone = shorter ? `without ${musts[musts.length - 1]!.row.text}` : "";
    const parts = [gone, looserEquipment?.label ?? ""].filter(Boolean);
    if (parts.length) steps.push(make("available", dropped, canLower, looserEquipment?.filters, true, ignore, `buyout or in person, ${parts.join(", ")}${ignore ? ", corruption ignored" : ""}`));
    else if (ignore) steps.push(make("available", musts, canLower, first?.filters, second, true, "buyout or in person, corruption ignored"));
  }
  if (!unique || !card.searchType) return steps;
  const typed = steps.map((s, i): SearchStep => ({ ...s, base: true, ...(i === 1 && steps.length > 2 ? { when: "found" as const } : {}) }));
  const query = body(card, { status: "available", filters: [], ignoreCorruption: ignore, anyBase: true }, category, corrupted);
  return [...typed, { label: `buyout or in person, by name alone on any base${ignore ? ", corruption ignored" : ""}`, query, loosened: true, ignoredCorruption: ignore, status: "available", when: "nothing" }];
}

/**
 * A magic item that is equipped (decision 0027, amended): what a buyer would pay is set by the cheapest equal-or-better item of any rarity in its
 * category, not by items of its own base and rarity (a few crafting bases at hopeful prices). So the searches are the rare's: category, non-unique,
 * the same modifier minimums, and the displayed defence or DPS. When the base may carry value (`valuableBase`) the same-base magic search follows as a
 * second opinion, last and only if the budget of three searches allows. If the ceiling can't be planned (no modifier the site's list matches), the
 * same-base search is the plan, as it was.
 */
function planCeiling(card: MarketCardData, corrupted: boolean, stats: StatIndex): SearchStep[] | PlanFailure {
  const spec = card.trade!;
  const sameBase = (): SearchStep[] | PlanFailure => planSearches({ ...card, trade: { ...spec, ceiling: undefined } }, corrupted, stats);
  // A ceiling that dropped a modifier the site can't match would be a looser one than the item: then the same-base search is the plan.
  const category = spec.category ?? categoryFor(card.category) ?? "";
  if (card.rows.some((r) => r.need === "must" && !match(r, stats, category))) return sameBase();
  const ceiling = planSearches({ ...card, trade: undefined }, corrupted, stats);
  if (!Array.isArray(ceiling)) return sameBase();
  const steps = ceiling.map((s): SearchStep => ({ ...s, label: `any rarity: ${s.label}` }));
  if (spec.ceiling?.valuableBase) {
    const base = sameBase();
    if (Array.isArray(base) && base[0]) {
      const query = JSON.parse(JSON.stringify(base[0].query)) as { query: { status: { option: Status } } };
      query.query.status.option = "available";
      steps.push({ ...base[0], query, role: "opinion", status: "available", label: `the same base and rarity: ${base[0].label.replace(/^instant buyout/, "buyout or in person")}` });
    }
  }
  return steps;
}
