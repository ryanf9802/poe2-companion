// Pure logic for question history: threads, recall cursor, filtering. No Electron imports, so it
// runs in main, in the renderer bundle and in tests.

import type { ComponentData } from "../engine/components";
import type { PromptItem, Turn } from "../answer/prompt";
import { isItem, modelText, type Seg } from "./question";

export interface HistoryTurn {
  q: string;
  a: string;
  /** Epoch ms. */
  at: number;
  /** Data for the components the answer placed, by marker key (see engine/markers.ts). Absent in older files. */
  components?: Record<string, ComponentData>;
  /** The pages the answer named, with their links. Web links open only if they are in here or on the answer on screen (decision 0021). */
  sources?: { title: string; url: string }[];
  /** The area the player was in when they asked (decision 0023). Absent when unknown and in older files. */
  area?: string;
  /**
   * The question as written, an item as its name in brackets ("is [Bramble Needle] better"): what lists and the filter show.
   * `segs` is the same with the items in place, by their ref in the thread (older files have no `segs`).
   */
  segs?: Seg[];
  /** The items the question holds, in the order they stand, each with when it was copied (epoch ms). Older files list the one item they brought in. */
  items?: TurnItem[];
  /** What the app saved or forgot with this answer ("Remembered: helmet, boots"), as the line under it said. Kept as text: its Undo works only while the turn is the latest. Absent in older files. */
  memory?: string;
}

/** An item that came into a thread, by the ref the model knows it as (item1, item2...). A ref is never reused for another item in the thread. */
export interface ThreadItem {
  ref: string;
  name: string;
  /** "" when unknown (older files). */
  rarity: string;
  /** The item as copied, so a resumed thread and a recalled question can bring it back. Absent in older files. */
  text?: string;
  /** Only in older files, which kept the engine's facts instead of the text. */
  facts?: string;
}

/** An item a question holds, and when it was copied. */
export interface TurnItem {
  ref: string;
  at: number;
}

/** One conversation: the items that came into it, and its turns. */
export interface Thread {
  id: string;
  items: ThreadItem[];
  turns: HistoryTurn[];
  created: number;
  updated: number;
}

export const MAX_THREADS = 200;
export const MAX_TURNS_PER_THREAD = 50;
/** How many of a thread's latest turns are sent to the model as context. */
export const CONTEXT_TURNS = 10;

export interface ThreadMeta {
  id: string;
  /** Every item the thread holds so far, with the one this turn brought in. */
  items?: ThreadItem[];
}

/** Append a turn to a thread (creating it if needed). Returns a new list, most recently updated first. */
export function addTurn(
  threads: readonly Thread[],
  meta: ThreadMeta,
  turn: HistoryTurn,
  limits: { maxThreads?: number; maxTurns?: number } = {},
): Thread[] {
  const existing = threads.find((t) => t.id === meta.id);
  const base: Thread = existing ?? { id: meta.id, items: [], turns: [], created: turn.at, updated: turn.at };
  const turns = [...base.turns, turn].slice(-(limits.maxTurns ?? MAX_TURNS_PER_THREAD));
  const next: Thread = { ...base, items: meta.items ?? base.items, turns, updated: turn.at };
  return capThreads([next, ...threads.filter((t) => t.id !== meta.id)], limits.maxThreads);
}

/** Keep the most recently updated threads. */
export function capThreads(threads: readonly Thread[], max = MAX_THREADS): Thread[] {
  return [...threads].sort((a, b) => b.updated - a.updated).slice(0, max);
}

// ---------- the items of a thread ----------

/** The items a thread holds, and those of its latest question that had items: what a question with no item in it is about. */
export interface ThreadItems {
  items: ThreadItem[];
  latest: TurnItem[];
}

export const noItems = (): ThreadItems => ({ items: [], latest: [] });

/** The items of a saved thread, as they stand after its last turn. */
export function itemsOf(thread: Thread | undefined): ThreadItems {
  const latest = [...(thread?.turns ?? [])].reverse().find((t) => t.items?.length)?.items ?? [];
  return { items: thread?.items ?? [], latest };
}

const refNumber = (ref: string): number => Number(/^item(\d+)$/.exec(ref)?.[1] ?? 0);

/** What an item is worth to the thread: the same copied text is the same item, whenever it came. */
export interface Brought {
  name: string;
  rarity: string;
  text: string;
  /** When it was copied (epoch ms). */
  at: number;
}

/**
 * A question brings these items into the thread, in the order they stand in it. Each gets a ref: the one the same text already has in the thread, else the next
 * number, which no earlier item of the thread had. Returns the new state and each item's ref in order.
 */
