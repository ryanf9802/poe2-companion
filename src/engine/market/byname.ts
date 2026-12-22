import type { GameDataIndex } from "../data/gamedata";
import type { GameTables } from "../data/tablesQuery";
import { categoriesFrom, categoryNames, findCategory, type Category } from "./category";
import type { BaseItem } from "../data/types";
import { categoryFor, playerClass } from "../trade/query";
import type { MarketCardData } from "./types";

// Decision 0026, amended: a price check of something named, with no item in hand ("price check on irradiated tablets", "how much is Headhunter").
// Pure: it resolves the name against what the game data knows and builds the card the trade search is planned from. It knows no price.

export type NamedCheck =
  | { card: MarketCardData }
  /** A currency: the exchange first; not listed there, searched by name. */
  | { currency: { name: string; amount: number }; fallback: MarketCardData }
  /** A kind of item, not one item ("omens", "lineage supports"): priced as a whole from the exchange (decision 0029). */
  | { category: Category }
  | { message: string };

/** A check that is about one item (everything but a category). */
export type ItemCheck = Exclude<NamedCheck, { category: Category }>;

export interface NameContext {
  uniques: ReadonlyArray<{ name: string; class: string }>;
  bases: readonly BaseItem[];
  /** Stackable currencies, omens, runes and the like by name (the game tables' items list). */
  stackables: ReadonlyArray<{ name: string; class: string }>;
  gameVersion: string;
  /** The groups of items priced as a whole. */
  categories?: readonly Category[];
}

/** Lowercase, no articles, no punctuation, and a plural made singular, so "irradiated tablets" and "Irradiated Tablet" compare. */
const norm = (s: string): string =>
  s
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/^(?:a|an|the|some|any)\s+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/s$/, "");

/** The trade site's tablet kinds (its items list, group "map"): a type is "<Kind> Tablet". A word that isn't one of these is not made into a type. */
export const TABLET_KINDS = ["Abyss", "Breach", "Delirium", "Expedition", "Irradiated", "Overseer", "Ritual", "Temple"] as const;

const baseCard = (name: string, over: Partial<MarketCardData>): MarketCardData => ({
  type: "market",
  name,
  slot: "",
  category: "",
  rows: [],
  loosen: [],
  notes: [],
  gameVersion: "",
  spread: true,
  ...over,
});

/**
 * The check for a name. Order: a unique by name, a tablet ("irradiated tablets"), a waystone ("tier 15 waystones"), a base type from the game data,
 * a stackable (currency, omen, rune...). Anything else is said plainly: nothing is guessed.
 */
