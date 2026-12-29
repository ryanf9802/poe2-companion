import { askText, roundPrice, type Ask } from "../trade/estimate";
import { NOT_LISTED } from "../trade/answer";
import { KEEP_CURRENCY, type PriceOutcome } from "../trade/service";
import type { CategoryPrices } from "../exchange";
import type { NamedCheck } from "./byname";
import { categoryGap, summariseCategory, tradeSample, type Category, type CategoryMemberValue } from "./category";
import type { PriceCheck } from "./pricecheck";
import type { MarketCardData } from "./types";

// Decision 0029. "Which of these is worth the most?": every item priced, one after another, and ranked in one unit (Exalted), highest first.
// The request detector, the sequencing and the ranking text are here, pure: what a price is asked from is passed in (the exchange, the trade lookup).

export type RankOrder = "highest" | "lowest";

export interface RankingRequest {
  order: RankOrder;
  /** Nothing is asked but the ranking: the app answers it itself, with no model. Otherwise the model gets the ranking as facts. */
  pure: boolean;
  /** Things the question names ("windscream, kaom's roots, bonemeld"), when it names any. */
  names: string[];
}

const HIGH = /\b(?:highest|most (?:valuable|expensive|worth)|worth (?:the )?most|worth more|priciest|most costly|rank|ranking|ranked|sort|order)\b/;
const LOW = /\b(?:lowest|cheapest|least (?:valuable|expensive|worth)|worth (?:the )?least|worth less)\b/;
/** Words a pure ranking request is made of: with these (and the names) taken out, nothing may be left. */
const FILLER = new Set(
  (
    "which what who of these those them it they all the a an one ones item items unique uniques thing things piece pieces is are was were has have would be " +
    "worth value values valued valuable most more less least highest lowest cheapest priciest expensive costly rank ranked ranking sort sorted order ordered by price prices " +
    "im i'm i am asking about me my here there in from to and or among between please tell show give can could you list for each i'd id like want need know " +
    "general generally overall what's whats currency omen omens orb orbs rune runes tablet tablets waystone waystones gem gems amulet ring rings amulets belt belts boots gloves helmet body armour weapon weapons"
  ).split(" "),
);

