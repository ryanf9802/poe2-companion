// Pure logic for question history: threads, recall cursor, filtering. No Electron imports, so it
// runs in main, in the renderer bundle and in tests.

import type { ComponentData } from "../engine/components";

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
   * Set only when the question was about a different item than the one before it (the player hovered another mid-thread; decision 0016):
   * its name for the history view, and the engine facts the model was given, so later questions in the thread still know it.
   */
  item?: string;
  facts?: string;
}

/** One conversation about one item (or about nothing). */
export interface Thread {
  id: string;
  /** Item name or base type, if the thread was about an item. */
  item?: string;
  /** The engine facts text sent to the AI, so a resumed thread has the same context. */
  facts?: string;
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
  item?: string;
  facts?: string;
}

/** Append a turn to a thread (creating it if needed). Returns a new list, most recently updated first. */
export function addTurn(
  threads: readonly Thread[],
  meta: ThreadMeta,
  turn: HistoryTurn,
  limits: { maxThreads?: number; maxTurns?: number } = {},
): Thread[] {
  const existing = threads.find((t) => t.id === meta.id);
  const base: Thread = existing ?? { id: meta.id, item: meta.item, facts: meta.facts, turns: [], created: turn.at, updated: turn.at };
  const turns = [...base.turns, turn].slice(-(limits.maxTurns ?? MAX_TURNS_PER_THREAD));
  const next: Thread = { ...base, turns, updated: turn.at };
  return capThreads([next, ...threads.filter((t) => t.id !== meta.id)], limits.maxThreads);
}

/** Keep the most recently updated threads. */
export function capThreads(threads: readonly Thread[], max = MAX_THREADS): Thread[] {
  return [...threads].sort((a, b) => b.updated - a.updated).slice(0, max);
}

/** The item the thread's latest question was about: its name and facts. */
export function latestItem(thread: Thread | undefined): { item?: string; facts?: string } {
  let item = thread?.item;
  let facts = thread?.facts;
  for (const t of thread?.turns ?? []) {
    if (t.facts === undefined) continue;
    facts = t.facts;
    item = t.item ?? item;
  }
  return { item, facts };
}

/** Is this a different item than the thread's latest question was about? Only an item can differ: asking with none attached changes nothing. */
export const itemDiffers = (thread: Thread | undefined, facts: string | undefined): boolean => !!thread?.turns.length && !!facts && facts !== latestItem(thread).facts;

/**
 * The thread's latest turns as chat messages for the model (always starts with a user message). Each question carries the facts of its item
 * where it brought in a different one, and the first of them carries the item it was about, so the prompt can say which item each was.
 */
export function contextTurns(thread: Thread | undefined, max = CONTEXT_TURNS): { role: "user" | "assistant"; content: string; facts?: string }[] {
  if (!thread) return [];
  let facts = thread.facts;
  const aboutFacts = thread.turns.map((t) => (facts = t.facts ?? facts));
  const from = Math.max(0, thread.turns.length - max);
  return thread.turns.slice(from).flatMap((t, i) => {
    const own = i === 0 ? aboutFacts[from] : t.facts;
    return [
      { role: "user" as const, content: t.q, ...(own !== undefined ? { facts: own } : {}) },
      { role: "assistant" as const, content: t.a },
    ];
  });
}

/** Where the player was at the thread's latest question, for the history list when there is no item. */
export const threadArea = (t: Thread): string | undefined => t.turns.at(-1)?.area;

/** Every question ever asked, newest first, each distinct question once (like shell history). */
export function recentQuestions(threads: readonly Thread[], max = MAX_THREADS): string[] {
  const all = threads.flatMap((t) => t.turns.map((turn) => ({ q: turn.q, at: turn.at }))).sort((a, b) => b.at - a.at);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const { q } of all) {
    if (seen.has(q)) continue;
    seen.add(q);
    out.push(q);
    if (out.length >= max) break;
  }
  return out;
}

