import type { ItemReport } from "../analyze";
import { textSlots } from "../data/gamedata";
import type { ParsedGem } from "../gem/types";
import { splitMagicName } from "../item/magic";
import type { ParsedItem } from "../item/types";
import { categoryFor, playerClass } from "../trade/query";
import { displayText } from "./catalog";
import type { MarketCardData, MarketRow, TradeSpec } from "./types";
import { ATTACK_FLAT, average, FLAT_CATEGORY, MAX_FILTERS, TEXT_START_FILTERS, weightOf } from "./weights";

// Decision 0027, "every item a player can list". The price check of what has no tiers in the game data: magic items,
// rares of kinds the data has no bases for (jewels, tablets, waystones), normal items, gems and stackables.
// Pure: it builds the card; the trade site is asked in src/engine/trade/query.ts.

/** What it returns: a card, or the one plain sentence about why the item can't be priced. */
export type Built = { card: MarketCardData } | { message: string };

/** A minimum a little below the roll (so a slightly worse roll still matches), or lower still for the looser search. */
export function below(value: number, share: number): number {
  if (Number.isInteger(value)) return Math.max(1, Math.floor(value * share));
  return Math.floor(value * share * 10) / 10;
}
const NEAR = 0.9;
const LOWER = 0.7;

const words = (s: string): string => s.replace(/\s+/g, " ").trim();
const kindsSearched = new Set(["explicit", "fractured", "crafted", "desecrated"]);
/** What a flask or charm prints about its own use: not modifiers, though the copy puts them in the same block. */
const USE_LINE = /^(Recovers|Consumes|Currently has|Lasts|Used when|Used automatically|Right click|Place into)\b/i;

/** The searchable lines of a copied item's modifiers, matched later against the site's own stat list by their text. */
export function textRows(mods: ParsedItem["mods"], advanced = false, category = ""): { rows: MarketRow[]; leftOut: string[]; twoNumber: string[] } {
  const found: Array<{ row: MarketRow; weight: number }> = [];
  const leftOut: string[] = [];
  const twoNumber: string[] = [];
  const seen = new Set<string>();
  for (const m of mods) {
    // Only real modifiers: not the base's own properties (above the requirements), not a flask's description, and in an advanced
    // copy only lines under a Prefix or Suffix header (or crafted, fractured, desecrated).
    if (m.unrevealed || m.property || !kindsSearched.has(m.kind) || USE_LINE.test(m.text) || (advanced && m.kind === "explicit" && !m.affix)) continue;
    [m.text, ...(m.extraLines ?? [])].forEach((line, i) => {
      const slots = textSlots(line);
      const copied = displayText(line);
      // Flat damage added to attacks is searched on the average of its two numbers, on the slots priced on it; other two-number lines are only named.
      const flat = slots.length === 2 && FLAT_CATEGORY.test(category) && ATTACK_FLAT.test(copied);
      if (slots.length > 1 && !flat) {
        twoNumber.push(words(line));
        return;
      }
      // "16% reduced Charges per use" is "-16% increased Charges per use" on the site: said in its wording, with the sign flipped.
      const negative = /\b(reduced|less)\b/i.test(copied) && !/\b(increased|more)\b/i.test(copied);
      const text = negative ? copied.replace(/\breduced\b/i, "increased").replace(/\bless\b/i, "more") : copied;
      if (slots.length === 0) {
        leftOut.push(`${words(line)} (no number to search by)`);
        return;
      }
      const value = flat ? average(slots[0]![0], slots[1]![0]) : slots[0]![0];
      if (!(value > 0) || seen.has(text)) return;
      seen.add(text);
      const [first, second] = i === 0 && !negative ? m.ranges : [];
      const range: [number, number] | undefined = !flat ? first ?? undefined : first && second ? [average(first[0], second[0]), average(first[1], second[1])] : undefined;
      const near = below(value, NEAR);
      const far = below(value, LOWER);
      const sign = negative ? -1 : 1;
      found.push({
        weight: weightOf(text, category) || 1,
        row: {
          text,
          min: sign * near,
          need: "nice",
          current: sign * value,
          basis: "item",
          top: sign * value,
          tier: 0,
          tierCount: 0,
          ...(range ? { range } : {}),
          ...(flat ? { roll: `Adds ${slots[0]![0]} to ${slots[1]![0]}` } : {}),
          ...(far < near ? { lowerMin: sign * far } : {}),
          ...(negative ? { negative: true, copiedText: copied } : {}),
        },
      });
    });
  }
  // The most important first (stable, so equal weights keep the item's order); the first ones start the search.
  found.sort((a, b) => b.weight - a.weight);
  const rows = found.slice(0, MAX_FILTERS).map((f, i) => ({ ...f.row, need: i < TEXT_START_FILTERS ? ("must" as const) : ("nice" as const) }));
  for (const f of found.slice(MAX_FILTERS)) leftOut.push(`${f.row.text} (fewer filters work better)`);
  return { rows, leftOut, twoNumber };
}

