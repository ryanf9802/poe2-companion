import { resolveMarker, type ComponentData, type RefLookup } from "../engine/components";
import { estimateInResult } from "../engine/trade/service";
import { priceHeadline, rankingRequest, withoutValueJudgements, withRanking, type MarketCardData, type RankingShown } from "../engine/market";
import { findMarkers } from "../engine/markers";
import { splitSources } from "../engine/wiki/lookup";
import { LoopError, runLoop, type LoopOptions, type LookupTrace, type LoopResult } from "./loop";
import { unknownNodeNames } from "./nodeNames";
import { isCurrentContentQuestion, isInstilRecommendation, isMetaQuestion, isQuestItemFacts, lookupKindOf, threadIsAboutScreen } from "./lookupKind";
import { correctMemoryClaims, describeChanges, type MemoryChanges } from "./memoryTools";
import { asksForAll } from "./listAll";
import { buildMessages, systemPromptFor, type PromptInput } from "./prompt";
import { TOOLS, type ToolRunner } from "./tools";
import type { Effort, Message, Provider, StopReason, ToolDef, Usage, WebResult, WebSearchRequest } from "./types";
import { linkWebSources } from "./webSources";
import { nameRefs, type NamedRef } from "./refNames";

/** The source the model names for anything it took from the game data. It has no page to link to: it shows the version. */
export const GAME_DATA_SOURCE = /^(the )?game ?data\b.*$|\(\s*(the )?game ?data\b[^)]*\)\s*$/i;
/** Wiki tables the game data replaces (decision 0022). */
const REPLACED_TABLE = /^Data:\s*(areas|skill_gems|ascendancy_classes|augments|skills|keywords|passives|ascendancies|uniques|classes|emotions)$/i;

export interface FinishedAnswer {
  /** The answer without its sources line. */
  text: string;
  sources: { title: string; url: string }[];
  /** Data for each component marker in the answer, by marker key. */
  components: Record<string, ComponentData>;
}

/**
 * Players don't know their rares' names ("what is Kraken Span?"): the first mention of a piece by its bare name gets its slot after it,
 * "Tide Stride (your boots)". Not when the answer already says the slot beside the name (with or without "your", in bold, in a list of
 * several pieces, in a possessive), and never inside a bracket: "Body armour (Grim Aegis):" is left as it is.
 */