const normalise = (q: string): string =>
  q
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/[?!.;]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** The things a question names after "of", "between", "among" or a colon: at least two, split on commas, "and", "or", "vs". */
function namedThings(raw: string): { names: string[]; rest: string } {
  const text = raw.replace(/[’`]/g, "'").replace(/[?!]+\s*$/, "").trim();
  const colon = text.lastIndexOf(":");
  const m =
    colon >= 0
      ? undefined
      : /\b(?:of|between|among|amongst|from)\s+(?!(?:these|those|them|the|all)\b)(.+)$/i.exec(text) ??
        /\b(?:worth (?:the )?(?:more|less|most|least)|(?:more|less|most|least) valuable|cheaper|pricier|highest|lowest|cheapest),?\s+(.+)$/i.exec(text);
  const list = colon >= 0 ? text.slice(colon + 1) : m?.[1];
  if (!list) return { names: [], rest: text };
  const names = list
    .split(/\s*(?:,|\band\b|\bor\b|\bvs\.?\b|\bversus\b)\s*/i)
    .map((s) => s.replace(/^(?:the|a|an)\s+/i, "").trim())
    .filter(Boolean);
  if (names.length < 2) return { names: [], rest: text };
  return { names, rest: text.slice(0, colon >= 0 ? colon : m!.index + m![0].length - m![1]!.length) };
}

/**
 * Does the question ask which of several things is worth the most (or least), or to rank them? Judged by its words only: the caller checks there are two or more things.
 * "pure" is true when nothing else is asked ("highest value?", "which of these is worth the most", "which unique is worth the most: a, b, c"); "which is better for my build"
 * is not a ranking by value at all (undefined), and "which is worth most and should I sell it" is a ranking with more asked (pure false).
 */
export function rankingRequest(question: string): RankingRequest | undefined {
  const { names, rest } = namedThings(question);
  const q = normalise(rest);
  const low = LOW.test(q);
  const high = HIGH.test(q);
  if (!low && !high) return undefined;
  // "rank", "sort" and "order" alone mean a ranking by value only with these/them/by value after them ("order a pizza" is not one).
  if (!low && !/\b(?:highest|most|worth more|priciest)\b/.test(q) && !/\b(?:rank|ranking|ranked|sort|order)\b.*\b(?:these|those|them|all|by|value|price|worth)\b/.test(q)) return undefined;
  const left = q
    .replace(/[,:]/g, " ")
    .split(" ")
    .filter((w) => w && !FILLER.has(w));
  return { order: low && !/\b(?:highest|most|priciest)\b/.test(q) ? "lowest" : "highest", pure: left.length === 0, names };
}

// ---------- the ranking ----------

export interface RankEntry {
  /** What the row is called. */
  name: string;
  check: PriceCheck | NamedCheck;
}

export interface RankDeps {
  /** What `amount` of a currency is worth in Exalted, from the exchange; rejects with the exchange's own words (NOT_LISTED ones mean it isn't traded there). */
  rate(name: string, amount: number): Promise<number>;
  /** The trade lookup of a card, as one of a batch, or undefined while the setting is off. */
  estimate?(card: MarketCardData): Promise<PriceOutcome> | undefined;
  /** A category's busy members from the exchange's last full hour (no trade search); rejects with the exchange's own words. */
  category?(c: Category): Promise<CategoryPrices>;
  /** How many Exalted a Divine Orb is worth, for showing big numbers in Divine. */
  divineInExalted?(): Promise<number | undefined>;
  now?(): number;
}

export interface RankOptions {
  order?: RankOrder;
  /** Most items priced in one batch; the rest are left out and the ranking says so. */
  cap?: number;
  /** Longest a batch may take in all (ms), waiting on the site's limits; the items left after that say why they have no price. */
  budgetMs?: number;
  /** An item is about to be priced: "Checking 3 of 8". */
  onProgress?: (done: number, total: number, name: string) => void;
}

export const RANK_CAP = 12;
export const RANK_BUDGET_MS = 3 * 60_000;

export interface RankRow {
  name: string;
  /** In Exalted: the exchange's value, an estimate, or the middle of what listings ask. Undefined: no price (and `reason` says why). */
  exalted?: number;
  /** From listings: what that listing asks, in its own currency. This is what is shown; `exalted` only orders the rows. */
  ask?: Ask;
  /** A glut: this is the most it is worth, and it may not sell. */
  atMost?: boolean;
  /** Where the number comes from, in a few words. */
  source: string;
  reason?: string;
  /** A category row ("Omens"): its value is the median of its members; this is what the number is and which members stand out. */
  category?: { measure: string; top: CategoryMemberValue[]; cheapest?: CategoryMemberValue };
}

export interface Ranking {
  order: RankOrder;
  /** The priced rows first, in order, then the others in the order they were asked. */
  rows: RankRow[];
  /** Items beyond the cap that were not priced. */
  cut: number;
  /** The Divine Orb's worth in Exalted, when known. */
  divine?: number;
}

const upTo = (s: string): string => s.replace(/\.$/, "");

/** One entry's price, from the exchange or the trade lookup: never throws. */
async function priceEntry(e: RankEntry, deps: RankDeps, blocked: { reason?: string }): Promise<RankRow> {
  const c = e.check;
  const row = (over: Partial<RankRow>): RankRow => ({ name: e.name, source: "", ...over });
  if ("message" in c) return row({ reason: upTo(c.message) });
  if ("category" in c) return priceCategory(e.name, c.category, deps, blocked);
  let card: MarketCardData | undefined;
  if ("currency" in c) {
    try {
      const exalted = /^exalted/i.test(c.currency.name) ? c.currency.amount : await deps.rate(c.currency.name, c.currency.amount);
      return row({ exalted, source: "exchange rate" });
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (!c.fallback || !NOT_LISTED.test(message)) return row({ reason: `the exchange could not be read (${upTo(message) || "no answer"})` });
      card = c.fallback;
    }
  } else card = c.card;
  if (blocked.reason) return row({ reason: blocked.reason });
  const pending = deps.estimate?.(card);
  if (!pending) return row({ reason: "trade lookups are off, so only exchange items have a price" });
  const o = await pending;
  if (o.kind === "estimate") {
    const glut = o.estimate.glut;
    const ask = glut ? glut.topAsk : o.estimate.asks?.price;
    return row({ exalted: glut ? glut.top : o.estimate.price, ...(ask ? { ask } : {}), atMost: !!glut, source: `listings, ${glut ? "at most, may not sell" : "estimate"}${o.cached ? ", saved" : ""}` });
  }
  if (o.kind === "asking" && o.spread && o.median !== undefined) return row({ exalted: o.median, ...(o.medianAsk ? { ask: o.medianAsk } : {}), source: `asking prices, middle of the sample${o.cached ? ", saved" : ""}` });
  if (o.kind === "asking") return row({ reason: `listings ask in a currency with no Exalted rate (${upTo(o.headline).toLowerCase()})` });
  if (o.kind === "none") {
    if (o.retryAfter) blocked.reason = `the trade site is rate limiting this app, try again in ${o.retryAfter} seconds`;
    return row({ reason: o.retryAfter ? blocked.reason! : upTo(o.reason) });
  }
  return row({ reason: "trade lookups are off, so only exchange items have a price" });
}

/**
 * A category as one row (decision 0029): from the exchange's last full hour, the median of its busy members with the top three and the cheapest. When the exchange
 * has too few busy members, up to three of the members the game data names (tradeSample) are priced on the trade site, each as its own price check, and the row
 * says that only those were checked. Nothing to fall back on: the plain reason. Never throws.
 */
async function priceCategory(name: string, c: Category, deps: RankDeps, blocked: { reason?: string }): Promise<RankRow> {
  const row = (over: Partial<RankRow>): RankRow => ({ name, source: "", ...over });
  let prices: CategoryPrices | undefined;
  let error: string | undefined;
  try {
    prices = deps.category ? await deps.category(c) : undefined;
    if (!deps.category) error = "no exchange data";
  } catch (err) {
    error = err instanceof Error ? err.message : "";
  }
  const s = prices && summariseCategory(c, prices);
  if (s) return row({ exalted: s.exalted, source: s.source, category: { measure: s.measure, top: s.top, ...(s.cheapest ? { cheapest: s.cheapest } : {}) } });
  const gap = categoryGap(c, prices, error);
  const sample = tradeSample(c);
  if (!sample.length) return row({ reason: `can't price ${c.noun} as a whole: ${gap}, and the trade site can't search a whole category` });
  const checked: Array<{ name: string; exalted: number }> = [];
  for (const m of sample) {
    const card = tradeCard(m.name, m.category);
    const r = await priceEntry({ name: m.name, check: { card } }, deps, blocked);
    if (r.exalted !== undefined) checked.push({ name: m.name, exalted: r.exalted });
  }
  if (!checked.length) return row({ reason: `can't price ${c.noun} as a whole: ${gap}, and none of the ${sample.length} named on the trade site could be priced` });
  const sorted = [...checked].sort((a, b) => b.exalted - a.exalted);
  const mid = sorted.length % 2 ? sorted[sorted.length >> 1]!.exalted : (sorted[sorted.length / 2 - 1]!.exalted + sorted[sorted.length / 2]!.exalted) / 2;
  return row({
    exalted: mid,
    source: `trade site listings of only ${checked.length} of ${c.trade.length} ${c.noun} (the first in the game data, not a sample of the best): not a price for the category as a whole`,
    category: { measure: `median of ${checked.length} ${c.noun} checked, of ${c.trade.length}`, top: sorted.slice(0, 3), ...(sorted.length > 1 ? { cheapest: sorted.at(-1)! } : {}) },
  });
}

/** A trade-site search card for an item known only by name. */
function tradeCard(name: string, category?: string): MarketCardData {
  return { type: "market", name, slot: "", category: "", rows: [], loosen: [], notes: ["Searched by name only."], gameVersion: "", spread: true, trade: { type: name, ...(category ? { category } : {}) } };
}

/**
 * Prices every entry, one after another (never at once, so the trade site's limits hold), the exchange's items first, and ranks them.
 * Each trade lookup is its own price check (3 searches and 1 fetch at most, saved results used). Past `cap` entries nothing is priced and `cut` says how many.
 * After a rate limit longer than a batch waits, the rest of the trade items say so instead of trying again.
 */
export async function rankEntries(entries: readonly RankEntry[], deps: RankDeps, o: RankOptions = {}): Promise<Ranking> {
  const cap = o.cap ?? RANK_CAP;
  const taken = entries.slice(0, cap);
  const now = deps.now ?? Date.now;
  const started = now();
  const budget = o.budgetMs ?? RANK_BUDGET_MS;
  // Items the exchange lists go first (no trade site limit), then the trade lookups in the order asked.
  const isExchange = (e: RankEntry): boolean => "currency" in e.check || "category" in e.check;
  const exchangeFirst = taken.map((e, i) => ({ e, i }));
  exchangeFirst.sort((a, b) => Number(isExchange(b.e)) - Number(isExchange(a.e)) || a.i - b.i);
  const priced: Array<RankRow | undefined> = taken.map(() => undefined);
  const blocked: { reason?: string } = {};
  let done = 0;
  for (const { e, i } of exchangeFirst) {
    o.onProgress?.(++done, taken.length, e.name);
    if (!isExchange(e) && !blocked.reason && now() - started > budget) blocked.reason = "ran out of time waiting for the trade site's limits";
    priced[i] = await priceEntry(e, deps, blocked);
  }
  const rows = unique(priced.map((r) => r!));
  const order = o.order ?? "highest";
  const withPrice = rows.map((r, i) => ({ r, i })).filter((x) => x.r.exalted !== undefined);
  withPrice.sort((a, b) => (order === "highest" ? b.r.exalted! - a.r.exalted! : a.r.exalted! - b.r.exalted!) || a.i - b.i);
  const without = rows.filter((r) => r.exalted === undefined);
  const divine = await deps.divineInExalted?.().catch(() => undefined);
  return { order, rows: [...withPrice.map((x) => x.r), ...without], cut: Math.max(0, entries.length - taken.length), ...(divine ? { divine } : {}) };
}

/** Two rows with one name get "(2)", "(3)": a ranking of six rings with the same name stays readable. */
function unique(rows: RankRow[]): RankRow[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const n = (seen.get(r.name) ?? 0) + 1;
    seen.set(r.name, n);
    return n > 1 ? { ...r, name: `${r.name} (${n})` } : r;
  });
}