/** The "No results?" lines for a card whose starting rows are lowered and then dropped, least important first. */
export function loosenLines(rows: MarketRow[], corrupted: boolean): string[] {
  const musts = rows.filter((r) => r.need === "must");
  const last = musts[musts.length - 1];
  const out: string[] = [];
  if (last?.lowerMin !== undefined && last.lowerMin !== last.min) out.push(`${last.negative ? "Relax" : "Lower"} "${last.text}" to ${last.lowerMin}`);
  if (musts.length > 1) out.push(`Drop "${last!.text}"`);
  if (corrupted) out.push("Allow uncorrupted items");
  return out;
}

const socketCount = (item: ParsedItem): number => (item.sockets ? item.sockets.split(/\s+/).filter(Boolean).length : 0);

/** Why this item can never be listed, as one sentence about it, or undefined. */
export function notTradable(item: ParsedItem): string | undefined {
  const name = item.name ?? item.baseType;
  if (/quest/i.test(item.itemClass)) return `${name} is a quest item, so it can't be traded.`;
  if (/can'?t be traded|cannot be traded|account[- ]bound|\bbound to\b/i.test(item.raw)) return `${name} is bound to a character or an account, so it can't be traded.`;
  return undefined;
}

/**
 * A magic item (any kind), or a rare of a kind the game data has no tiers for (jewel, tablet, waystone): searched by its base type
 * and its own modifiers, matched on the copied text against the trade site's stat list, with a minimum a little below each roll.
 * The less important modifier is lowered and then dropped when there are too few results.
 */
export function textCard(report: ItemReport): Built {
  const item = report.item;
  const category = categoryFor(item.itemClass) ?? (report.base ? categoryFor(report.base.itemClass) : undefined);
  const magic = item.rarity === "Magic";
  if (!category) return { message: `${item.name ?? item.baseType} is a kind of item (${item.itemClass}) that isn't searched here yet.` };
  const split = magic ? splitMagicName(item, report.base?.name) : { base: item.baseType, sure: true };
  const waystone = category === "map.waystone";
  const tierText = Object.entries(item.properties).find(([k]) => /tier/i.test(k))?.[1];
  const tier = waystone ? Number(/\d+/.exec(tierText ?? "")?.[0]) || undefined : undefined;
  const { rows, leftOut, twoNumber } = textRows(item.mods, item.advanced, category);
  const notes: string[] = [];
  if (item.corrupted) notes.push("Corrupted: set the Market's corrupted filter to match, or uncorrupted items will fill the results.");
  if (item.mods.some((m) => m.unrevealed)) notes.push("A hidden (unrevealed) modifier isn't searched.");
  if (!split.sure) notes.push("The base type couldn't be told apart from the affix names, so the search may find nothing: set the base type by hand.");
  if (waystone && tier === undefined) notes.push("The waystone's tier isn't in the copy.");
  const spec: TradeSpec = {
    ...(waystone ? {} : { type: split.base }),
    category,
    rarity: magic ? "magic" : "nonunique",
    ...(tier !== undefined ? { tier } : {}),
    fromText: true,
    ...(waystone || category === "map.tablet" ? { relax: ["mods" as const] } : {}),
  };
  const facts = [item.itemLevel ? `Item level ${item.itemLevel}` : "", tier !== undefined ? `Waystone tier ${tier}` : ""].filter(Boolean);
  const loosen = spec.relax ? [`Drop the modifiers and search the ${waystone ? "tier" : "base type"} alone`, ...(item.corrupted ? ["Allow uncorrupted items"] : [])] : loosenLines(rows, !!item.corrupted);
  return {
    card: {
      type: "market",
      name: item.name ?? item.baseType,
      slot: playerClass(item.itemClass),
      category: item.itemClass,
      base: { label: waystone ? "Waystone" : split.base, from: "this item" },
      ...(facts.length ? { facts } : {}),
      rows,
      ...(leftOut.length ? { leftOut } : {}),
      ...(twoNumber.length ? { twoNumber } : {}),
      loosen,
      notes,
      gameVersion: report.gameVersion,
      corrupted: !!item.corrupted,
      trade: spec,
    },
  };
}

/** A normal item: its base type, with item level, quality and sockets as minimums (an item at least as good). */
export function normalCard(report: ItemReport): Built {
  const item = report.item;
  const type = report.base?.name ?? item.baseType;
  const category = categoryFor(item.itemClass) ?? (report.base ? categoryFor(report.base.itemClass) : undefined);
  const sockets = socketCount(item);
  const spec: TradeSpec = {
    type,
    ...(category ? { category } : {}),
    rarity: "normal",
    ...(item.itemLevel ? { ilvl: item.itemLevel } : {}),
    ...(item.quality ? { quality: item.quality } : {}),
    ...(sockets ? { runeSockets: sockets } : {}),
    relax: ["ilvl", "quality", "runeSockets"],
  };
  const facts = [item.itemLevel ? `Item level ${item.itemLevel}` : "", item.quality ? `Quality ${item.quality}%` : "", sockets ? `${sockets} rune socket${sockets === 1 ? "" : "s"}` : ""].filter(Boolean);
  return {
    card: {
      type: "market",
      name: type,
      slot: playerClass(item.itemClass),
      category: item.itemClass,
      base: { label: type, from: "this item" },
      ...(facts.length ? { facts } : {}),
      rows: [],
      loosen: ["Drop item level, quality and sockets and search the base type alone"],
      notes: ["A normal item has no modifiers: only its base type, item level, quality and sockets are searched."],
      gameVersion: report.gameVersion,
      corrupted: !!item.corrupted,
      trade: spec,
    },
  };
}

/** A gem: searched by name, with its level, quality and sockets as minimums. */
export function gemCard(gem: ParsedGem, gameVersion: string): Built {
  if (!gem.name) return { message: "This gem's name couldn't be read, so it can't be searched." };
  const level = gem.gemLevel ?? gem.level;
  const corrupted = /^Corrupted$/m.test(gem.raw);
  const spec: TradeSpec = {
    type: gem.name,
    category: gem.kind === "support" ? "gem.supportgem" : gem.kind === "skill" ? "gem.activegem" : "gem",
    ...(level ? { gemLevel: level } : {}),
    ...(gem.quality ? { quality: gem.quality } : {}),
    ...(gem.supportSockets ? { gemSockets: gem.supportSockets } : {}),
    relax: ["quality", "gemSockets"],
  };
  const facts = [level ? `Level ${level}` : "", gem.quality ? `Quality ${gem.quality}%` : "", gem.supportSockets ? `${gem.supportSockets} support socket${gem.supportSockets === 1 ? "" : "s"}` : ""].filter(Boolean);
  return {
    card: {
      type: "market",
      name: gem.name,
      slot: gem.itemClass || "Gem",
      category: gem.kind === "support" ? "Support Gem" : "Skill Gem",
      base: { label: gem.name, from: "this item" },
      ...(facts.length ? { facts } : {}),
      rows: [],
      loosen: ["Drop quality and sockets and search the name and level alone", ...(corrupted ? ["Allow uncorrupted gems"] : [])],
      notes: corrupted ? ["Corrupted: set the Market's corrupted filter to match."] : [],
      gameVersion,
      corrupted,
      trade: spec,
    },
  };
}

/** A stackable (rune, soul core, essence, omen...) the currency exchange doesn't list: searched by name on the trade site. */
export function stackableCard(item: ParsedItem, amount: number, gameVersion: string): MarketCardData {
  const name = item.name ?? item.baseType;
  const category = categoryFor(item.itemClass);
  return {
    type: "market",
    name,
    slot: playerClass(item.itemClass),
    category: item.itemClass || "Currency",
    base: { label: name, from: "this item" },
    ...(amount > 1 ? { facts: [`${amount} held`] } : {}),
    rows: [],
    loosen: [],
    notes: [],
    gameVersion,
    trade: { type: name, ...(category ? { category } : {}), amount },
  };
}
