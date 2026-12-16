import type { ItemReport } from "../engine/analyze";
import type { GameDataIndex } from "../engine/data/gamedata";
import type { GameTables } from "../engine/data/tablesQuery";
import { loadoutFacts, reviewCard, reviewLoadout, runeTableFrom, sheetOfThread, slotOf, type LoadoutOptions, type LoadoutReport, type Slot } from "../engine/loadout";
import { planMarket } from "../engine/market";
import type { MarketCardData } from "../engine/market/types";

// When a question is a gear review (#106), and what the model is told then: the set worked out in code, the player's own numbers, and a
// Market card for the first piece to replace. Shared by the app and the eval runner.

/** An item of the conversation, with its analysis when it has one (a gem has none). */
export interface ReviewItem {
  ref: string;
  name: string;
  report?: ItemReport;
}

const REQUEST = /\b(?:review|rate my|gear ?sets?|my gear|my set|loadout|glaring|any fixes|what to fix|what (?:should|can|do) i (?:upgrade|fix|improve|replace|change|swap)|upgrade first|weakest|biggest problem|check my (?:gear|items|set)|how(?:'s| is) my (?:gear|set))\b/i;
/** Numbers about the character, which only mean something with the gear in view. */
const HAS_SHEET_NUMBERS = /\b(?:fire|cold|lightning|chaos|elemental)\b.{0,40}\d|\d{3,5}\s*(?:life|hp)\b/i;

/** Distinct worn or carried slots among the items (charms and flasks count as one each). */
export function slotsOf(items: readonly ReviewItem[]): Set<Slot> {
  return new Set(items.flatMap((i) => (i.report ? [slotOf(i.report.item)] : [])).filter((s) => s !== "other"));
}

/**
 * Whether to review the set: several equippable items from different slots in this question (4 or more), or an explicit review request
 * (or numbers from the character sheet) with that many items already in the conversation.
 */
export function wantsReview(o: { held: readonly ReviewItem[]; thread: readonly ReviewItem[]; question: string }): boolean {
  if (slotsOf(o.held).size >= 4) return true;
  if (slotsOf(o.thread).size < 4) return false;
  return REQUEST.test(o.question) || HAS_SHEET_NUMBERS.test(o.question);
}

/**
 * Whether the item can roll this kind of modifier at all, by its item class and level in the game's modifier data: a sword can't roll
 * maximum life, so "add a life prefix to it" is never advice. Undefined when the base isn't in the data.
 */
export function canRollFor(index: GameDataIndex): NonNullable<LoadoutOptions["canRoll"]> {
  return (report, what) => {
    if (!report.base) return undefined;
    const level = report.item.itemLevel ?? 100;
    const re = what === "life" ? /to maximum Life/i : /to (?:Fire|Cold|Lightning|all Elemental) Resistances?/i;
    return index.eligibleMods(report.base).some((m) => m.domain === "item" && m.requiredLevel <= level && re.test(m.text));
  };
}

/** What a mid-range roll of life and of one resistance is on each slot at the character's level (the Market's middle tier). Undefined where the data has no bases. */
export function potentialFor(index: GameDataIndex, level?: number): NonNullable<LoadoutOptions["potential"]> {
  const cache = new Map<Slot, { life?: number; resistance?: number } | undefined>();
  return (slot) => {
    if (cache.has(slot)) return cache.get(slot);
    const plan = ["helmet", "bodyArmour", "gloves", "boots", "ring", "amulet", "belt"].includes(slot) ? planMarket({ slot, stats: ["maximum Life", "Fire Resistance"], minimums: "mid" }, { index, level }) : undefined;
    const rows = plan && !("error" in plan) ? plan.card.rows : [];
    const value = rows.length ? { life: rows.find((r) => /maximum Life/.test(r.text))?.min, resistance: rows.find((r) => /Fire Resistance/.test(r.text))?.min } : undefined;
    cache.set(slot, value);
    return value;
  };
}

/** Every way a player names the slot of a piece: "ring", "body armour", "helm", "two-handed sword", "weapon". */
export function slotWords(slot: Slot, itemClass: string): string[] {
  const base: Partial<Record<Slot, string[]>> = {
    ring: ["ring", "rings"],
    boots: ["boots", "boot", "shoes"],
    bodyArmour: ["body armour", "body armor", "chest", "body"],
    helmet: ["helmet", "helm", "hat", "head"],
    gloves: ["gloves", "glove", "gauntlets"],
    amulet: ["amulet", "necklace"],
    belt: ["belt"],
    weapon: ["weapon", "sword", "axe", "mace", "staff", "bow", "wand", "spear", "talisman", "dagger", "sceptre", "claw", "flail", "crossbow", "quarterstaff"],
    offhand: ["off-hand", "offhand", "buckler", "shield", "focus", "quiver"],
    charm: ["charm"],
    lifeFlask: ["life flask", "flask"],
    manaFlask: ["mana flask", "flask"],
    utilityFlask: ["flask"],
  };
  return [...(base[slot] ?? []), itemClass.replace(/s$/i, "").toLowerCase()];
}

export interface ReviewInput {
  held: readonly ReviewItem[];
  /** Every item of the conversation, in order. */
  thread: readonly ReviewItem[];
  /** What the player typed in this question (without the items). */
  question: string;
  /** The player's earlier questions in the thread, typed text only. */
  previous: readonly string[];
  build?: string;
  level?: number;
  /** Where the player is (the log, decision 0023): the act of a campaign area, or the area level. */
  place?: { act?: number; level?: number };
  index: GameDataIndex;
  tables?: GameTables;
}

/**
 * The area for the resistance penalty: a campaign area names its act; otherwise the player is in the endgame when they are at or above the
 * lowest level of the endgame's areas (in the game tables), by the area's level or their own. Unknown otherwise.
 */
export function areaFor(o: { place?: { act?: number; level?: number }; level?: number; tables?: GameTables }): LoadoutOptions["area"] {
  if (o.place?.act && o.place.act <= 6) return { act: o.place.act };
  const gate = Math.min(...(o.tables?.rows("areas").filter((a) => (a.kind === "endgame" || a.kind === "map") && typeof a.level === "number").map((a) => a.level as number) ?? [Infinity]));
  if (Number.isFinite(gate) && Math.max(o.place?.level ?? 0, o.level ?? 0) >= gate) return { endgame: true };
  return undefined;
}

export interface Review {
  /** What the first line of the answer has to carry when the player gave their numbers: the text to put there, and the figures it must show. */
  lead?: { text: string; figures: number[] };
  facts: string;
  /** The names of the counted pieces and the phrase for their slot, for naming the slot beside a bare name in the answer. */
  names: Array<{ name: string; phrase: string; words: string[] }>;
  card?: MarketCardData;
  report: LoadoutReport;
  /** Words for the wiki search instead of the items' names: what the review found short. */
  searchTerms: string[];
}

export function reviewFor(i: ReviewInput): Review | undefined {
  if (!wantsReview({ held: i.held, thread: i.thread, question: i.question })) return undefined;
  const reports = i.thread.flatMap((t) => (t.report ? [t.report] : []));
  const skills = i.tables?.rows("skills").filter((s) => s.kind !== "support");
  const tagsOf = new Map<string, string[]>((skills ?? []).map((s) => [String(s.name), Array.isArray(s.tags) ? (s.tags as string[]) : []]));
  const names = [...tagsOf.keys()].sort((a, b) => b.length - a.length);
  const sheet = sheetOfThread([...i.previous, i.question]);
  const report = reviewLoadout(reports, { build: i.build, sheet, level: i.level, area: areaFor({ place: i.place, level: i.level, tables: i.tables }), canRoll: canRollFor(i.index), potential: potentialFor(i.index, i.level), runes: i.tables ? runeTableFrom(i.tables.rows("augments") as never) : undefined, skills: { names, tags: (n) => tagsOf.get(n) } });
  const made = reviewCard(report, i.index, i.level);
  const top = report.problems[0];
  const res = report.resistance;
  const given = (["fire", "cold", "lightning"] as const).filter((e) => res.from[e] === "sheet");
  const lead = given.length
    ? {
        text: `**Your resistances: ${given.map((e) => `${e} ${res.effective[e]}%`).join(", ")} against the ${res.cap}% cap${given.some((e) => res.gap[e] > 0) ? ` (${given.filter((e) => res.gap[e] > 0).map((e) => `${res.gap[e]} short on ${e}`).join(", ")})` : ""}.**`,
        figures: [...new Set([...given.map((e) => res.effective[e]), res.cap])],
      }
    : undefined;
  return {
    ...(lead ? { lead } : {}),
    names: report.pieces.filter((p) => p.active).map((p) => ({ name: p.name, phrase: p.label.replace(/ \(.*$/, ""), words: slotWords(p.slot, p.report.item.itemClass) })),
    facts: loadoutFacts(report, made ? { cardLabel: made.label, cardSummary: made.summary } : {}),
    ...(made ? { card: made.card } : {}),
    report,
    searchTerms: top?.kind === "resistance" ? ["Resistance"] : top?.kind === "life" ? ["maximum Life"] : [],
  };
}