// ---------- the text ----------

const trim = (n: number): string => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

/** A price in Exalted, or in Divine when it is a Divine or more ("about 2.5 Divine (about 250 Exalted)"). */
export function showValue(exalted: number, divine?: number): { text: string; numbers: string[] } {
  const ex = exalted < 1 ? Math.round(exalted * 100) / 100 : roundPrice(exalted);
  if (divine && exalted >= divine) {
    const d = roundPrice(exalted / divine);
    return { text: `about ${trim(d)} Divine (about ${trim(ex)} Exalted)`, numbers: [trim(d), trim(ex)] };
  }
  return { text: `${exalted < 1 ? "under 1" : `about ${trim(ex)}`} Exalted`, numbers: exalted < 1 ? ["1", trim(ex)] : [trim(ex)] };
}

/** A row's price: what its listing asks, or the exchange's value. */
function rowValue(row: RankRow, divine?: number): { text: string; numbers: string[] } {
  return row.ask ? { text: `about ${askText(row.ask)}`, numbers: [trim(row.ask.amount)] } : showValue(row.exalted!, divine);
}

export interface RankingShown {
  /** The bold line, without the bold marks: "Highest: Omen of X, about 12 Exalted." */
  headline: string;
  /** The markdown table: rank, item, price in Exalted, where it comes from. */
  table: string;
  /** What the table says under it: how many were priced and what was left out. */
  note: string;
  /** Every number the ranking states, for the stated-price filter. */
  numbers: string[];
}