export function bringIn(state: ThreadItems, brought: readonly Brought[]): { state: ThreadItems; refs: string[] } {
  const items = [...state.items];
  let next = Math.max(0, ...items.map((i) => refNumber(i.ref))) + 1;
  const refs = brought.map((b) => {
    const known = items.find((i) => i.text === b.text);
    if (known) return known.ref;
    const ref = `item${next++}`;
    items.push({ ref, name: b.name, rarity: b.rarity, text: b.text });
    return ref;
  });
  const seen = new Set<string>();
  const latest: TurnItem[] = [];
  brought.forEach((b, i) => {
    if (!seen.has(refs[i]!)) latest.push({ ref: refs[i]!, at: b.at });
    seen.add(refs[i]!);
  });
  return { state: { items, latest: latest.length ? latest : state.latest }, refs };
}

/** The item added last in the latest question that had items: the newest copy, and of two copied together the one later in the box. */
export function addedLast(latest: readonly TurnItem[]): string | undefined {
  let best: TurnItem | undefined;
  for (const t of latest) if (!best || t.at >= best.at) best = t;
  return best?.ref;
}

/** How a thread shows in lists: its first item, and how many more. */
export function threadLabel(t: Thread): string | undefined {
  const first = t.items[0];
  if (!first) return undefined;
  return t.items.length > 1 ? `${first.name} +${t.items.length - 1}` : first.name;
}

/** The question as the model reads it: each item as [item1: Name]. Older turns, saved without segments, are their plain text. */
export function questionForModel(t: HistoryTurn, items: readonly ThreadItem[]): string {
  if (!t.segs) return t.q;
  return modelText(t.segs, (ref) => ({ ref, name: items.find((i) => i.ref === ref)?.name ?? ref }));
}

/**
 * The thread's latest turns as chat messages for the model (always starts with a user message). Each question carries the items it holds,
 * resolved by `resolve` into their facts (this needs the game data, so main does it).
 */
export function contextTurns(thread: Thread | undefined, resolve: (item: ThreadItem, at: number) => PromptItem, max = CONTEXT_TURNS): Turn[] {
  if (!thread) return [];
  return thread.turns.slice(Math.max(0, thread.turns.length - max)).flatMap((t) => {
    const items = (t.items ?? []).flatMap((ti) => {
      const found = thread.items.find((i) => i.ref === ti.ref);
      return found ? [resolve(found, ti.at)] : [];
    });
    return [
      { role: "user" as const, content: questionForModel(t, thread.items), ...(items.length ? { items } : {}) },
      { role: "assistant" as const, content: t.a },
    ];
  });
}

/** Where the player was at the thread's latest question, for the history list when there is no item. */
export const threadArea = (t: Thread): string | undefined => t.turns.at(-1)?.area;

/** A question to bring back in the box: its content with the items by ref, and those items. */
export interface RecallEntry {
  q: string;
  segs: Seg[];
  items: ThreadItem[];
  /** When each item was copied. */
  held: TurnItem[];
}

/** Every question ever asked, newest first, each distinct question once (like shell history), with its items. */
export function recallEntries(threads: readonly Thread[], max = MAX_THREADS): RecallEntry[] {
  const all = threads.flatMap((t) => t.turns.map((turn) => ({ turn, thread: t }))).sort((a, b) => b.turn.at - a.turn.at);
  const seen = new Set<string>();
  const out: RecallEntry[] = [];
  for (const { turn, thread } of all) {
    if (seen.has(turn.q)) continue;
    seen.add(turn.q);
    const segs = turn.segs ?? [{ t: turn.q }];
    const items = segs.flatMap((s) => (isItem(s) ? thread.items.filter((i) => i.ref === s.item && i.text) : []));
    out.push({ q: turn.q, segs, items, held: turn.items ?? [] });
    if (out.length >= max) break;
  }
  return out;
}