export function nameCheck(query: string, ctx: NameContext): NamedCheck {
  const q = norm(query);
  if (!q) return { message: "Say what to price check: an item name, a base type, or something like \"irradiated tablets\"." };
  const gv = ctx.gameVersion;

  // "omens", "abyssal eyes", "lineage supports": a group, priced as a whole. Checked first: these are words for kinds of items, never one item's name.
  const category = findCategory(query, ctx.categories);
  if (category) return { category };

  const unique = ctx.uniques.find((u) => norm(u.name) === q);
  if (unique) {
    return {
      card: baseCard(unique.name, {
        slot: "Unique",
        category: playerClass(unique.class),
        searchName: unique.name,
        gameVersion: gv,
        notes: ["Searched by name only: a copy can roll anywhere in each modifier's range, and the asking prices below mix them."],
      }),
    };
  }

  // A unique tablet is "<Name> <Kind> Tablet" ("Clear Skies Delirium Tablet"): by name, like any unique.
  const uniqueTablet = /^(.+) ([a-z]+) tablet$/.exec(q);
  if (uniqueTablet && TABLET_KINDS.some((k) => k.toLowerCase() === uniqueTablet[2]) && !TABLET_KINDS.some((k) => k.toLowerCase() === uniqueTablet[1])) {
    const name = query.trim().replace(/^(?:an?|the|some|any)\s+/i, "").replace(/\btablets$/i, "Tablet");
    return { card: baseCard(name, { slot: "Unique", category: "Tablet", searchName: name, gameVersion: gv, notes: ["Searched by name: a unique tablet, whatever its modifiers rolled."] }) };
  }
  const tablet = /^(?:([a-z]+) )?(?:precursor )?tablet$/.exec(q);
  if (tablet) {
    const kind = TABLET_KINDS.find((k) => k.toLowerCase() === tablet[1]);
    if (!kind) return { message: `Which tablet? They are priced by kind: ${TABLET_KINDS.join(", ")} ("irradiated tablets").` };
    const type = `${kind} Tablet`;
    return { card: baseCard(type, { slot: "Tablet", category: "Tablet", base: { label: type, from: "its name" }, gameVersion: gv, trade: { type, category: "map.tablet" }, notes: ["Searched by its type, any rarity and any modifiers."] }) };
  }

  const way = /^(?:tier (\d+) )?waystone(?: tier (\d+))?$/.exec(q);
  if (way) {
    const tier = Number(way[1] ?? way[2]) || undefined;
    return { card: baseCard(tier ? `Tier ${tier} Waystone` : "Waystone", { slot: "Waystone", category: "Waystone", gameVersion: gv, trade: { category: "map.waystone", ...(tier ? { tier } : {}) }, notes: [tier ? `Searched by tier ${tier} or higher, any modifiers.` : "No tier named, so any waystone."] }) };
  }

  const stackable = ctx.stackables.find((s) => norm(s.name) === q);
  if (stackable) {
    const card = baseCard(stackable.name, { slot: playerClass(stackable.class), category: stackable.class, base: { label: stackable.name, from: "its name" }, gameVersion: gv, spread: false, trade: { type: stackable.name, amount: 1 } });
    return { currency: { name: stackable.name, amount: 1 }, fallback: card };
  }

  const base = ctx.bases.find((b) => norm(b.name) === q);
  if (base) {
    const category = categoryFor(base.itemClass);
    return {
      card: baseCard(base.name, {
        slot: playerClass(base.itemClass),
        category: playerClass(base.itemClass),
        base: { label: base.name, from: "its name" },
        gameVersion: gv,
        trade: { type: base.name, ...(category ? { category } : {}) },
        notes: ["Searched by its base type, any rarity and any modifiers: a rare with good modifiers asks far more than a plain one."],
      }),
    };
  }
  const groups = (ctx.categories ?? []).map((c) => c.label.toLowerCase());
  return { message: `I don't know an item called "${query.trim()}": it is not an item name in the game data (uniques, base types, currency, omens, runes), and not one of the groups the app prices as a whole (${groups.length ? groups.join(", ") : "none loaded"}). Hover the item and price check it, or give its exact name.` };
}

// ---------- a typed request that names something ----------

const PRONOUN = /^(?:this|it|that|these|them|those|its|one|mine|my .*)$/;
/** A name that is really a question about use, not a thing: it goes to the model. */
const ABOUT_USE = /\b(?:use|using|equip|equipping|upgrade|upgrading|craft|crafting|build|dps|damage|life|better|worse|good|bad|best|keep|sell|selling|buy|buying|vs|versus|and|or)\b/;

/**
 * The name in a price request that names what to check: "price check on irradiated tablets", "how much is a Headhunter worth", "what's the price of a Divine Orb".
 * Undefined when the question names nothing, or is more than a price request (then the model answers, and its price_check tool takes the name).
 */
export function priceRequestName(question: string): string | undefined {
  const q = question
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[?!.,;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const patterns: RegExp[] = [
    /^(?:please )?(?:price ?check|pricecheck|pc|price|value|appraise)(?: (?:on|of|for))? (.+)$/,
    /^(?:please )?how much (?:is|are|does|do|would|will) (.+?)(?: worth| cost| go for| sell for)?$/,
    /^(?:please )?what(?:'s| is| are) (?:the (?:price|value|cost) of )?(.+?)(?: worth)?$/,
    /^(?:please )?what can i (?:sell|get for) (.+?)(?: for)?$/,
  ];
  for (const re of patterns) {
    const name = re.exec(q)?.[1]?.trim();
    if (name && !PRONOUN.test(name) && !ABOUT_USE.test(name) && name.split(" ").length <= 6) return name;
  }
  return undefined;
}

/** What the app knows by name: the game data's base types, and the game tables' uniques, currencies, omens and the like (runes and soul cores). */
export function nameContext(index: GameDataIndex, tables?: GameTables): NameContext {
  const names = (table: "uniques" | "items" | "augments", fallbackClass: string): Array<{ name: string; class: string }> =>
    (tables?.rows(table) ?? []).flatMap((r) => (typeof r.name === "string" && r.name ? [{ name: r.name, class: typeof r.class === "string" && r.class ? r.class : fallbackClass }] : []));
  return { uniques: names("uniques", "Item"), bases: index.data.bases, stackables: [...names("items", "Currency"), ...names("augments", "Currency")], gameVersion: index.data.gameVersion, categories: categoriesFrom(categoryNames(tables)) };
}