/** Threads whose item, questions or answers contain every word of the query (case-insensitive). */
export function filterThreads(threads: readonly Thread[], query: string): Thread[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...threads];
  return threads.filter((t) => {
    const hay = [t.item ?? "", ...t.turns.flatMap((turn) => [turn.q, turn.a])].join("\n").toLowerCase();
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

export interface Recall {
  /** -1 = not recalling (showing the user's own draft); 0 = newest question. */
  index: number;
  draft: string;
}

export const freshRecall = (): Recall => ({ index: -1, draft: "" });

/** Up: go one question further back. `value` is what to put in the input, or undefined for no change. */
export function recallOlder(r: Recall, questions: readonly string[], current: string): { recall: Recall; value?: string } {
  if (!questions.length) return { recall: r };
  if (r.index === -1) return { recall: { index: 0, draft: current }, value: questions[0] };
  const index = Math.min(r.index + 1, questions.length - 1);
  return { recall: { ...r, index }, value: questions[index] };
}

/** Down: go one question newer; past the newest, restore the draft. */
export function recallNewer(r: Recall, questions: readonly string[]): { recall: Recall; value?: string } {
  if (r.index === -1) return { recall: r };
  if (r.index === 0) return { recall: { index: -1, draft: r.draft }, value: r.draft };
  const index = Math.min(r.index - 1, questions.length - 1);
  return { recall: { ...r, index }, value: questions[index] };
}

/** Arrow keys belong to recall only when the caret can't move further in that direction. */
export function arrowTakenByRecall(key: "ArrowUp" | "ArrowDown", value: string, selStart: number, selEnd: number): boolean {
  if (selStart !== selEnd) return false;
  if (key === "ArrowUp") return !value.slice(0, selStart).includes("\n");
  return !value.slice(selEnd).includes("\n");
}

// ---------- loading ----------

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Threads from a saved file's contents. Older files (no components) load as they are; malformed entries are dropped, not fatal. */
export function normalizeThreads(saved: unknown): Thread[] {
  const list = isObject(saved) && Array.isArray(saved.threads) ? saved.threads : [];
  const out: Thread[] = [];
  for (const raw of list) {
    if (!isObject(raw) || typeof raw.id !== "string" || !Array.isArray(raw.turns)) continue;
    const turns: HistoryTurn[] = [];
    for (const t of raw.turns) {
      if (!isObject(t) || typeof t.q !== "string") continue;
      const components = isObject(t.components)
        ? Object.fromEntries(Object.entries(t.components).filter(([, v]) => isObject(v) && (v.type === "item" || v.type === "compare" || v.type === "market")))
        : undefined;
      const sources = Array.isArray(t.sources)
        ? t.sources.filter((x): x is { title: string; url: string } => isObject(x) && typeof x.title === "string" && typeof x.url === "string" && (x.url.startsWith("https://") || (x.url === "" && /^Game data\b/.test(x.title))))
        : [];
      turns.push({
        q: t.q,
        a: typeof t.a === "string" ? t.a : "",
        at: typeof t.at === "number" ? t.at : 0,
        ...(components && Object.keys(components).length ? { components: components as Record<string, ComponentData> } : {}),
        ...(sources.length ? { sources: sources.map((x) => ({ title: x.title, url: x.url })) } : {}),
        ...(typeof t.area === "string" && t.area ? { area: t.area.slice(0, 80) } : {}),
        ...(typeof t.facts === "string" && t.facts ? { facts: t.facts, ...(typeof t.item === "string" && t.item ? { item: t.item.slice(0, 120) } : {}) } : {}),
      });
    }
    const at = typeof raw.updated === "number" ? raw.updated : (turns.at(-1)?.at ?? 0);
    out.push({
      id: raw.id,
      ...(typeof raw.item === "string" ? { item: raw.item } : {}),
      ...(typeof raw.facts === "string" ? { facts: raw.facts } : {}),
      turns,
      created: typeof raw.created === "number" ? raw.created : at,
      updated: at,
    });
  }
  return out;
}