export function withSlotNames(text: string, pieces: ReadonlyArray<{ name: string; phrase: string; words?: readonly string[] }> | undefined): string {
  let out = text;
  for (const p of pieces ?? []) {
    if (p.name.length < 3) continue;
    const at = out.indexOf(p.name);
    if (at < 0) continue;
    const lineStart = out.lastIndexOf("\n", at - 1) + 1;
    const lineEnd = out.indexOf("\n", at) < 0 ? out.length : out.indexOf("\n", at);
    // The same sentence and list item: back to the last sentence end or line start, forward to the next.
    const sentenceBefore = out.slice(lineStart, at).split(/[.!?]\s+/).pop() ?? "";
    const sentenceAfter = out.slice(at + p.name.length, lineEnd).split(/[.!?]\s+/)[0] ?? "";
    const before = sentenceBefore.slice(-60);
    const after = sentenceAfter.slice(0, 40);
    const words = [...new Set([...(p.words ?? []), p.phrase.replace(/^your\s+/i, "")])].filter(Boolean);
    const slotWord = new RegExp(`\\b(?:${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "i");
    const open = (before.match(/\(/g)?.length ?? 0) > (before.match(/\)/g)?.length ?? 0);
    if (open || slotWord.test(before) || slotWord.test(after) || /^['’]s\b/.test(after)) continue;
    out = `${out.slice(0, at + p.name.length)} (${p.phrase})${out.slice(at + p.name.length)}`;
  }
  return out;
}

/**
 * When the player gave their resistance numbers, the first line of the answer carries them and the gap (they are the main fact, and a model
 * sometimes leaves them out): if it doesn't show every figure, the app puts its own line first.
 */
export function withReviewLead(text: string, lead: { text: string; figures: number[] } | undefined): string {
  if (!lead) return text;
  const first = text.split("\n").find((l) => l.trim()) ?? "";
  const shows = (n: number): boolean => new RegExp(`(?<![\\d.])${Math.abs(n)}(?![\\d.])`).test(first);
  return lead.figures.every(shows) ? text : `${lead.text}\n\n${text}`;
}

/** The text with the review's card marker on its own line, before the sources line, when the model left it out. */
export function withReviewMarker(text: string): string {
  if (/^\s*\[\[\s*market\s*:\s*review\s*\]\]\s*$/m.test(text)) return text;
  const lines = text.replace(/\s+$/, "").split("\n");
  const at = lines.findLastIndex((l) => /^\s*Sources?:/i.test(l));
  const marker = ["", "[[market:review]]", ""];
  if (at < 0) return [...lines, ...marker].join("\n");
  return [...lines.slice(0, at), ...marker, ...lines.slice(at)].join("\n").replace(/\n{3,}/g, "\n\n");
}

/** The text with a marker line for each id the model left out, before the sources line: a document it changed must show in the answer. */
export function withMarkers(text: string, markers: readonly string[]): string {
  const missing = markers.filter((m) => !new RegExp(`^\\s*\\[\\[\\s*${m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(":", "\\s*:\\s*")}\\s*\\]\\]\\s*$`, "m").test(text));
  if (!missing.length) return text;
  const lines = text.replace(/\s+$/, "").split("\n");
  const at = lines.findLastIndex((l) => /^\s*Sources?:/i.test(l));
  const add = ["", ...missing.map((m) => `[[${m}]]`), ""];
  if (at < 0) return [...lines, ...add.slice(0, -1)].join("\n");
  return [...lines.slice(0, at), ...add, ...lines.slice(at)].join("\n").replace(/\n{3,}/g, "\n\n");
}

/** The model names the pages it used on a last line, which becomes links; component markers are resolved from engine data. Anything unresolvable is dropped. */
export function finishAnswer(
  raw: string,
  refLookup: RefLookup | undefined,
  onDropped?: (marker: string, why: string) => void,
  webResults: readonly WebResult[] = [],
  onSourceDropped?: (title: string) => void,
  gameDataVersion?: string,
  marketCards?: ReadonlyMap<string, MarketCardData>,
  docIds?: ReadonlySet<string>,
): FinishedAnswer {
  const split = splitSources(raw);
  // "Data: areas" is how wiki tables are named; a table the game data has replaced can only mean the game data.
  const fromGameData = (title: string): boolean => GAME_DATA_SOURCE.test(title) || (!!gameDataVersion && REPLACED_TABLE.test(title));
  const text = split.text;
  // The game data is named as "Game data" and shown with its version, without a link. A web page links to the URL of the search result it names, never to anything the model wrote.
  const sources = linkWebSources(
    split.sources.filter((s) => !fromGameData(s.title)),
    webResults,
    onSourceDropped,
  );
  if (split.sources.some((s) => fromGameData(s.title))) sources.unshift({ title: gameDataVersion ? `Game data ${gameDataVersion}` : "Game data", url: "" });
  const components: Record<string, ComponentData> = {};
  const noRefs: RefLookup = () => undefined;
  for (const m of findMarkers(text)) {
    // Item and compare components need refs; a market card needs only the tool's own cards.
    if (!refLookup && m.name !== "market" && m.name !== "doc") continue;
    const data = resolveMarker(m.name, m.args, refLookup ?? noRefs, (why) => onDropped?.(m.key, why), marketCards, docIds);
    if (data) components[m.key] = data;
  }
  if (Object.values(components).some((c) => c.type === "market")) return { text: withoutFilterAdvice(text), sources, components };
  return { text, sources, components };
}

/**
 * The Market card says when to add a filter and when to loosen one, from the engine. Models often repeat it the wrong way
 * round ("add cold resistance if the results are too few"), so sentences about the number of results are left to the card.
 */
export function withoutFilterAdvice(text: string): string {
  const about = /\btoo (?:few|many|thin)\b|\b(?:results?|listings?) (?:is|are|look|looks|gets?) (?:too )?(?:few|many|thin|scarce|empty)\b|\bif (?:nothing|no results?|there(?:'s| is| are) (?:nothing|no))\b|\bloosen\b/i;
  const out: string[] = [];
  for (const line of text.split("\n")) {
    if (/^\s*\[\[/.test(line) || !about.test(line)) {
      out.push(line);
      continue;
    }
    const [, bullet = "", rest = ""] = /^(\s*(?:[-*]|\d+\.)\s+)?(.*)$/.exec(line) ?? [];
    // A sentence ends at . ! or ? before a space, or at a semicolon: "Add fire resistance; add cold only if results are thin."
    const kept = rest.split(/(?<=[.!?]\**)\s+|;\s+/).filter((s) => s && !about.test(s)).join(" ");
    if (kept) out.push(bullet + kept);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export interface AnswerOptions extends PromptInput {
  /** Whether a name is in the game tables: the names of a tree answer are checked against it (src/answer/nodeNames.ts). */
  knownName?: (name: string) => boolean;
  provider: Provider;
  run: ToolRunner;
  refLookup?: RefLookup;
  /** The conversation's items: their refs in the answer's text are replaced by names (the player never sees refs). */
  refNames?: NamedRef[];
  effort?: Effort;
  /** Offer the provider's web search. Leave out when it is off or the model can't search. */
  webSearch?: WebSearchRequest;
  /** A web search is starting; text streamed before it isn't part of the answer. */
  onWebSearch?: (query: string) => void;
  onSourceDropped?: (title: string) => void;
  maxTokens?: number;
  onText?: (delta: string) => void;
  /** A wiki lookup is starting; text streamed before it isn't part of the answer. */
  onLookup?: (label: string) => void;
  onTool?: (info: { name: string; input: unknown; ms: number; chars: number; error?: string }) => void;
  onComponentDropped?: (marker: string, why: string) => void;
  /** The tools to offer. Default: the wiki and the exchange rate. With the game tables, includes query_game_data (and the prompt says to use it first). */
  tools?: ToolDef[];
  /** The game version of the game tables, shown on a "Game data" source. */
  gameDataVersion?: string;
  /** The Market card of a gear review (src/engine/loadout/card.ts), made in code: it goes under the id "review" and is added to the answer if the model left it out. */
  reviewCard?: MarketCardData;
  /** The line a review's answer must open with when the player gave their numbers (see withReviewLead). */
  reviewLead?: { text: string; figures: number[] };
  /** The names of the pieces a review is about, with the phrase that names their slot (see withSlotNames). */
  reviewNames?: Array<{ name: string; phrase: string; words?: readonly string[] }>;
  /** The cards the market_filters tool made during this answer, by the id its marker names. */
  marketCards?: ReadonlyMap<string, MarketCardData>;
  /** What this question saved and forgot so far (decision 0030). The answer's memory line is made from it, and claims it doesn't back are taken out. */
  memoryChanges?: MemoryChanges;
  /** The side call that reads what the player said about themselves (src/answer/memoryExtract.ts), running beside the answer. Awaited before the memory line is made. */
  memoryPending?: Promise<unknown>;
  /** The conversation's documents (decision 0031): their state as the model reads it, the ids that exist, and the ids this answer created or changed. */
  documents?: { state: string; ids: () => string[]; touched: () => string[] };
  /** The rankings the price_check tool made during this answer (several items priced as one): the answer carries the last one's bold line and table. */
  ranks?: readonly RankingShown[];
}

export interface AnswerResult extends FinishedAnswer {
  /** Everything the model wrote in its last call, sources line included. */
  raw: string;
  usage: Usage;
  rounds: number;
  lookups: LookupTrace[];
  stop: StopReason;
  ms: number;
  /** Pages the web searches returned. The sources may link only to these. */
  webResults: WebResult[];
  /** Optional features that failed and were worked around. */
  warnings: string[];
  /** What the app saved or forgot for this answer, as the line under it says. Absent when nothing happened. */
  memory?: { text: string; undoable: boolean };
  /** Model calls that stalled and were asked again: the stalled tries' cost isn't known, so a cost with stalls is a little low. */
  stalls: number;
  stallInfo: LoopResult["stallInfo"];
}

/** Spent before an answer failed. */
export type FailedAnswer = Pick<AnswerResult, "usage" | "rounds" | "lookups" | "ms">;

/** What the loop needs to tell whether the wiki covered a question about current league content (see LoopOptions.thin). */
function thinCheck(o: AnswerOptions): NonNullable<LoopOptions["thin"]> {
  // A question with no item of its own is about the latest items of the conversation.
  const items = o.items?.length ? o.items : (o.latest ?? []);
  return { current: isCurrentContentQuestion(o.question, items.map((i) => i.facts)), names: items.filter((i) => isQuestItemFacts(i.facts)).map((i) => i.name) };
}

/** One question, start to finish: the prompt, the tool loop, the sources and the components. The app and the eval runner both call this. */
export async function answer(o: AnswerOptions): Promise<AnswerResult> {
  const started = Date.now();
  // A screen-location question or a pushback gets a note, and a lookup is required before the answer (decision 0022).
  const docTool = !!o.tools?.some((t) => t.name === "document");
  // "All of them" with the document tool offered: the answer is a document (src/answer/listAll.ts).
  const wantsAll = docTool && asksForAll(o.question);
  const lookup = o.lookup ?? lookupKindOf(o.question, o.history) ?? (wantsAll ? "list" : undefined);
  try {
    const loop = await runLoop({
      provider: o.provider,
      system: systemPromptFor(!!o.tools?.some((t) => t.name === "query_game_data"), !!o.tools?.some((t) => t.name === "market_filters"), !!o.review, !!o.tools?.some((t) => t.name === "forget"), !!o.tools?.some((t) => t.name === "item_filter"), !!o.tools?.some((t) => t.name === "document")),
      messages: withDocuments(buildMessages({ ...o, lookup }), o.documents?.state),
      requireDocument: wantsAll,
      documentTool: docTool,
      requireLookup: lookup === "screen" || lookup === "pushback" || lookup === "place",
      checkDirections: true,
      requireGameData: lookup === "tree" && !!o.tools?.some((t) => t.name === "query_game_data"),
      ...(lookup === "tree" && o.knownName ? { checkNames: (text: string, wiki: string[], web: boolean) => unknownNodeNames(text, o.knownName!, wiki, web) } : {}),
      considerOrdinaryNotables: isInstilRecommendation(o.question),
      webIfUnconfirmed: lookup === "screen" || (lookup === "pushback" && threadIsAboutScreen(o.history)),
      meta: lookup !== "price" && !o.review && isMetaQuestion(o.question),
      thin: lookup === "price" || o.review ? undefined : thinCheck(o),
      tools: (o.tools ?? TOOLS).filter((t) => lookup !== "price" || t.name !== "price_check"),
      run: o.run,
      maxTokens: o.maxTokens ?? 8000,
      effort: o.effort ?? "medium",
      webSearch: o.webSearch,
      onWebSearch: o.onWebSearch,
      onText: o.onText,
      onLookup: o.onLookup,
      onTool: o.onTool,
    });
    // A review's card was made in code: it is in the answer whether or not the model placed its marker.
    const cards = o.reviewCard ? new Map([...(o.marketCards ?? []), ["review", o.reviewCard]]) : o.marketCards;
    const reviewed = o.reviewCard ? withReviewMarker(withReviewLead(withSlotNames(loop.text, o.reviewNames), o.reviewLead)) : withReviewLead(withSlotNames(loop.text, o.reviewNames), o.reviewLead);
    const finished = finishAnswer(o.documents ? withMarkers(reviewed, o.documents.touched().map((id) => `doc:${id}`)) : reviewed, o.refLookup, o.onComponentDropped, loop.webResults, o.onSourceDropped, o.gameDataVersion, cards, o.documents && new Set(o.documents.ids()));
    if (o.refNames) finished.text = nameRefs(finished.text, o.refNames);
    // After a price check without an estimate the app knows no prices: judgements of what the item is worth are left out (never for a currency rate).
    const priced = loop.lookups.filter((l) => l.name === "price_check" && !l.error && !/^Currency, no modifiers/.test(l.output));
    const rank = o.ranks?.at(-1);
    // The ranking's headline and table are forced onto the answer only when the player asked for a ranking by value: several items priced to answer another question are the model's to describe.
    const asked = rank && rankingRequest(o.question) ? rank : undefined;
    if (priced.length || rank) {
      // Several things priced: every number of every result (and of the ranking) may be stated, and no single item's headline is forced on the answer.
      const estimates = priced.map((l) => estimateInResult(l.output)).filter((e): e is NonNullable<typeof e> => !!e);
      // The rates of currency checked in the same answer (omens, orbs) are the exchange's own numbers: the first two lines of each result.
      const rates = loop.lookups.filter((l) => (l.name === "price_check" || l.name === "currency_rate") && !l.error && /^(?:Currency, no modifiers|\d)/.test(l.output)).flatMap((l) => [...l.output.split("\n").slice(0, 2).join(" ").matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]));
      const numbers = [...new Set([...estimates.flatMap((e) => e.numbers), ...(rank?.numbers ?? []), ...rates])];
      const card = [...(o.marketCards?.values() ?? [])].find((c) => c.name);
      const single = priced.length === 1 && !rank;
      const fallback = asked ? asked.headline : single ? estimates[0]?.headline || (card ? priceHeadline(card) : priced[0]!.output.split("\n")[0]!) : `${priced.length} things were price checked.`;
      finished.text = withoutValueJudgements(finished.text, fallback, estimates.length || rank ? { numbers } : undefined);
      if (asked) finished.text = withRanking(finished.text, asked);
    }
    // Only what the app saved is said to have been saved: the model's own claims are checked against it.
    await o.memoryPending?.catch(() => undefined);
    if (o.memoryChanges) finished.text = correctMemoryClaims(finished.text, o.memoryChanges);
    const memory = o.memoryChanges && describeChanges(o.memoryChanges);
    return { ...finished, ...(memory ? { memory } : {}), raw: loop.text, usage: loop.usage, rounds: loop.rounds, lookups: loop.lookups, stop: loop.stop, ms: Date.now() - started, webResults: loop.webResults, warnings: loop.warnings, stalls: loop.stalls, stallInfo: loop.stallInfo };
  } catch (err) {
    if (err instanceof LoopError) throw new AnswerError(err.message, { usage: err.partial.usage, rounds: err.partial.rounds, lookups: err.partial.lookups, ms: Date.now() - started }, err.original);
    throw err;
  }
}

/** The conversation's documents go first in the question's message, as the model's view of them now. */
export function withDocuments(messages: Message[], state: string | undefined): Message[] {
  const last = messages[messages.length - 1];
  if (!state || last?.role !== "user") return messages;
  return [...messages.slice(0, -1), { ...last, text: `<documents>\n${state}\n</documents>\n\n${last.text}` }];
}

export class AnswerError extends Error {
  constructor(
    message: string,
    readonly partial: FailedAnswer,
    readonly original?: unknown,
  ) {
    super(message);
  }
}