const cell = (s: string): string => s.replace(/\|/g, "/").replace(/\s+/g, " ").trim();

/** A member's value in a few characters: "3.5 Divine" or "12 Exalted". */
function shortValue(exalted: number, divine?: number): { text: string; numbers: string[] } {
  if (divine && exalted >= divine) {
    const d = trim(roundPrice(exalted / divine));
    return { text: `${d} Divine`, numbers: [d] };
  }
  const ex = exalted < 1 ? trim(Math.round(exalted * 100) / 100) : trim(roundPrice(exalted));
  return { text: `${exalted < 1 ? "under 1" : ex} Exalted`, numbers: exalted < 1 ? ["1", ex] : [ex] };
}

/** What a category row says under its number: the measure, the top members and the cheapest, with their values. */
export function categoryDetail(row: RankRow, divine?: number): { text: string; numbers: string[] } {
  const c = row.category;
  if (!c) return { text: row.source, numbers: [] };
  const numbers: string[] = [];
  const members = (list: readonly CategoryMemberValue[]): string =>
    list
      .map((m) => {
        const v = shortValue(m.exalted, divine);
        numbers.push(...v.numbers);
        return `${m.name} (${v.text})`;
      })
      .join(", ");
  const top = c.top.length ? `; top: ${members(c.top)}` : "";
  const cheap = c.cheapest ? `; cheapest: ${members([c.cheapest])}` : "";
  numbers.push(...[...c.measure.matchAll(/\d+/g)].map((m) => m[0]));
  return { text: `${c.measure}${top}${cheap}. ${row.source}`, numbers };
}