/** Threads whose items, questions or answers contain every word of the query (case-insensitive). */
export function filterThreads(threads: readonly Thread[], query: string): Thread[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...threads];
  return threads.filter((t) => {
    const hay = [...t.items.map((i) => i.name), ...t.turns.flatMap((turn) => [turn.q, turn.a])].join("\n").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** The highlighted row of the history list after an arrow key: it stops at the ends, and starts at the first row when the list changes. */
export function moveHighlight(index: number, key: "ArrowUp" | "ArrowDown" | "Home" | "End", count: number): number {
  if (count <= 0) return 0;
  const next = key === "Home" ? 0 : key === "End" ? count - 1 : index + (key === "ArrowDown" ? 1 : -1);
  return Math.max(0, Math.min(count - 1, next));
}

export function relativeTime(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(at).toISOString().slice(0, 10);
}

// ---------- Up/Down recall in the question input ----------

export interface Recall<T> {
  /** -1 = not recalling (showing the user's own draft); 0 = newest question. */
  index: number;
  draft: T | undefined;
}

export const freshRecall = <T>(): Recall<T> => ({ index: -1, draft: undefined });

/** Up: go one question further back. `value` is what to put in the box, or undefined for no change. */
export function recallOlder<T>(r: Recall<T>, questions: readonly T[], current: T): { recall: Recall<T>; value?: T } {
  if (!questions.length) return { recall: r };
  if (r.index === -1) return { recall: { index: 0, draft: current }, value: questions[0] };
  const index = Math.min(r.index + 1, questions.length - 1);
  return { recall: { ...r, index }, value: questions[index] };
}

/** Down: go one question newer; past the newest, restore the draft. */
export function recallNewer<T>(r: Recall<T>, questions: readonly T[]): { recall: Recall<T>; value?: T } {
  if (r.index === -1) return { recall: r };
  if (r.index === 0) return { recall: { index: -1, draft: r.draft }, value: r.draft };
  const index = Math.min(r.index - 1, questions.length - 1);
  return { recall: { ...r, index }, value: questions[index] };
}

// ---------- loading ----------

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Threads from a saved file's contents. Older files (no components) load as they are; malformed entries are dropped, not fatal. */
export function normalizeThreads(saved: unknown): Thread[] {
  const list = isObject(saved) && Array.isArray(saved.threads) ? saved.threads : [];
  const out: Thread[] = [];
  for (const raw of list) {
    if (!isObject(raw) || typeof raw.id !== "string" || !Array.isArray(raw.turns)) continue;
    // Items: a saved thread lists them; an older one had a single item at a time (its name and facts on the thread, and on a turn that changed it).
    const items: ThreadItem[] = [];
    if (Array.isArray(raw.items)) {
      for (const i of raw.items) {
        if (!isObject(i) || typeof i.ref !== "string" || typeof i.name !== "string") continue;
        items.push({
          ref: i.ref,
          name: i.name.slice(0, 160),
          rarity: typeof i.rarity === "string" ? i.rarity : "",
          ...(typeof i.text === "string" && i.text ? { text: i.text.slice(0, 8000) } : {}),
          ...(typeof i.facts === "string" && i.facts ? { facts: i.facts } : {}),
        });
      }
    }
    const legacy = !Array.isArray(raw.items);
    const legacyItem = (name: unknown, facts: string): TurnItem | undefined => {
      if (!facts) return undefined;
      const known = items.find((i) => i.facts === facts);
      if (known) return { ref: known.ref, at: 0 };
      const ref = `item${items.length + 1}`;
      items.push({ ref, name: typeof name === "string" && name ? name.slice(0, 120) : "Item", rarity: "", facts });
      return { ref, at: 0 };
    };
    const first = legacy && typeof raw.facts === "string" ? legacyItem(raw.item, raw.facts) : undefined;
    const turns: HistoryTurn[] = [];
    for (const t of raw.turns) {
      if (!isObject(t) || typeof t.q !== "string") continue;
      const components = isObject(t.components)
        ? Object.fromEntries(Object.entries(t.components).filter(([, v]) => isObject(v) && (v.type === "item" || v.type === "compare" || v.type === "market")))
        : undefined;
      const sources = Array.isArray(t.sources)
        ? t.sources.filter((x): x is { title: string; url: string } => isObject(x) && typeof x.title === "string" && typeof x.url === "string" && (x.url.startsWith("https://") || (x.url === "" && /^Game data\b/.test(x.title))))
        : [];
      const at = typeof t.at === "number" ? t.at : 0;
      let held: TurnItem[] | undefined;
      if (legacy) {
        const own = typeof t.facts === "string" ? legacyItem(t.item, t.facts) : turns.length === 0 ? first : undefined;
        held = own && [{ ref: own.ref, at }];
      } else if (Array.isArray(t.items)) {
        held = t.items.filter((x): x is { ref: string; at: number } => isObject(x) && typeof x.ref === "string" && items.some((i) => i.ref === x.ref)).map((x) => ({ ref: x.ref, at: typeof x.at === "number" ? x.at : at }));
      }
      const segs = Array.isArray(t.segs)
        ? t.segs.flatMap((s): Seg[] => (isObject(s) && typeof s.t === "string" ? [{ t: s.t }] : isObject(s) && typeof s.item === "string" ? [{ item: s.item }] : []))
        : undefined;
      turns.push({
        q: t.q,
        a: typeof t.a === "string" ? t.a : "",
        at,
        ...(components && Object.keys(components).length ? { components: components as Record<string, ComponentData> } : {}),
        ...(sources.length ? { sources: sources.map((x) => ({ title: x.title, url: x.url })) } : {}),
        ...(typeof t.area === "string" && t.area ? { area: t.area.slice(0, 80) } : {}),
        ...(segs?.length ? { segs } : {}),
        ...(held?.length ? { items: held } : {}),
        ...(typeof t.memory === "string" && t.memory ? { memory: t.memory.slice(0, 200) } : {}),
      });
    }
    const updated = typeof raw.updated === "number" ? raw.updated : (turns.at(-1)?.at ?? 0);
    out.push({ id: raw.id, items, turns, created: typeof raw.created === "number" ? raw.created : updated, updated });
  }
  return out;
}
