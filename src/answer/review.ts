import type { ItemReport } from "../engine/analyze";
import type { GameDataIndex } from "../engine/data/gamedata";
import type { GameTables } from "../engine/data/tablesQuery";
import { loadoutFacts, reviewCard, reviewLoadout, sheetOfThread, slotOf, type LoadoutReport, type Slot } from "../engine/loadout";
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
  index: GameDataIndex;
  tables?: GameTables;
}

export interface Review {
  facts: string;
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
  const report = reviewLoadout(reports, { build: i.build, sheet, level: i.level, skills: { names, tags: (n) => tagsOf.get(n) } });
  const made = reviewCard(report, i.index, i.level);
  const top = report.problems[0];
  return {
    facts: loadoutFacts(report, made ? { cardLabel: made.label } : {}),
    ...(made ? { card: made.card } : {}),
    report,
    searchTerms: top?.kind === "resistance" ? ["Resistance"] : top?.kind === "life" ? ["maximum Life"] : [],
  };
}