export function showRanking(r: Ranking): RankingShown {
  const priced = r.rows.filter((x) => x.exalted !== undefined);
  const numbers: string[] = [];
  const lines = ["| # | Item | Worth | Where it comes from |", "| --- | --- | --- | --- |"];
  let place = 0;
  for (const row of r.rows) {
    if (row.exalted === undefined) {
      lines.push(`| - | ${cell(row.name)} | no price | ${cell(row.reason ?? "unknown")} |`);
      continue;
    }
    const v = rowValue(row, r.divine);
    numbers.push(...v.numbers);
    const where = categoryDetail(row, r.divine);
    numbers.push(...where.numbers);
    lines.push(`| ${++place} | ${cell(row.name)} | ${row.atMost ? "at most " : ""}${v.text} | ${cell(where.text)} |`);
  }
  numbers.push(...Array.from({ length: r.rows.length }, (_, i) => String(i + 1)));
  const kinds = priced.some((x) => x.category);
  const label = `${r.order === "highest" ? "Highest" : "Lowest"}${kinds ? " in general" : ""}`;
  let headline: string;
  if (!priced.length) headline = `No prices: none of the ${r.rows.length} could be priced.`;
  else {
    const top = priced[0]!;
    const v = rowValue(top, r.divine);
    const tied = priced.length > 1 && priced[1]!.exalted === top.exalted ? " (tied)" : "";
    if (top.category) {
      const d = categoryDetail(top, r.divine);
      numbers.push(...d.numbers);
      headline = `${r.rows.length === 1 ? top.name : `${label}: ${top.name}`}, median ${v.text}${tied}; ${top.category.top.length ? `top: ${top.category.top.map((m) => `${m.name} (${shortValue(m.exalted, r.divine).text})`).join(", ")}` : top.category.measure}.`;
    } else headline = `${label}: ${top.name}, ${top.atMost ? "at most " : ""}${v.text}${tied}.`;
  }
  const missing = r.rows.length - priced.length;
  const counts = priced.length ? `${priced.length} of ${r.rows.length} priced${missing ? `: the others have no price, as their rows say` : ""}.` : "";
  const cut = r.cut ? ` Only the first ${r.rows.length} are priced; ${r.cut} more ${r.cut === 1 ? "was" : "were"} left out.` : "";
  const unit = priced.length ? " Prices from the trade site's listings are in the currency they ask, the exchange's in Exalted; rows are ordered by their worth. Asking prices run above what items sell for." : "";
  const medians = kinds ? " Categories are compared on the median of their members, so one rare expensive member does not decide it; each row lists its top members." : "";
  numbers.push(String(priced.length), String(r.rows.length), ...(r.cut ? [String(r.cut)] : []));
  return { headline, table: lines.join("\n"), note: `${counts}${cut}${unit}${medians}`.trim(), numbers };
}

/** The ranking as the answer: the bold line, the table, a note. */
export function rankingText(s: RankingShown): string {
  return `**${s.headline}**\n\n${s.table}${s.note ? `\n\n${s.note}` : ""}`;
}

/** The ranking as facts for the model: its numbers are the only prices it may state, and the app puts the table in the answer. */
export function rankingFacts(r: Ranking, s: RankingShown): string {
  const lines = r.rows.map((row, i) => {
    if (row.exalted === undefined) return `- ${row.name}: no price (${row.reason}).`;
    const v = rowValue(row, r.divine);
    return `${priced(r, i)}. ${row.name}: ${row.atMost ? "at most " : ""}${v.text} (${categoryDetail(row, r.divine).text.replace(/\.$/, "")}).`;
  });
  return [
    `Ranking of ${r.rows.length} things by value, ${r.order} first:`,
    ...lines,
    s.note,
    `These are the only prices you may state, and only for the item they are listed under. The app puts the table in your answer by itself: do not repeat it or list every row. Start your answer with exactly this bold line, then answer what was asked from the ranking: **${s.headline}**`,
    KEEP_CURRENCY,
    "An asking price is what sellers ask, not what an item sells for. Never state a price for a row with no price, and never guess a value.",
  ].join("\n");
}

function priced(r: Ranking, index: number): number {
  return r.rows.slice(0, index + 1).filter((x) => x.exalted !== undefined).length;
}

/** Puts the ranking into an answer that lacks it: the bold line first, then the table, then what the model wrote. */
export function withRanking(text: string, s: RankingShown): string {
  const body = text.includes(s.table.split("\n")[0]!) ? text : text.trim();
  const hasTable = body.includes(s.table.split("\n")[0]!);
  const withoutHeadline = body.includes(s.headline) ? body : `**${s.headline}**\n\n${body}`.trim();
  if (hasTable) return withoutHeadline;
  const first = withoutHeadline.indexOf(s.headline);
  const end = withoutHeadline.indexOf("\n", first + s.headline.length);
  const head = end < 0 ? withoutHeadline : withoutHeadline.slice(0, end);
  const tail = end < 0 ? "" : withoutHeadline.slice(end);
  return `${head}\n\n${s.table}${s.note ? `\n\n${s.note}` : ""}${tail ? `\n${tail}` : ""}`.replace(/\n{3,}/g, "\n\n");
}
